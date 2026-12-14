"""Only disposable stores and synthetic learning records are used."""
from contextlib import ExitStack
from datetime import date, timedelta
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import fixture
import accounts
import hosted
import learner_scope
import database
from routers import team


class TeamFlow(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.store = accounts.Accounts(self.root)
        self.store.setup()
        with learner_scope.use_folder(self.root):
            database.init_db()
        self.store.create("admin", "demo-test", bootstrap=True)
        stack.enter_context(patch.object(hosted, "store", self.store))
        hosted.limits.clear()
        self.clients = {}
        self.users = {}
        for name in ("admin", "Anna", "Bert"):
            client = stack.enter_context(TestClient(hosted.app, base_url=hosted.SITE,
                                                headers={"Origin": hosted.SITE}, follow_redirects=False))
            if name == "admin":
                self.assertEqual(client.post("/_eg/signin", data={"username":name,"password":"demo-test"}).status_code,303)
            else:
                self.assertEqual(client.post("/_eg/register", data={"username":name,"password":"demo-test","confirm":"demo-test"}).status_code,200)
            client.headers["x-study-profile"] = client.cookies.get(accounts.PROFILE)
            self.clients[name] = client
            self.users[name] = self.store.session(client.cookies.get(accounts.COOKIE))
        self.a, self.b, self.c = self.clients.values()
        self.assertIsNone(self.state(self.a)["team"])
        self.assertFalse(team._file(self.store).exists())
        self.act(self.a,"create",text="晨读小队")
        self.tid = self.state(self.a)["team"]["id"]

    def state(self, client):
        res = client.get("/api/team")
        self.assertEqual(res.status_code,200)
        return res.json()

    def act(self, client, action, expect=200, **params):
        params.setdefault("team",getattr(self,"tid",0))
        r = client.post("/api/team",json={"action":action,**params})
        self.assertEqual(r.status_code,expect,r.text[:160])
        return r.json()

    def pair(self):
        self.act(self.a,"invite",text="aNnA")
        self.assertEqual(self.b.get("/api/team?notices=true").json()["pending"],1)
        invites = self.state(self.b)
        self.assertIsNone(invites["team"])
        invite = invites["invitations"][0]
        self.assertEqual(invite["captain"],"admin")
        self.act(self.c,"accept",item=invite["id"],expect=404)
        self.act(self.b,"accept",item=invite["id"])
        self.assertEqual(len(self.state(self.a)["team"]["members"]),2)

    def record(self, name, day, checked=1):
        with learner_scope.use_folder(self.store.folder(self.users[name])),database.db_session() as db:
            db.execute("""INSERT INTO daily_logs(date_str,checked_in,vocab_seconds,listening_seconds,speaking_seconds,note)
                          VALUES(?,?,70,850,80,'private-diary') ON CONFLICT(date_str) DO UPDATE SET
                          checked_in=excluded.checked_in,vocab_seconds=70,listening_seconds=850,speaking_seconds=80,
                          note='private-diary'""",(day.isoformat(),checked))

    def test_invites_and_status(self):
        self.pair()
        self.record("Anna",date.today())
        self.act(self.b,"reward",text="not allowed",expect=403)
        self.act(self.a,"reward",text="周末电影",days=1)
        observed = self.state(self.a)["team"]
        self.assertNotIn("private-diary",str(observed))
        self.assertNotIn(self.users["Anna"].id,str(observed))
        person=observed["members"][1]["status"]
        self.assertTrue(person["checked"])
        self.assertFalse(person["done"])
        self.assertEqual(person["seconds"],1000)
        self.assertFalse(observed["rewards"][0]["unlocked"])
        rid=observed["rewards"][0]["id"]
        self.act(self.a,"redeem",item=rid,expect=409)
        self.record("admin",date.today())
        with learner_scope.use_folder(self.root),database.db_session() as db:
            db.execute("INSERT INTO nce_activity(day,lesson,action,detail) VALUES(?,?,?,?)",
                       (date.today().isoformat(),"1-001","phase","private-task"))
        b=self.state(self.b)["team"]
        self.assertTrue(b["members"][0]["status"]["done"])
        self.assertEqual(len(b["members"][0]["status"]["tasks"]),6)
        self.assertTrue(b["rewards"][0]["unlocked"])
        self.act(self.b,"redeem",item=rid,expect=403)
        self.act(self.a,"redeem",item=rid)
        self.act(self.a,"redeem",item=rid,expect=409)
        self.act(self.b,"leave")
        self.assertIsNone(self.state(self.b)["team"])
        self.assertEqual(len(self.state(self.a)["team"]["members"]),1)
        self.assertEqual(self.state(self.a)["team"]["rewards"][0]["recipients"],2)

    def test_code_and_cancel(self):
        self.act(self.a,"invite",text="Bert")
        self.act(self.c,"decline",item=self.state(self.c)["invitations"][0]["id"])
        self.assertFalse(self.state(self.a)["sent"])
        code=self.act(self.a,"code")["code"]
        entry=self.act(self.c,"preview",text=code)["preview"]
        self.assertFalse(self.state(self.c)["team"])
        self.act(self.a,"revoke",item=entry["id"])
        self.act(self.b,"preview",text=code,expect=404)
        code=self.act(self.a,"code")["code"]
        with patch.object(team.time,"time",return_value=team.time.time()+86401):
            self.act(self.c,"preview",text=code,expect=404)
        preview=self.act(self.b,"preview",text=code.lower())["preview"]
        def join(client):
            return client.post("/api/team",json=dict(action="join",team=self.tid,item=preview["id"],text=code)).status_code
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sorted(pool.map(join,[self.b,self.c])),[200,404])
        members=self.state(self.a)["team"]["members"]
        self.act(self.a,"remove",item=members[-1]["id"])
        self.assertIsNone(self.state(self.c)["team"])
        self.assertIsNone(self.state(self.b)["team"])
        self.act(self.a,"disband")
        self.assertFalse(self.state(self.a)["team"])

    def test_penalty_rules_and_confirmation(self):
        day = date.today()
        self.pair()
        self.act(self.b,"penalty",text="no",expect=403)
        self.act(self.a,"penalty",text="补听一段",weekdays=[],expect=422)
        self.act(self.a,"penalty",text="补听一段",weekdays=[(day+timedelta(days=1)).isoweekday()])
        self.assertFalse(self.state(self.a)["team"]["penalties"])
        self.assertIsNone(self.state(self.a)["team"]["rule"])
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=1)).isoformat()):
            self.assertFalse(self.state(self.b)["team"]["penalties"])
        self.record("admin",day+timedelta(days=1))
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=3)).isoformat()):
            board=self.state(self.a)["team"]
            self.assertEqual(len(board["penalties"]),1)
            p=board["penalties"][0]
            self.assertEqual(p["member"],board["members"][1]["id"])
            fields=dict(item=p["rule"],member=p["member"],missed=p["date"])
            self.act(self.a,"submit",expect=403,**fields)
            self.act(self.a,"confirm",expect=409,**fields)
            self.act(self.b,"submit",**fields)
            self.assertEqual(self.state(self.a)["team"]["penalties"][0]["state"],"submitted")
            self.act(self.b,"confirm",expect=403,**fields)
            self.act(self.a,"confirm",**fields)
            self.assertEqual(self.state(self.b)["team"]["penalties"][0]["state"],"confirmed")
            self.act(self.a,"confirm",expect=409,**fields)

    def test_minutes_lesson_backfill_and_pause(self):
        day=date.today()
        self.pair()
        self.act(self.a,"penalty",text="补朗读",condition="minutes",minutes=16)
        self.record("Anna",day+timedelta(days=1))
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=2)).isoformat()):
            a=self.state(self.a)["team"]["penalties"]
            self.assertEqual(len(a),1)
            self.assertFalse(self.state(self.b)["team"]["penalties"])
            self.record("admin",day+timedelta(days=1))
            self.assertFalse(self.state(self.a)["team"]["penalties"])
            self.act(self.a,"penalty",text="重听一课",condition="lesson")
            self.assertEqual(self.state(self.a)["team"]["rule"]["kind"],"minutes")
            self.assertEqual(self.state(self.a)["team"]["nextRule"]["kind"],"lesson")
        self.record("admin",day+timedelta(days=2))
        self.record("Anna",day+timedelta(days=2))
        with learner_scope.use_folder(self.root),database.db_session() as db:
            db.execute("INSERT INTO nce_activity(day,lesson,action,detail) VALUES(?,?,?,?)",
                       ((day+timedelta(days=3)).isoformat(),"1-001","complete",""))
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=4)).isoformat()):
            a=self.state(self.a)["team"]["penalties"]
            self.assertEqual(len(a),1)
            p=a[0]
            self.assertEqual(p["title"],"重听一课")
            self.act(self.a,"waive",item=p["rule"],member=p["member"],missed=p["date"])
            self.assertEqual(self.state(self.b)["team"]["penalties"][0]["state"],"waived")
            self.act(self.a,"pause")
            self.assertIsNone(self.state(self.a)["team"]["nextRule"])
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=7)).isoformat()):
            tasks=self.state(self.a)["team"]["penalties"]
            self.assertEqual(len(tasks),3)
            self.assertEqual(tasks[0]["date"],(day+timedelta(days=4)).isoformat())

    def test_fixed_team_number(self):
        from unittest.mock import patch
        a=self.state(self.a)["team"]
        number=a["number"]
        self.assertRegex(number,r"^[1-9][0-9]{8}$")
        self.assertTrue(a["numberOpen"])
        self.assertNotIn(number,str(self.state(self.c)))
        self.act(self.a,"invite",text="Anna")
        self.act(self.b,"join_number",text=number[:-1]+str((int(number[-1])+1)%10),expect=422)
        self.assertEqual(len(self.state(self.b)["invitations"]),1)
        self.act(self.a,"close_number")
        self.act(self.b,"join_number",text=number,expect=404)
        self.act(self.a,"open_number")
        self.act(self.b,"join_number",text=number[:3]+" "+number[3:6]+"-"+number[6:])
        self.act(self.b,"close_number",expect=403)
        self.act(self.b,"join_number",text=number,expect=409)
        self.act(self.c,"join_number",text=number)
        joined=self.state(self.b)["team"]
        self.assertEqual(joined["number"],number)
        self.assertEqual(len(joined["members"]),3)
        self.assertFalse(self.state(self.a)["sent"])
        member_id=next(x["id"] for x in joined["members"] if x["me"])
        self.act(self.a,"remove",item=member_id)
        self.act(self.b,"join_number",text=number,expect=404)
        self.act(self.a,"invite",text="Anna")
        self.act(self.b,"accept",item=self.state(self.b)["invitations"][0]["id"])
        self.act(self.b,"leave")
        self.act(self.b,"join_number",text=number)
        self.act(self.a,"disband")
        self.act(self.b,"join_number",text=number,expect=404)
        # Even a random collision must not recycle a disbanded team's number.
        other = (int(number[:8])-10000000+1)%90000000
        with patch.object(team.secrets,"randbelow",side_effect=[int(number[:8])-10000000,other]):
            self.act(self.a,"create",text="新的小队")
        self.assertNotEqual(self.state(self.a)["team"]["number"],number)

    def test_existing_team_number_backfill(self):
        import sqlite3
        from contextlib import closing
        self.act(self.a,"reward",text="旧奖励")
        self.act(self.a,"invite",text="Anna")
        # A separate pre-upgrade fixture contains all original team data, no numbering tables.
        old=accounts.Accounts(self.root/"legacy")
        old.directory.mkdir(parents=True)
        with closing(sqlite3.connect(team._file(self.store))) as source, closing(sqlite3.connect(team._file(old))) as target:
            for statement in source.iterdump():
                if "team_number" not in statement:
                    target.execute(statement)
        with team.connection(old) as c:
            number=c.execute("SELECT number FROM team_numbers").fetchone()[0]
            self.assertRegex(number,r"^[1-9][0-9]{8}$")
        team._initialize.cache_clear()
        with team.connection(old) as c:
            self.assertEqual(c.execute("SELECT number FROM team_numbers").fetchone()[0],number)
            for table in ("teams","members","invites","rewards"):
                self.assertEqual(c.execute("SELECT count(*) FROM "+table).fetchone()[0],1)

    def test_streak_and_join_date(self):
        day=date.today()
        self.pair()
        self.record("admin",day-timedelta(days=1))
        for mode in ("total","streak"):
            self.act(self.a,"reward",text=mode,days=2,mode=mode)
        for name in ("admin","Anna"):
            self.record(name,day)
            self.record(name,day+timedelta(days=2))
        with patch.object(team,"today_date_str",return_value=(day+timedelta(days=2)).isoformat()):
            r=self.state(self.b)["team"]["rewards"]
            self.assertFalse(r[0]["unlocked"])
            self.assertTrue(r[1]["unlocked"])
            self.assertEqual(r[1]["values"],[2,2])
            for name in ("admin","Anna"):
                self.record(name,day+timedelta(days=1))
            self.assertTrue(self.state(self.b)["team"]["rewards"][0]["unlocked"])
            self.act(self.a,"archive",item=r[0]["id"])
            self.assertEqual(len(self.state(self.b)["team"]["rewards"]),1)
