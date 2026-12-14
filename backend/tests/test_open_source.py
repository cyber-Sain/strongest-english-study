"""Smoke tests for the open source distribution. No live provider calls."""
from pathlib import Path
import json
import secrets
import tempfile
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import fixture
import accounts
import hosted
import database
from course_import import build
from routers import chat
from services import nce


class Release(unittest.TestCase):
    def test_course_checks(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/"assets").mkdir()
            (root/"assets/check.mp3").write_bytes((fixture.course/"assets/check.mp3").read_bytes())
            doc = json.loads((fixture.course/"manifest.json").read_text("utf8"))
            lesson = doc["books"][0]["lessons"][0]
            path = root/"manifest.json"
            def save():
                path.write_text(json.dumps(doc), encoding="utf8")
                return build(root)
            self.assertEqual(len(save()["files"]),1)
            before = (root/"catalog.json").read_bytes()
            lesson["audio"]["file"]="../check.mp3"
            with self.assertRaises(ValueError):
                save()
            lesson["audio"]["file"]="check.mp3"
            lesson["audio"]["lines"]=[[0.5,"A line."],[0.4,"Wrong order."]]
            with self.assertRaises(ValueError):
                save()
            self.assertEqual((root/"catalog.json").read_bytes(),before)

    def test_no_book(self):
        with patch.object(nce, "CONTENT", fixture.directory/"absent"):
            nce.catalog.cache_clear()
            self.assertEqual(nce.catalog()["items"],{})
        nce.catalog.cache_clear()

    def test_web_and_coach(self):
        store=accounts.store
        store.setup()
        database.init_db()
        pw=secrets.token_urlsafe()
        store.create(accounts.OWNER,pw,bootstrap=True)
        async def offline(**kw):
            if kw.get("on_reply"):
                kw["on_reply"]("How about you?")
            return dict(reply="How about you?",feedback={"score":87,"rewrite":"Good."})
        with TestClient(hosted.app,base_url=hosted.SITE,headers={"Origin":hosted.SITE},follow_redirects=False) as c:
            self.assertEqual(c.get("/course").status_code,303)
            self.assertEqual(c.get("/api/team").status_code,401)
            self.assertEqual(c.post("/_eg/signin",data={"username":accounts.OWNER,"password":pw}).status_code,303)
            c.headers["x-study-profile"]=c.cookies.get(accounts.PROFILE)
            if (fixture.ROOT/"frontend/.next/BUILD_ID").is_file():
                self.assertEqual(c.get("/course").status_code,200)
                self.assertIn("const PACK=",c.get("/study-worker.js").text)
            lesson=c.get("/api/nce/lesson/1-001").json()
            url="/api/nce/file/"+lesson["audio"]["us"]["file"]
            self.assertEqual(c.get(url,headers={"Range":"bytes=0-15"}).status_code,206)
            self.assertEqual(c.get("/api/vocab/queue").json()["core_total"],4)
            self.assertEqual(len(c.get("/api/nce/test/1-1").json()["questions"]),10)
            score=c.post("/api/nce/dictation",json={"lesson":"1-001","item":"w-0","text":"cup"}).json()
            self.assertEqual(score["score"],100)
            sid=c.post("/api/chat/session/start",json={"source_media_id":lesson["media"]}).json()["id"]
            with patch.object(chat,"generate_speaking_reply",offline),patch.object(chat,"_pre_speak"):
                r=c.post("/api/chat/text-turn",headers={"accept":"application/x-ndjson"},
                         json={"session_id":sid,"text":"Hello!"})
                heard,preview,final=map(json.loads,r.text.splitlines())
                self.assertEqual(heard["heard"],"Hello!")
                self.assertEqual(preview["reply"],final["result"]["assistant_message"]["content"])
            c.post("/_eg/signout",data={"next":"/course"})
            self.assertEqual(c.get(url).status_code,401)
