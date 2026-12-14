"""Local account directory. Account names are never used as filesystem paths."""
import hashlib
import hmac
import re
import secrets
import shutil
import sqlite3
import threading
import tempfile
import time
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from config import SITE, settings
import learner_scope

COOKIE = "__Host-study" if SITE.startswith("https://") else "study_local"
PROFILE = "sain_profile"
LIFETIME = 30 * 86400
OWNER = "admin"
COST = 1 << 17
_password_workers = threading.BoundedSemaphore(2)


class Problem(Exception):
    """Messages safe for display on the account forms."""


def normalize(value):
    return unicodedata.normalize("NFKC",value).strip()


def username(value):
    name=normalize(value)
    if len(name)<4 or len(name)>64 or not name.isprintable():
        raise Problem("账号需要 4 至 64 个字符，可以使用中文。")
    return name


def password(value,confirm):
    if not 6 <= len(value) <= 256:
        raise Problem("密码需要 6 至 256 个字符。")
    if confirm!=value:
        raise Problem("两次输入的密码不一致。")
    return value


def email_address(raw):
    address=normalize(raw).casefold()
    if len(address)>254 or not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+",address):
        raise Problem("请填写有效的邮箱地址。")
    return address


def digest(text):
    return hashlib.sha256(text.encode("utf8")).hexdigest()


def recovery_key():
    raw=secrets.token_hex(16).upper()
    return "-".join(raw[i:i+4] for i in range(0,len(raw),4))


def recovery_digest(key):
    return digest(key.replace("-", "").replace(" ","").upper())


def derive(value,salt=None):
    salt=salt or secrets.token_hex(16)
    if not _password_workers.acquire(timeout=4):
        raise Problem("请求较多，请稍后重试。")
    try:
        check=hashlib.scrypt(value.encode("utf8"),salt=bytes.fromhex(salt),n=COST,r=8,p=1,
                             dklen=32,maxmem=192*1024*1024)
        return "scrypt1$"+salt+"$"+check.hex()
    finally:
        _password_workers.release()


def matches(value,record):
    _,salt,_=record.split("$")
    return hmac.compare_digest(derive(value,salt),record)


@dataclass(frozen=True)
class User:
    id: str
    name: str
    email: str | None
    owner: bool
    version: int
    has_key: bool

    @property
    def profile(self):
        return "main" if self.owner else self.id


def user_from(row):
    return User(row['id'],row['name'],row['email'],bool(row['owner']),row['version'],bool(row['recovery']))


class Accounts:
    def __init__(self,root:Path):
        self.root=root
        self.directory=root/'accounts'
        self.db=self.directory/'identity.sqlite3'
        self._ready=set()
        self._locks=[threading.Lock() for _ in range(16)]
        self._mail_key=None
        self._material_key=None
        self._seed_lock=threading.Lock()
        self._seed=None

    def material(self):
        """Generate the base image once per server process in a fresh temporary directory."""
        from database import init_db
        with self._seed_lock:
            if self._seed is None:
                with tempfile.TemporaryDirectory(prefix="sain-material-") as tmp:
                    folder=Path(tmp)
                    with learner_scope.use_folder(folder):
                        init_db(seed_only=True)
                    seed=folder/"learning.db"
                    with sqlite3.connect(seed) as c:
                        for table in ("nce_progress","nce_dictation","nce_activity","nce_tests",
                                      "lesson_practice","chat_sessions","daily_logs"):
                            if c.execute("SELECT 1 FROM "+table+" LIMIT 1").fetchone():
                                raise RuntimeError("Learner data in course template")
                        if (settings.course_dir/"catalog.json").is_file() and not c.execute("SELECT 1 FROM nce_media LIMIT 1").fetchone():
                            raise RuntimeError("Course catalogue missing")
                    c.close()
                    self._seed=seed.read_bytes()
            return self._seed

    @contextmanager
    def connection(self,write=False):
        conn=sqlite3.connect(self.db,timeout=10,isolation_level=None)
        conn.row_factory=sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            if write:
                conn.execute("BEGIN IMMEDIATE")
            yield conn
            if write:conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def setup(self):
        self.directory.mkdir(parents=True,exist_ok=True)
        with self.connection() as conn:
            conn.executescript("""
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS users(
                id TEXT PRIMARY KEY, name TEXT NOT NULL, canonical TEXT UNIQUE NOT NULL,
                secret TEXT NOT NULL, owner INTEGER NOT NULL DEFAULT 0,
                email TEXT UNIQUE, recovery TEXT, version INTEGER DEFAULT 1 NOT NULL,
                created INTEGER NOT NULL, CHECK(owner=0 OR (owner=1 AND canonical='admin')));
              CREATE UNIQUE INDEX IF NOT EXISTS only_owner ON users(owner) WHERE owner=1;
              CREATE TABLE IF NOT EXISTS sessions(
                fingerprint TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                issued INTEGER NOT NULL, expires INTEGER NOT NULL);
              CREATE INDEX IF NOT EXISTS session_user ON sessions(uid);
              CREATE TABLE IF NOT EXISTS codes(
                uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                purpose TEXT NOT NULL, email TEXT NOT NULL, check_value TEXT NOT NULL,
                created INTEGER NOT NULL, expires INTEGER NOT NULL, left_tries INTEGER NOT NULL,
                PRIMARY KEY(uid,purpose));
              CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)
            conn.execute("INSERT OR IGNORE INTO config VALUES('mail-key',?)",(secrets.token_hex(32),))
            self._mail_key=bytes.fromhex(conn.execute("SELECT value FROM config WHERE key='mail-key'").fetchone()[0])
            conn.execute("INSERT OR IGNORE INTO config VALUES('material-key',?)",(secrets.token_hex(32),))
            self._material_key=bytes.fromhex(conn.execute("SELECT value FROM config WHERE key='material-key'").fetchone()[0])

    def client_material(self,user,edition):
        # Dedicated encryption material, never used to authenticate requests.
        context=f"library-v1:{user.id}:{user.version}:{edition}".encode()
        return hmac.new(self._material_key,context,"sha256").hexdigest()

    def owner_exists(self):
        with self.connection() as c:
            return bool(c.execute("SELECT 1 FROM users WHERE owner=1 AND canonical=?",(OWNER,)).fetchone())

    def create(self,name,value,*,bootstrap=False):
        name=username(name)
        password(value,value)
        canonical=name.casefold()
        if bootstrap != (canonical==OWNER):
            raise Problem("这个账号已经使用，请换一个。")
        if not bootstrap and (not self.owner_exists() or shutil.disk_usage(self.root).free<1024**3):
            raise Problem("注册暂时不可用，请稍后重试。")
        key=None if bootstrap else recovery_key()
        uid=secrets.token_hex(16)
        secret=derive(value)
        try:
            with self.connection(True) as c:
                c.execute("""INSERT INTO users(id,name,canonical,secret,owner,recovery,created)
                          VALUES(?,?,?,?,?,?,?)""",
                          (uid,name,canonical,secret,int(bootstrap),recovery_digest(key) if key else None,int(time.time())))
                user=user_from(c.execute("SELECT * FROM users WHERE id=?",(uid,)).fetchone())
        except sqlite3.IntegrityError:
            raise Problem("这个账号已经使用，请换一个。") from None
        return user,key

    def folder(self,user):
        if user.owner:
            if user.name!=OWNER:raise RuntimeError("Owner mismatch")
            return self.root
        if not re.fullmatch(r"[0-9a-f]{32}",user.id):raise RuntimeError("Invalid learner ID")
        return self.root/'learners'/user.id

    def prepare(self,user):
        """Install material from the course catalogue, never from another user's database."""
        if user.id in self._ready:return
        with self._locks[int(user.id[0],16)]:
            if user.id in self._ready:return
            from database import init_db
            folder=self.folder(user)
            if user.owner and not (folder/'learning.db').is_file():
                raise RuntimeError("Original learning database missing")
            if not user.owner and not (folder/"learning.db").exists():
                material=self.material()
                folder.mkdir(parents=True,exist_ok=True)
                # Publish a complete, new file only. Never overwrite a learner database.
                with tempfile.NamedTemporaryFile(dir=folder,delete=False) as f:
                    f.write(material)
                import os
                temp=Path(f.name)
                try:os.link(temp,folder/"learning.db")
                except FileExistsError:pass
                finally:temp.unlink(missing_ok=True)
            with learner_scope.use_folder(folder):
                init_db()
            self._ready.add(user.id)

    def authenticate(self,name,value):
        with self.connection() as c:
            row=c.execute("SELECT * FROM users WHERE canonical=?",(normalize(name).casefold(),)).fetchone()
        record=row['secret'] if row else "scrypt1$"+"0"*32+"$"+"0"*64
        if not matches(value,record) or not row:raise Problem("账号或密码不正确，请重新输入。")
        return user_from(row)

    def new_session(self,user,*,local=False,device=False):
        token=secrets.token_urlsafe(32)
        now=int(time.time())
        with self.connection(True) as c:
            if not c.execute("SELECT 1 FROM users WHERE id=? AND version=?",(user.id,user.version)).fetchone():
                raise Problem("登录信息已更新，请重新登录。")
            c.execute("DELETE FROM sessions WHERE expires<=?",(now,))
            channel="device:" if device else "loopback:" if local else ""
            c.execute("INSERT INTO sessions VALUES(?,?,?,?)",(digest(channel+token),user.id,now,now+LIFETIME))
        return token

    def session(self,token):
        if not token or len(token)>128:return None
        with self.connection() as c:
            row=c.execute("""SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid
                             WHERE s.fingerprint=? AND s.expires>?""",(digest(token),int(time.time()))).fetchone()
            return user_from(row) if row else None

    def logout(self,token):
        with self.connection(True) as c:c.execute("DELETE FROM sessions WHERE fingerprint=?",(digest(token),))

    def revoke(self,user):
        with self.connection(True) as c:
            c.execute("DELETE FROM sessions WHERE uid=?",(user.id,))

    def session_count(self,user):
        with self.connection() as c:
            return c.execute("SELECT count(*) FROM sessions WHERE uid=? AND expires>?",(user.id,int(time.time()))).fetchone()[0]

    def owner_sessions(self,clear=False):
        with self.connection(clear) as c:
            if clear:c.execute("DELETE FROM sessions WHERE uid IN (SELECT id FROM users WHERE owner=1)")
            return c.execute("SELECT count(*) FROM sessions WHERE uid IN (SELECT id FROM users WHERE owner=1) AND expires>?",(int(time.time()),)).fetchone()[0]

    def require_password(self,user,value):
        verified=self.authenticate(user.name,value)
        if verified!=user:raise Problem("账号信息已更新，请刷新后重试。")

    def replace_key(self,user,value):
        self.require_password(user,value)
        key=recovery_key()
        with self.connection(True) as c:
            if not c.execute("UPDATE users SET recovery=? WHERE id=? AND version=?",(recovery_digest(key),user.id,user.version)).rowcount:
                raise Problem("账号信息已更新，请重新登录。")
        return key

    def _set_password(self,c,user,secret):
        if not c.execute("UPDATE users SET secret=?,version=version+1,recovery=NULL WHERE id=? AND version=?",
                         (secret,user.id,user.version)).rowcount:
            raise Problem("账号信息已变更，请重新登录。")
        c.execute("DELETE FROM codes WHERE uid=?",(user.id,))
        c.execute("DELETE FROM sessions WHERE uid=?",(user.id,))

    def change_password(self,user,old,new):
        self.require_password(user,old)
        secret=derive(password(new,new))
        with self.connection(True) as c:self._set_password(c,user,secret)

    def reset_with_key(self,name,key,new):
        secret=derive(password(new,new))
        with self.connection(True) as c:
            row=c.execute("SELECT * FROM users WHERE canonical=?",(normalize(name).casefold(),)).fetchone()
            if not row or not row["recovery"] or not hmac.compare_digest(row["recovery"],recovery_digest(key)):
                raise Problem("账号或恢复码不正确，或恢复码已使用。")
            self._set_password(c,user_from(row),secret)

    def find_email(self,address):
        with self.connection() as c:
            row=c.execute("SELECT * FROM users WHERE email=?",(email_address(address),)).fetchone()
            return user_from(row) if row else None

    def _code_hash(self,uid,purpose,address,code):
        return hmac.new(self._mail_key,("\0".join([uid,purpose,address,code])).encode(),"sha256").hexdigest()

    def make_code(self,user,purpose,address):
        address=email_address(address)
        code=f"{secrets.randbelow(100000000):08d}"
        now=int(time.time())
        with self.connection(True) as c:
            u=c.execute("SELECT * FROM users WHERE id=? AND version=?",(user.id,user.version)).fetchone()
            if not u or purpose=='reset' and u['email']!=address:return None
            if purpose=='bind' and c.execute("SELECT 1 FROM users WHERE email=?",(address,)).fetchone():
                raise Problem("这个邮箱已经绑定，请使用其他邮箱。")
            row=c.execute("SELECT created FROM codes WHERE uid=? AND purpose=?",(user.id,purpose)).fetchone()
            if row and now-row[0]<60:return None
            c.execute("INSERT OR REPLACE INTO codes VALUES(?,?,?,?,?,?,5)",
                      (user.id,purpose,address,self._code_hash(user.id,purpose,address,code),now,now+600))
        return code

    def finish_code(self,address,code,*,binding=None,new=None):
        address=email_address(address)
        purpose="bind" if binding else "reset"
        secret=None if binding else derive(password(new,new))
        accepted=False
        with self.connection(True) as c:
            if binding:
                row=c.execute("SELECT * FROM users WHERE id=? AND version=?",(binding.id,binding.version)).fetchone()
            else:
                row=c.execute("SELECT * FROM users WHERE email=?",(address,)).fetchone()
            if row:
                uid=row["id"]
                ticket=c.execute("SELECT * FROM codes WHERE uid=? AND purpose=?",(uid,purpose)).fetchone()
                if ticket and ticket["expires"]>time.time() and ticket["left_tries"]>0:
                    check=self._code_hash(uid,purpose,address,code.strip())
                    if ticket["email"]==address and hmac.compare_digest(check,ticket["check_value"]):
                        if binding:
                            try:c.execute("UPDATE users SET email=? WHERE id=?",(address,uid))
                            except sqlite3.IntegrityError:raise Problem("该邮箱已绑定，请更换邮箱。") from None
                            c.execute("DELETE FROM codes WHERE uid=?",(uid,))
                        else:self._set_password(c,user_from(row),secret)
                        accepted=True
                    else:c.execute("UPDATE codes SET left_tries=left_tries-1 WHERE uid=? AND purpose=?",(uid,purpose))
        if not accepted:raise Problem("验证码无效或已过期，请检查邮箱或重新申请。")


store=Accounts(settings.data_dir)


if __name__=="__main__":
    import getpass
    store.setup()
    if store.owner_exists():raise SystemExit("The owner already exists. No changes made.")
    from database import init_db
    init_db()
    store.create(OWNER,getpass.getpass("Set the admin account password (hidden): "),bootstrap=True)
    print("Owner account initialized; current learning database retained.")
