"""SMTP delivery for account verification. No password is stored in the repo."""
from email.message import EmailMessage
import logging
import os
import smtplib
import ssl
from accounts import email_address,Problem

def configuration():
    config={k:os.getenv("STUDY_SMTP_"+k.upper(),"") for k in ("host","port","user","password","sender","mode")}
    if not all(config.get(k) for k in ("host","user","password","sender","port")):
        raise ValueError("SMTP not configured")
    config["sender"]=email_address(config["sender"])
    config["port"]=int(config["port"])
    if config["mode"] not in ("ssl","starttls") or not 1<=config["port"]<=65535:
        raise ValueError("Invalid mail protocol")
    return config


def enabled():
    try:
        configuration()
        return True
    except (ValueError,KeyError,TypeError,OSError,Problem):
        return False


def smtp_session(conf):
    tls=ssl.create_default_context()
    args=(conf["host"],conf["port"])
    smtp=smtplib.SMTP_SSL(*args,context=tls,timeout=15) if conf["mode"]=="ssl" else smtplib.SMTP(*args,timeout=15)
    try:
        if conf["mode"]=="starttls":smtp.starttls(context=tls)
        smtp.login(conf["user"],conf["password"])
        return smtp
    except Exception:
        smtp.close()
        raise


def send(address,code,purpose):
    conf=configuration()
    subject="绑定找回邮箱" if purpose=="bind" else "重置登录密码"
    msg=EmailMessage()
    msg["From"]=conf["sender"]
    msg["To"]=email_address(address)
    msg["Subject"]="最强英语自习室 · "+subject
    msg.set_content(f"你的{subject}验证码是 {code}，10 分钟内有效，只能使用一次。\n\n如果不是你本人操作，请忽略这封邮件。请勿将验证码转发给他人。")
    with smtp_session(conf) as client:
        client.send_message(msg)


def deliver(address,code,purpose):
    try:send(address,code,purpose)
    except Exception as e:
        # Do not log addresses, SMTP responses or verification codes.
        logging.getLogger("uvicorn.error").error("Account email delivery unsuccessful (%s)",type(e).__name__)
