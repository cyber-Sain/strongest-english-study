"""Functional regression tests use freshly generated databases, never production accounts."""
from pathlib import Path
import re
import sys
import tempfile
import unittest
from contextlib import ExitStack
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import fixture
import accounts
import hosted
import learner_scope
import database


class AccountsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stack=ExitStack()
        cls.tmp=Path(cls.stack.enter_context(tempfile.TemporaryDirectory()))
        cls.store=accounts.Accounts(cls.tmp)
        cls.store.setup()
        with learner_scope.use_folder(cls.tmp):
            database.init_db()
        cls.store.create('admin','test-only-local',bootstrap=True)
        cls.stack.enter_context(patch.object(hosted,'store',cls.store))
        cls.mail=cls.stack.enter_context(patch.object(hosted.account_mail,'enabled',return_value=False))
        cls.sender=cls.stack.enter_context(patch.object(hosted.account_mail,'deliver'))

    @classmethod
    def tearDownClass(cls):
        cls.stack.close()

    def setUp(self):
        hosted.limits.clear()
        self.mail.return_value=False
        self.sender.reset_mock()

    def client(self):
        c=TestClient(hosted.app,base_url=hosted.SITE,headers={'Origin':hosted.SITE},follow_redirects=False)
        self.addCleanup(c.close)
        return c

    def form(self,c,route,**values):
        return c.post('/_eg/'+route,data=values or {'next':'/course'})

    def register(self,c,name):
        r=self.form(c,'register',username=name,password='123456',confirm='123456')
        self.assertEqual(r.status_code,200)
        result=re.search(r'<pre>([^<>]+)</pre>',r.text)
        self.assertIsNotNone(result)
        return result[1]

    def test_registration(self):
        c=self.client()
        self.assertEqual(c.get('/api/nce/state').status_code,401)
        for name,pw in [('abc','123456'),('四字帐号','12345'),('ＡＤＭＩＮ','123456')]:
            self.assertEqual(self.form(c,'register',username=name,password=pw,confirm=pw).status_code,400)
        self.register(c,'四字帐号')
        self.assertIn('尚未开通',c.get('/_eg/forgot').text)
        self.assertEqual(self.form(c,'send-reset',email='demo@example.org').status_code,503)
        self.sender.assert_not_called()
        self.assertEqual(self.form(c,'signout').status_code,303)
        self.assertEqual(c.get('/api/nce/home').status_code,401)
        self.assertEqual(self.form(c,'signin',username='四字帐号',password='123456').status_code,303)
        self.assertIn('个人恢复码',c.get('/_eg/account').text)

    def test_learner_isolation(self):
        a,b,c=self.client(),self.client(),self.client()
        self.assertEqual(self.form(a,'signin',username='ADMIN',password='test-only-local').status_code,303)
        self.register(b,'abcd')
        self.register(c,'wxyz')
        def init(client):
            header=client.cookies.get(accounts.PROFILE)
            client.headers['x-study-profile']=header
            s=client.get('/api/nce/state')
            self.assertEqual(s.status_code,200)
            self.assertEqual(s.json()['current'],'1-001')
        with ThreadPoolExecutor(3) as pool:list(pool.map(init,[a,b,c]))
        self.assertEqual(a.post('/api/nce/change',json={'action':'start','key':'1-007'}).status_code,200)
        self.assertEqual(b.post('/api/nce/change',json={'action':'select','key':'2-001'}).status_code,200)
        self.assertEqual(b.post('/api/stats/heartbeat',json={'module':'listening','seconds':12}).status_code,200)
        self.assertEqual(c.get('/api/stats/today').json()['listening_seconds'],0)
        self.assertEqual(b.get('/api/stats/today').json()['listening_seconds'],12)
        def read(client):return client.get('/api/nce/state').json()['current']
        with ThreadPoolExecutor(3) as pool:
            self.assertEqual(list(pool.map(read,[a,b,c]*4)),['1-007','2-001','1-001']*4)
        self.assertEqual(c.get('/api/nce/home').json()['state']['progress'],{})
        self.assertEqual(b.get('/api/chat/sessions').status_code,200)
        dirs=[]
        for i,client in enumerate((a,b,c)):
            user=self.store.session(client.cookies.get(accounts.COOKIE))
            root=self.store.folder(user)
            self.assertTrue((root/'learning.db').exists())
            dirs.append(root)
            for folder in ('media','audio_cache'):
                (root/folder/'same.mp3').write_bytes(bytes([i]))
        self.assertEqual(len(set(dirs)),3)
        self.assertEqual(dirs[0],self.tmp)
        for i,client in enumerate((a,b,c)):
            for folder in ('media','audio'):
                r=client.get('/static/'+folder+'/same.mp3')
                self.assertEqual(r.status_code,200)
                self.assertEqual(r.content,bytes([i]))
        self.assertEqual(b.post('/api/nce/change',headers={'x-study-profile':a.headers['x-study-profile']},
             json={'action':'select','key':'1-003'}).status_code,409)
        self.assertEqual(read(b),'2-001')

    def test_recovery_and_sessions(self):
        a,b=self.client(),self.client()
        key=self.register(a,'recoverable')
        self.assertEqual(self.form(b,'signin',username='recoverable',password='123456').status_code,303)
        data=dict(username='recoverable',key=key,new_password='newpass',confirm='newpass')
        self.assertEqual(self.form(self.client(),'recover',**data).status_code,200)
        self.assertEqual(self.form(self.client(),'recover',**data).status_code,400)
        for c in (a,b):self.assertEqual(c.get('/api/nce/state').status_code,401)
        self.assertEqual(self.form(a,'signin',username='recoverable',password='newpass').status_code,303)
        self.assertEqual(self.form(a,'change-password',password='newpass',new_password='otherpw',confirm='otherpw').status_code,200)
        self.assertEqual(a.get('/api/nce/state').status_code,401)

    def test_verified_email(self):
        c=self.client()
        self.register(c,'mail-account')
        self.mail.return_value=True
        addr='learner@example.org'
        self.assertEqual(self.form(c,'send-bind',email=addr,password='123456').status_code,200)
        bind=self.sender.call_args.args[1]
        self.assertIsNone(self.store.find_email(addr))
        self.assertEqual(self.form(c,'bind-code',email=addr,otp=bind).status_code,200)
        self.assertEqual(self.store.find_email(addr).name,'mail-account')
        other=self.client()
        self.assertEqual(self.form(other,'send-reset',email=addr).status_code,200)
        code=self.sender.call_args.args[1]
        self.assertEqual(self.sender.call_args.args[2],'reset')
        fields=dict(email=addr,otp=code,new_password='updated',confirm='updated')
        self.assertEqual(self.form(other,'reset-email',**fields).status_code,200)
        self.assertEqual(self.form(other,'reset-email',**fields).status_code,400)
        self.assertEqual(c.get('/api/nce/state').status_code,401)
        self.assertEqual(self.form(other,'signin',username='mail-account',password='updated').status_code,303)

if __name__=='__main__':
    unittest.main()
