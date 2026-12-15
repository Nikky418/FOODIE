"""Outgoing email for Foodie (password-reset codes).

Pick ONE provider with environment variables (first match wins):

  BREVO_API_KEY    + MAIL_FROM   -> Brevo HTTPS API   (works on hosts that block SMTP, e.g. Render free)
  RESEND_API_KEY   + MAIL_FROM   -> Resend HTTPS API
  MAIL_SERVER (+ MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD, MAIL_USE_SSL / MAIL_USE_TLS) -> plain SMTP

With none of these set the mail is NOT sent: the message is printed to the server
log instead, so you can develop locally without an email account.
"""
import json
import logging
import smtplib
import ssl
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr, parseaddr

from flask import current_app

log = logging.getLogger("foodie.mail")


class MailError(Exception):
    pass


def provider(cfg):
    if cfg.get("BREVO_API_KEY"):
        return "brevo"
    if cfg.get("RESEND_API_KEY"):
        return "resend"
    if cfg.get("MAIL_SERVER"):
        return "smtp"
    return "console"


def mail_configured(cfg=None):
    return provider(cfg or current_app.config) != "console"


def _post_json(url, headers, payload):
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode(), method="POST",
        headers={"Content-Type": "application/json", "Accept": "application/json", **headers})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status
    except urllib.error.HTTPError as e:                       # surface the provider's reason in the log
        raise MailError(f"{e.code} {e.read().decode('utf-8', 'replace')[:300]}") from e
    except OSError as e:
        raise MailError(str(e)) from e


def send_mail(to, subject, text, html=None):
    """Send one email. Raises MailError on failure. In TESTING it is captured in app.extensions['mail_outbox']."""
    cfg = current_app.config
    name, address = parseaddr(cfg.get("MAIL_FROM") or "")
    sender_name = name or cfg.get("MAIL_FROM_NAME", "Foodie")
    mode = provider(cfg)

    if cfg.get("TESTING"):
        current_app.extensions.setdefault("mail_outbox", []).append(
            {"to": to, "subject": subject, "text": text, "html": html})
        return

    if mode == "console":
        log.warning("MAIL NOT CONFIGURED - would send to %s\nSubject: %s\n%s", to, subject, text)
        print(f"\n[foodie mail - not configured] To: {to}\nSubject: {subject}\n{text}\n", flush=True)
        return

    if not address:
        raise MailError("MAIL_FROM is not set (use the address you verified with your mail provider)")

    if mode == "brevo":
        _post_json("https://api.brevo.com/v3/smtp/email", {"api-key": cfg["BREVO_API_KEY"]}, {
            "sender": {"name": sender_name, "email": address},
            "to": [{"email": to}], "subject": subject,
            "textContent": text, **({"htmlContent": html} if html else {})})
        return

    if mode == "resend":
        _post_json("https://api.resend.com/emails", {"Authorization": "Bearer " + cfg["RESEND_API_KEY"]}, {
            "from": formataddr((sender_name, address)), "to": [to], "subject": subject,
            "text": text, **({"html": html} if html else {})})
        return

    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = formataddr((sender_name, address)), to, subject
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    host, port = cfg["MAIL_SERVER"], int(cfg.get("MAIL_PORT") or 587)
    try:
        if cfg.get("MAIL_USE_SSL"):
            smtp = smtplib.SMTP_SSL(host, port, timeout=15, context=ssl.create_default_context())
        else:
            smtp = smtplib.SMTP(host, port, timeout=15)
        with smtp:
            if not cfg.get("MAIL_USE_SSL") and cfg.get("MAIL_USE_TLS", True):
                smtp.starttls(context=ssl.create_default_context())
            if cfg.get("MAIL_USERNAME"):
                smtp.login(cfg["MAIL_USERNAME"], cfg.get("MAIL_PASSWORD", ""))
            smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as e:
        raise MailError(str(e)) from e


def reset_email(role_label, code, minutes):
    """(subject, text, html) for the password-reset code email."""
    subject = f"{code} is your Foodie password reset code"
    text = (f"Hi,\n\nUse this code to reset your Foodie {role_label} password:\n\n    {code}\n\n"
            f"It expires in {minutes} minutes and can be used once. "
            "If you did not ask for this, you can ignore this email - your password has not changed.\n\n- Team Foodie")
    html = f"""<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;background:#141717;color:#f3f1ee;border-radius:14px;padding:28px">
<div style="font-size:22px;font-weight:800">foodie<span style="color:#e23744">.</span></div>
<p style="color:#b9b4ae;margin:18px 0 6px">Use this code to reset your {role_label} password:</p>
<div style="font-size:34px;letter-spacing:8px;font-weight:800;background:#1f2323;border:1px solid #2e3333;border-radius:12px;padding:16px;text-align:center;color:#fff">{code}</div>
<p style="color:#b9b4ae;font-size:13px;margin-top:18px">This code expires in {minutes} minutes and works once. If you didn't request it, ignore this email &mdash; your password has not changed.</p></div>"""
    return subject, text, html
