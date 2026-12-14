"""Server-rendered account pages, available before the learning client is loaded."""
from html import escape
from pathlib import Path
from fastapi.responses import HTMLResponse
from accounts import User

CSS=Path(__file__).with_name("accounts.css").read_text("utf8")
BASE="/_eg/"

def e(value):
    return escape(str(value),quote=True)


def field(key,title,kind="text",*,auto="off",hint="",minimum=0,value=""):
    limit=256 if kind=="password" else (254 if kind=="email" else 128)
    extra=' inputmode="numeric" pattern="[0-9]{8}"' if key=="otp" else ""
    if minimum:extra+=f' minlength="{minimum}"'
    return f'''<label>{title}<input type="{kind}" name="{key}" autocomplete="{auto}" autocapitalize="none"
       spellcheck="false" maxlength="{limit}" placeholder="{e(hint)}" required value="{e(value)}"{extra}></label>'''


def form(action,body,button,dest,variant=""):
    return f'''<form method="post" action="{BASE}{action}">
    <input type="hidden" name="next" value="{e(dest)}">{body}
    <button class="{variant}" type="submit">{e(button)}</button></form>'''


def link(route,text,dest):
    return f'<a href="{BASE}{route}?next={e(dest)}">{e(text)}</a>'


def page(title,info,body,dest,notice="",error="",status=200):
    flash=(f'<div role="alert">{e(error)}</div>' if error else
           f'<div role="status">{e(notice)}</div>' if notice else "")
    back='<a class="front" href="/">返回自习室</a>' if dest!="/" else ""
    return HTMLResponse(f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
      <title>最强英语自习室</title><link rel="icon" href="/sain-study.svg" type="image/svg+xml">
      <link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/sain-study.svg"><meta name="apple-mobile-web-app-capable" content="yes">
      <style>{CSS}</style></head><body><main>
      <header><img src="/sain-study.svg" alt="" width="38" height="38">最强英语自习室</header>
      <section><h1>{e(title)}</h1><p>{e(info)}</p>{flash}{body}</section></main>{back}</body></html>''',
      status_code=status,headers={"Cache-Control":"private, no-store",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"})


def account_page(screen,dest,user:User|None,mail=False,count=0,address="",key="",**feedback):
    login=link("signin","返回登录",dest)
    forgot=link("forgot","忘记密码？",dest)
    register=link("register","注册账号",dest)
    account=link("account","返回账号设置",dest)
    name=field("username","账号",auto="username",hint="至少 4 个字符",minimum=4)
    current=field("password","当前密码","password",auto="current-password")
    new=field("new_password","新密码","password",auto="new-password",hint="至少 6 个字符",minimum=6)
    confirm=field("confirm","确认密码","password",auto="new-password",hint="再次输入密码",minimum=6)
    mailfield=field("email","邮箱","email",auto="email",hint="输入邮箱地址",value=address)
    otp=field("otp","邮箱验证码",auto="one-time-code",hint="8 位验证码，10 分钟有效")
    def render(title,info,body):
        return page(title,info,body,dest,**feedback)
    if screen=="signin":
        return render("账号登录","登录后继续上次的课程。",form("signin",
            name+field("password","密码","password",auto="current-password",hint="请输入密码",minimum=6),
            "登录并继续学习",dest)+f'<nav>{register}{forgot}</nav><small>仅在个人设备登录，登录状态最长保留 30 天。</small>')
    if screen=="register":
        return render("注册账号","新账号从第一册第 1 课开始，可以自由选课。",form("register",name+
           field("password","密码","password",auto="new-password",minimum=6,hint="至少 6 个字符")+confirm,
           "创建账号",dest)+f'<nav>{login}</nav><small>不强制大小写、数字或符号。建议使用较长的独立密码。</small>')
    if screen=="forgot":
        recovery=link("recover","用恢复码重设密码",dest)
        email_block=(form("send-reset",mailfield,"发送邮箱验证码",dest)+link("reset-email","已有验证码",dest)
             if mail else '<p class="hint">邮箱服务尚未开通。请使用注册时保存的恢复码。</p>')
        return render("找回密码","请使用已绑定的邮箱或个人恢复码。",
           email_block+f'<nav>{recovery}{login}</nav>')
    if screen=="recover":
        return render("恢复码找回","恢复码仅可使用一次，成功后所有设备会退出。",
          form("recover",name+field("key","个人恢复码","password",hint="注册时保存的完整恢复码")+new+confirm,
               "重设密码",dest)+f'<nav>{login}</nav>')
    if screen=="reset-email":
        return render("通过邮箱重置","如果该邮箱已验证绑定，我们会向它发送验证码。请在 10 分钟内使用。",
          form("reset-email",mailfield+otp+new+confirm,"重设密码",dest)+f'<nav>{login}{link("forgot","重新申请",dest)}</nav>')
    if user is None:
        raise ValueError("Sign-in required")
    if screen=="key":
        return render("请保存你的恢复码","账号 "+user.name+" 的恢复码只在本页显示一次。请存入自己的密码管理器，不要发给他人。",
        f'''<pre>{e(key)}</pre><p class="hint">重新生成或重置密码后，旧恢复码会失效。</p>
        <a class="button" href="{e(dest)}">已保存，进入学习</a><nav>{link("account","管理我的账号",dest)}</nav>''')
    if screen=="bind-code":
        return render("验证邮箱","请查看该邮箱中的验证码。验证成功后才能用于找回密码。",
            form("bind-code",mailfield+otp,"确认绑定",dest)+f"<nav>{account}</nav>")
    address_text=e(user.email) if user.email else "尚未绑定邮箱"
    email_form=(form("send-bind",mailfield+current,"发送验证邮件",dest)+
                link("bind-code","输入已收到的验证码",dest) if mail else '<p class="hint">邮箱服务尚未开通，暂时无法绑定。请先保存恢复码。</p>')
    recovery_info="已设置恢复码。生成新码会立即使旧码失效。" if user.has_key else "尚无恢复码。请生成并保管一份，用于忘记密码时恢复账号。"
    return render("账号设置","当前账号 "+user.name+" · "+str(count)+" 个有效登录",
      f'''<a class="button" href="{e(dest)}">返回自习室</a>
      <details><summary>找回邮箱</summary><p>{address_text}</p>{email_form}</details>
      <details {"" if user.has_key else "open"}><summary>个人恢复码</summary><p>{recovery_info}</p>
        {form("new-key",current,"生成新恢复码",dest,"light")}</details>
      <details><summary>修改密码</summary><p>修改后会退出所有设备并注销旧恢复码。</p>
        {form("change-password",current+new+confirm,"保存新密码",dest)}</details>
      <div class="exit">{form("signout","","退出此设备",dest,"light")}{form("signout-all","","退出所有设备",dest,"light")}</div>''')
