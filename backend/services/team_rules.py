"""Evaluate scheduled team commitments using calendar days in the site's timezone."""
from datetime import date, timedelta
from fastapi import HTTPException

SCHEMA = """
CREATE TABLE IF NOT EXISTS team_rules(
    id INTEGER PRIMARY KEY AUTOINCREMENT, team INTEGER NOT NULL REFERENCES teams(id),
    starts TEXT NOT NULL, kind TEXT NOT NULL, minutes INTEGER NOT NULL,
    weekdays TEXT NOT NULL, title TEXT NOT NULL, UNIQUE(team,starts)
);
CREATE TABLE IF NOT EXISTS team_actions(
    rule INTEGER NOT NULL REFERENCES team_rules(id), member INTEGER NOT NULL,
    missed TEXT NOT NULL, state TEXT NOT NULL, updated TEXT NOT NULL,
    PRIMARY KEY(rule,member,missed)
);
"""


def tomorrow(day):
    return (date.fromisoformat(day) + timedelta(days=1)).isoformat()


def timeline(c, team):
    return [dict(id=r["id"], starts=r["starts"], title=r["title"], kind=r["kind"],
                 minutes=r["minutes"], weekdays=[int(k) for k in r["weekdays"]])
            for r in c.execute("SELECT * FROM team_rules WHERE team=? ORDER BY starts", (team,))]


def active(rules, day):
    rule = next((r for r in reversed(rules) if r["starts"] <= day), None)
    return rule if rule and rule["kind"] != "off" else None


def schedule(c, tid, day, req):
    start = tomorrow(day)
    weekdays = "".join(str(k) for k in sorted(set(req.weekdays)))
    if req.action == "penalty":
        if not req.text or not req.text.isprintable() or not weekdays:
            raise HTTPException(422, "请填写惩罚内容，并至少选择一天。")
        kind, title = req.condition, req.text
    else:
        kind, title = "off", ""
    # Past obligations keep their original terms. Only tomorrow's draft may be replaced.
    c.execute("DELETE FROM team_rules WHERE team=? AND starts=?", (tid, start))
    c.execute("INSERT INTO team_rules(team,starts,kind,minutes,weekdays,title) VALUES (?,?,?,?,?,?)",
              (tid, start, kind, req.minutes, weekdays, title))


def for_member(rules, decisions, member, joined, today, activity):
    if not rules or activity is None:
        return []
    checked, finished, seconds = activity
    start = max(tomorrow(joined), rules[0]["starts"])
    tasks = []
    for idx, rule in enumerate(rules):
        if rule["kind"] == "off":
            continue
        cur = date.fromisoformat(max(start, rule["starts"]))
        until = min(today, rules[idx+1]["starts"]) if idx+1 < len(rules) else today
        end = date.fromisoformat(until)
        while cur < end:
            day = cur.isoformat()
            scheduled = cur.isoweekday() in rule["weekdays"]
            cur += timedelta(days=1)
            if not scheduled:
                continue
            hit = {"checkin":day in checked, "lesson":day in finished,
                   "minutes":seconds.get(day, 0) >= rule["minutes"]*60}[rule["kind"]]
            state = decisions.get((rule["id"], member, day))
            # A later offline sync or a valid backfill can clear a missed day.
            if hit and state not in ("confirmed", "waived"):
                continue
            tasks.append(dict(rule=rule["id"], member=member, date=day, title=rule["title"],
                              kind=rule["kind"], minutes=rule["minutes"], state=state or "due"))
    return tasks


def record(c, board, req, day):
    # Re-evaluate eligibility and the exact membership within the same write transaction.
    item = next((x for x in board["penalties"] if x["rule"] == req.item and
                 x["date"] == req.missed and x["member"] == req.member), None)
    if not item:
        raise HTTPException(409, "该日记录已变化，请刷新。")
    me = next(m for m in board["members"] if m["me"])
    if req.action == "submit":
        if me["id"] != req.member:
            raise HTTPException(403, "请由本人提交补做。")
        allowed, result = ("due",), "submitted"
    elif not me["leader"]:
        raise HTTPException(403, "请由队长确认或豁免。")
    elif req.action == "confirm":
        allowed, result = ("submitted",), "confirmed"
    else:
        allowed, result = ("due", "submitted"), "waived"
    if item["state"] not in allowed:
        raise HTTPException(409, "补做状态已变化，请刷新。")
    c.execute("""INSERT INTO team_actions(rule,member,missed,state,updated) VALUES (?,?,?,?,?)
                 ON CONFLICT(rule,member,missed) DO UPDATE SET state=excluded.state,updated=excluded.updated""",
              (req.item, req.member, req.missed, result, day))
