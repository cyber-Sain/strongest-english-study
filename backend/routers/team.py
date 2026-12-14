"""Opt-in study teams. Learning databases stay private and are only read for aggregates."""
from contextlib import closing, contextmanager
from datetime import date, timedelta
from functools import lru_cache
import json
import secrets
import sqlite3
import threading
import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from accounts import normalize, digest
from database import today_date_str
from services import team_rules

router = APIRouter(tags=["teams"])
TASKS = ("words", "listen", "dictation", "speak", "write", "quiz")
_guard = threading.Lock()
_SCHEMA = """
CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, leader TEXT NOT NULL,
    created TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT, team INTEGER NOT NULL REFERENCES teams(id),
    uid TEXT NOT NULL UNIQUE, joined TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS members_team ON members(team);
CREATE TABLE IF NOT EXISTS team_numbers (
    team INTEGER PRIMARY KEY REFERENCES teams(id),
    number TEXT NOT NULL UNIQUE CHECK(length(number)=9),
    enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS team_number_exclusions (
    team INTEGER NOT NULL REFERENCES teams(id), uid TEXT NOT NULL,
    PRIMARY KEY(team,uid)
);
CREATE TABLE IF NOT EXISTS invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT, team INTEGER NOT NULL REFERENCES teams(id),
    target TEXT, code_hash TEXT UNIQUE, expires INTEGER NOT NULL,
    CHECK ((target IS NULL) != (code_hash IS NULL))
);
CREATE INDEX IF NOT EXISTS invite_recipient ON invites(target);
CREATE TABLE IF NOT EXISTS rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT, team INTEGER NOT NULL REFERENCES teams(id),
    title TEXT NOT NULL, days INTEGER NOT NULL, mode TEXT NOT NULL, start TEXT NOT NULL,
    redeemed TEXT, recipients INTEGER, archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rewards_team ON rewards(team);
"""


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal["create", "invite", "code", "preview", "join", "accept", "decline",
                    "join_number", "open_number", "close_number",
                    "revoke", "leave", "remove", "disband", "reward", "archive", "redeem",
                    "penalty", "pause", "submit", "confirm", "waive"]
    team: int = Field(default=0, ge=0, le=2**53-1)
    item: int = Field(default=0, ge=0, le=2**53-1)
    text: str = Field(default="", max_length=80)
    condition: Literal["checkin", "lesson", "minutes"] = "checkin"
    minutes: int = Field(default=35, ge=1, le=1440, strict=True)
    weekdays: list[Literal[1,2,3,4,5,6,7]] = Field(default_factory=lambda:list(range(1,8)), max_length=7)
    member: int = Field(default=0, ge=0, le=2**53-1)
    missed: str = Field(default="", max_length=10)
    mode: Literal["total", "streak"] = "total"
    days: int = Field(default=7, ge=1, le=3650, strict=True)


def fail(message, status=409):
    raise HTTPException(status, message)


def _file(store):
    return store.directory / "teams.sqlite3"


def _with_check_digit(body):
    # Eight random digits plus a Luhn check digit catch mistyped numbers.
    summed = 0
    for i, digit in enumerate(body):
        value = int(digit) * (2 if i % 2 else 1)
        summed += value - 9 if value > 9 else value
    return body + str((-summed) % 10)


def _assign_number(c, tid):
    for _ in range(32):
        number = _with_check_digit(str(10000000 + secrets.randbelow(90000000)))
        if c.execute("INSERT INTO team_numbers(team,number) VALUES(?,?) ON CONFLICT(number) DO NOTHING",
                     (tid,number)).rowcount:
            return
    fail("暂时无法分配小队编号，请稍后重试。", 503)


@lru_cache(maxsize=16)
def _initialize(path):
    with closing(sqlite3.connect(path, timeout=8)) as c, c:
        c.executescript("BEGIN IMMEDIATE;\n" + _SCHEMA + team_rules.SCHEMA)
        existing = c.execute("""SELECT id FROM teams WHERE closed=0 AND NOT EXISTS
                                (SELECT 1 FROM team_numbers n WHERE n.team=teams.id)""").fetchall()
        for (tid,) in existing:
            _assign_number(c, tid)


def _join_number(c, uid, text):
    n = normalize(text).replace(" ", "").replace("-", "")
    if len(n) != 9 or not n.isascii() or not n.isdigit() or n != _with_check_digit(n[:8]):
        fail("请核对 9 位小队编号，数字可能输入有误。", 422)
    row = c.execute("""SELECT t.id FROM teams t JOIN team_numbers n ON n.team=t.id
                       WHERE n.number=? AND n.enabled=1 AND t.closed=0 AND NOT EXISTS
                       (SELECT 1 FROM team_number_exclusions e WHERE e.team=t.id AND e.uid=?)""",
                    (n,uid)).fetchone()
    if not row:
        fail("该编号暂时不能加入，请核对编号或联系队长。", 404)
    return row["id"]


@contextmanager
def connection(store, write=False):
    path = _file(store)
    # Merely opening the check-in page does not create any data.
    with _guard:
        if not write and not path.is_file():
            yield None
            return
        _initialize(path)
    with closing(sqlite3.connect(path, timeout=8)) as c, c:
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield c


def _current(c, uid):
    return c.execute("""SELECT t.* FROM teams t JOIN members m ON m.team=t.id
                        WHERE m.uid=? AND t.closed=0""", (uid,)).fetchone()


def _names(store, ids):
    if not ids:
        return {}
    with store.connection() as db:
        args = ",".join("?" for _ in ids)
        rows = db.execute(f"SELECT id,name,owner FROM users WHERE id IN ({args})", tuple(ids))
        return {r["id"]: r for r in rows}


def _invite_info(c, store, row):
    if not row:
        fail("邀请已使用、已撤回或已过期。请让队长重新邀请。", 404)
    team = c.execute("SELECT * FROM teams WHERE id=? AND closed=0", (row["team"],)).fetchone()
    if not team:
        fail("这个小队已经解散。")
    captain = _names(store, [team["leader"]]).get(team["leader"])
    if not captain:
        fail("队长账号已不可用。")
    count = c.execute("SELECT COUNT(*) FROM members WHERE team=?", (team["id"],)).fetchone()[0]
    return dict(id=row["id"], team=team["id"], title=team["title"], captain=captain["name"],
                size=count, expires=row["expires"],
                rule=team_rules.active(team_rules.timeline(c, team["id"]),team_rules.tomorrow(today_date_str())))


def _runs(dates, today):
    best = run = 0
    prev = None
    for d in dates:
        run = run + 1 if prev and d == prev + timedelta(days=1) else 1
        best = max(best, run)
        prev = d
    return best, run if prev and prev >= today - timedelta(days=1) else 0


def _progress(store, person, joined, day):
    # Only the server resolves a member's folder, from an active membership.
    # The service only uses selected fields, never returns notes, texts or internal user IDs.
    from types import SimpleNamespace
    folder = store.folder(SimpleNamespace(**dict(person)))
    path = folder / "learning.db"
    today = date.fromisoformat(day)
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True, timeout=2)) as db:
        db.execute("BEGIN")
        rows = db.execute("""SELECT date_str,vocab_seconds,listening_seconds,speaking_seconds,checked_in
                             FROM daily_logs WHERE date_str BETWEEN ? AND ? ORDER BY date_str""",
                          (joined, day)).fetchall()
        finished = {r[0] for r in db.execute("""SELECT DISTINCT day FROM nce_activity
                              WHERE day BETWEEN ? AND ? AND action IN ('phase','complete')""", (joined,day))}
        completed = day in finished
        flags = db.execute("""SELECT flags FROM nce_progress WHERE status='learning' AND lesson=COALESCE(
                             (SELECT value FROM learning_settings WHERE key='nce_current'),'1-001')""").fetchone()
    marks = json.loads(flags[0]) if flags else {}
    tasks = [k for k in TASKS if completed or marks.get(k) is True]
    dates = [date.fromisoformat(r[0]) for r in rows if r[4] == 1]
    _, streak = _runs(dates, today)
    seconds = [sum(max(0, int(x or 0)) for x in r[1:4]) for r in rows]
    elapsed = seconds[-1] if rows and rows[-1][0] == day else 0
    activity = ({d.isoformat() for d in dates}, finished, {r[0]:v for r,v in zip(rows,seconds)})
    return dict(checked=today in dates, tasks=tasks, done=bool(completed),
                seconds=elapsed, totalSeconds=sum(seconds), days=len(dates), streak=streak), dates, activity


def _board(c, store, team, user, day):
    tid = team["id"]
    members = c.execute("SELECT * FROM members WHERE team=? ORDER BY id", (tid,)).fetchall()
    people = _names(store, [r["uid"] for r in members])
    results, histories, penalties = [], [], []
    rules = team_rules.timeline(c, tid)
    decisions = {(r["rule"],r["member"],r["missed"]):r["state"] for r in c.execute(
        "SELECT a.* FROM team_actions a JOIN team_rules r ON a.rule=r.id WHERE r.team=?", (tid,))}
    for r in members:
        person = people.get(r["uid"])
        if not person:
            fail("队员资料暂时不可用，请稍后刷新。", 503)
        try:
            status, dates, activity = _progress(store, person, r["joined"], day)
        except (sqlite3.Error, ValueError, TypeError, AttributeError, OverflowError):
            status, dates, activity = None, [], None
        if team["leader"] == user.id or r["uid"] == user.id:
            penalties.extend(team_rules.for_member(rules, decisions, r["id"], r["joined"], day, activity))
        histories.append(dates)
        results.append(dict(id=r["id"], name=person["name"], me=r["uid"] == user.id,
                            leader=r["uid"] == team["leader"], status=status))
    rewards = []
    today = date.fromisoformat(day)
    for r in c.execute("SELECT * FROM rewards WHERE team=? AND archived=0 ORDER BY redeemed IS NOT NULL, id DESC", (tid,)):
        reward = {k: r[k] for k in ("id", "title", "mode", "days", "start", "redeemed", "recipients")}
        if not r["redeemed"]:
            values = []
            for dates in histories:
                valid = [d for d in dates if d.isoformat() >= r["start"]]
                values.append(len(valid) if r["mode"] == "total" else _runs(valid, today)[0])
            reward["values"] = values
            reward["unlocked"] = len(values) >= 2 and min(values) >= r["days"]
        rewards.append(reward)
    number = c.execute("SELECT number,enabled FROM team_numbers WHERE team=?", (tid,)).fetchone()
    return dict(id=tid, title=team["title"], leader=team["leader"] == user.id,
                number=number["number"], numberOpen=bool(number["enabled"]),
                members=results, rewards=rewards, rule=team_rules.active(rules, day),
                nextRule=team_rules.active(rules, team_rules.tomorrow(day)),
                penalties=sorted(penalties, key=lambda x:x["date"], reverse=True))


def overview(store, user):
    now = int(time.time())
    day = today_date_str()
    state = dict(today=day, team=None, invitations=[], sent=[])
    with connection(store) as c:
        if c is None:
            return state
        team = _current(c, user.id)
        if not team:
            rows = c.execute("SELECT * FROM invites WHERE target=? AND expires>? ORDER BY id DESC",
                             (user.id, now)).fetchall()
            state["invitations"] = [_invite_info(c, store, r) for r in rows]
            return state
        state["team"] = _board(c, store, team, user, day)
        if team["leader"] == user.id:
            rows = c.execute("SELECT id,target,expires FROM invites WHERE team=? AND expires>? ORDER BY id DESC",
                             (team["id"], now)).fetchall()
            names = _names(store, [r["target"] for r in rows if r["target"]])
            state["sent"] = [dict(id=r["id"], name=names[r["target"]]["name"] if r["target"] in names else None,
                                  expires=r["expires"]) for r in rows]
    return state


def _label(text, limit):
    if not text or not text.isprintable() or len(text) > limit:
        fail(f"请填写 1 至 {limit} 个可见字符。", 422)
    return text


def change(store, user, req):
    uid, action, now, today = user.id, req.action, int(time.time()), today_date_str()
    with connection(store, write=action != "preview") as c:
        if c is None:
            fail("邀请码不可用，请核对后重试。", 404)
        team = _current(c, uid)
        if action == "decline":
            c.execute("DELETE FROM invites WHERE target=? AND id=?", (uid, req.item))
            return {}
        if action in ("create", "join", "join_number", "accept", "preview"):
            if team:
                fail("你已有一个小队，请先退出再加入其他小队。")
            if action == "create":
                title = _label(req.text, 30)
                tid = c.execute("INSERT INTO teams(title,leader,created) VALUES (?,?,?)",
                                (title, uid, today)).lastrowid
                _assign_number(c, tid)
            elif action == "join_number":
                tid = _join_number(c, uid, req.text)
            else:
                if action == "accept":
                    invite = c.execute("SELECT * FROM invites WHERE target=? AND id=? AND expires>?",
                                       (uid, req.item, now)).fetchone()
                else:
                    code = normalize(req.text).replace("-", "").replace(" ", "").upper()
                    invite = c.execute("SELECT * FROM invites WHERE code_hash=? AND expires>?",
                                       (digest(code), now)).fetchone()
                info = _invite_info(c, store, invite)
                if action == "preview":
                    return dict(preview=info)
                tid = info["team"]
                if tid != req.team or invite["id"] != req.item:
                    fail("邀请已变更，请重新确认。")
                c.execute("DELETE FROM invites WHERE id=?", (req.item,))
            c.execute("INSERT INTO members(team,uid,joined) VALUES(?,?,?)", (tid, uid, today))
            c.execute("DELETE FROM team_number_exclusions WHERE team=? AND uid=?", (tid, uid))
            c.execute("DELETE FROM invites WHERE target=?", (uid,))
            return {}

        if not team or team["id"] != req.team:
            fail("小队已变化，请刷新后重试。")
        tid = team["id"]
        if action in ("submit", "confirm", "waive"):
            board = _board(c, store, team, user, today)
            team_rules.record(c, board, req, today)
            return {}
        if action == "leave":
            if team["leader"] == uid:
                fail("队长请使用解散小队。")
            c.execute("DELETE FROM members WHERE team=? AND uid=?", (tid, uid))
            return {}
        if team["leader"] != uid:
            fail("只有队长可以管理邀请、成员和共同奖励。", 403)
        if action in ("open_number", "close_number"):
            c.execute("UPDATE team_numbers SET enabled=? WHERE team=?", (int(action=="open_number"), tid))
        elif action in ("invite", "code"):
            c.execute("DELETE FROM invites WHERE expires<=?", (now,))
            if action == "code":
                raw = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(12))
                c.execute("DELETE FROM invites WHERE team=? AND target IS NULL", (tid,))
                c.execute("INSERT INTO invites(team,code_hash,expires) VALUES(?,?,?)",
                          (tid, digest(raw), now+86400))
                return {"code": "-".join(raw[i:i+4] for i in range(0, 12, 4))}
            with store.connection() as db:
                target = db.execute("SELECT id FROM users WHERE canonical=?", (normalize(req.text).casefold(),)).fetchone()
            if not target or _current(c, target[0]):
                fail("无法邀请，请确认账号正确，对方还没有加入小队。")
            if c.execute("SELECT 1 FROM invites WHERE team=? AND target=?", (tid, target[0])).fetchone():
                fail("邀请已发出，等待对方确认即可。")
            c.execute("INSERT INTO invites(team,target,expires) VALUES(?,?,?)", (tid, target[0], now+7*86400))
        elif action == "revoke":
            c.execute("DELETE FROM invites WHERE id=? AND team=?", (req.item, tid))
        elif action == "remove":
            # A removed member needs a new invitation before using this number again.
            c.execute("""INSERT OR IGNORE INTO team_number_exclusions(team,uid)
                         SELECT team,uid FROM members WHERE id=? AND team=? AND uid<>?""", (req.item,tid,uid))
            c.execute("DELETE FROM members WHERE id=? AND team=? AND uid<>?", (req.item, tid, uid))
        elif action == "disband":
            c.execute("UPDATE teams SET closed=1 WHERE id=?", (tid,))
            c.execute("DELETE FROM invites WHERE team=?", (tid,))
            c.execute("DELETE FROM members WHERE team=?", (tid,))
        elif action in ("penalty", "pause"):
            team_rules.schedule(c, tid, today, req)
        elif action == "reward":
            c.execute("INSERT INTO rewards(team,title,days,mode,start) VALUES(?,?,?,?,?)",
                      (tid, _label(req.text, 60), req.days, req.mode, today))
        elif action in ("redeem", "archive"):
            board = _board(c, store, team, user, today)
            reward = next((r for r in board["rewards"] if r["id"] == req.item), None)
            if not reward or reward["redeemed"]:
                fail("奖励已变更，请刷新。")
            if action == "redeem":
                if not reward["unlocked"]:
                    fail("至少两人组队且全员达标才能兑现。")
                c.execute("UPDATE rewards SET redeemed=?,recipients=? WHERE id=? AND team=?",
                          (today, len(board["members"]), req.item, tid))
            else:
                c.execute("UPDATE rewards SET archived=1 WHERE id=? AND team=?", (req.item, tid))
    return {}


@router.get("/api/team")
@router.get("/api/device/team")
def get_team(request: Request, response: Response, notices: bool = False):
    response.headers["Cache-Control"] = "private, no-store"
    store, user = request.state.team_store, request.state.team_user
    if notices:
        with connection(store) as c:
            count = c.execute("SELECT COUNT(*) FROM invites WHERE target=? AND expires>?",
                              (user.id, int(time.time()))).fetchone()[0] if c is not None else 0
        return {"pending": count}
    return overview(store, user)


@router.post("/api/team")
@router.post("/api/device/team")
def update_team(request: Request, req: Action, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return change(request.state.team_store, request.state.team_user, req)
