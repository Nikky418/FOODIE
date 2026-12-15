"""Account helpers shared by every panel:

  GET  /api/auth/email-check   live "is this email free?" check used by the sign-up forms
  POST /api/auth/forgot        email a one-time reset code (customer / seller / rider / admin)
  POST /api/auth/reset         set a new password with that code
  GET  /api/geo/reverse        coordinates -> readable address (OpenStreetMap), used by "use my location"
"""
import hashlib
import hmac
import json
import logging
import secrets
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, jsonify, request
from sqlalchemy import or_
from werkzeug.security import generate_password_hash

from auth import EMAIL_RE, err
from mailer import MailError, reset_email, send_mail
from models import Admin, AdminSession, Customer, PasswordReset, Rider, Seller, db, now

bp = Blueprint("account", __name__, url_prefix="/api")
log = logging.getLogger("foodie.account")

ROLES = ("customer", "seller", "rider", "admin")
ROLE_LABEL = {"customer": "customer", "seller": "restaurant partner", "rider": "delivery partner", "admin": "admin"}
MAX_ATTEMPTS = 5
RESEND_COOLDOWN_SECONDS = 45

# ------------------------------------------------------------------ tiny rate limiter (per worker)
_hits = defaultdict(deque)


def too_many(bucket, limit, per_seconds):
    key = (bucket, request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip())
    q, t = _hits[key], time.monotonic()
    while q and t - q[0] > per_seconds:
        q.popleft()
    if len(q) >= limit:
        return True
    q.append(t)
    return False


# ------------------------------------------------------------------ email rules
def norm_email(value):
    return (value or "").strip().lower()


def is_admin_email(email):
    return Admin.query.filter(db.func.lower(Admin.email) == email).first() is not None


def email_problem(email, role):
    """None when `email` may be used to register as `role`, otherwise a human message.

    * an Admin's email can never be used for any other panel
    * the same role cannot register one email twice
    """
    if not EMAIL_RE.match(email):
        return "Enter a valid email address"
    if is_admin_email(email):
        return "This email belongs to a Foodie administrator and can't be used to sign up."
    if role == "customer" and Customer.query.filter(db.func.lower(Customer.email) == email).first():
        return "An account with this email already exists. Please log in."
    if role == "seller" and Seller.query.filter(db.func.lower(Seller.owner_email) == email).first():
        return "A seller with this email is already registered. Please log in."
    if role == "rider" and Rider.query.filter(db.func.lower(Rider.email) == email).first():
        return "A rider with this email is already registered. Please log in."
    return None


@bp.get("/auth/email-check")
def email_check():
    if too_many("email-check", 40, 60):
        return err("Too many checks. Please wait a moment.", 429)
    role = request.args.get("role", "")
    email = norm_email(request.args.get("email"))
    if role not in ("customer", "seller", "rider") or not email:
        return err("Missing details", 422)
    problem = email_problem(email, role)
    return jsonify({"available": problem is None, "message": problem or "Email is available"})


# ------------------------------------------------------------------ forgot / reset password
def find_user(role, email):
    if role == "admin":
        return Admin.query.filter(db.func.lower(Admin.email) == email).first()
    if role == "customer":
        return Customer.query.filter(db.func.lower(Customer.email) == email).first()
    if role == "seller":
        return Seller.query.filter(db.func.lower(Seller.owner_email) == email).first()
    return Rider.query.filter(db.func.lower(Rider.email) == email).first()


def code_hash(role, user_id, code):
    key = current_app.config["SECRET_KEY"].encode()
    return hmac.new(key, f"{role}:{user_id}:{code}".encode(), hashlib.sha256).hexdigest()


def aware(dt):
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


GENERIC_SENT = "If an account exists for that email, a 6-digit code has been sent. It may take a minute to arrive."


@bp.post("/auth/forgot")
def forgot():
    if too_many("forgot", 8, 600):
        return err("Too many requests. Please try again in a few minutes.", 429)
    d = request.get_json(silent=True) or {}
    role, email = d.get("role"), norm_email(d.get("email"))
    if role not in ROLES:
        return err("Choose which account you are resetting", 422)
    if not EMAIL_RE.match(email):
        return err("Enter the email address of your account", 422)

    user = find_user(role, email)
    if user is not None:
        latest = (PasswordReset.query.filter_by(role=role, user_id=user.id)
                  .order_by(PasswordReset.id.desc()).first())
        recent = latest and (now() - aware(latest.created_at)).total_seconds() < RESEND_COOLDOWN_SECONDS
        if not recent:
            minutes = current_app.config["RESET_CODE_MINUTES"]
            code = f"{secrets.randbelow(1_000_000):06d}"
            PasswordReset.query.filter_by(role=role, user_id=user.id, used_at=None).update(
                {"used_at": now()}, synchronize_session=False)      # older codes stop working
            db.session.add(PasswordReset(role=role, user_id=user.id, code_hash=code_hash(role, user.id, code),
                                         expires_at=now() + timedelta(minutes=minutes)))
            db.session.commit()
            try:
                send_mail(email, *reset_email(ROLE_LABEL[role], code, minutes))
            except MailError as e:
                log.error("Could not send reset email to %s: %s", email, e)
                return err("We couldn't send the email right now. Please try again shortly.", 503)
    # Same answer whether or not the account exists, so this can't be used to discover who has an account.
    return jsonify({"ok": True, "message": GENERIC_SENT})


@bp.post("/auth/reset")
def reset():
    if too_many("reset", 20, 600):
        return err("Too many attempts. Please try again in a few minutes.", 429)
    d = request.get_json(silent=True) or {}
    role, email = d.get("role"), norm_email(d.get("email"))
    code, password = str(d.get("code") or "").strip(), d.get("password") or ""
    if role not in ROLES or not EMAIL_RE.match(email):
        return err("Enter the email address of your account", 422)
    if not (code.isdigit() and len(code) == 6):
        return err("Enter the 6-digit code from your email", 422)
    if len(password) < 8:
        return err("Password must be at least 8 characters", 422)

    bad = "That code is incorrect or has expired. Request a new one."
    user = find_user(role, email)
    if user is None:
        return err(bad, 400)
    row = (PasswordReset.query.filter_by(role=role, user_id=user.id, used_at=None)
           .order_by(PasswordReset.id.desc()).first())
    if row is None or aware(row.expires_at) < now() or row.attempts >= MAX_ATTEMPTS:
        return err(bad, 400)
    if not hmac.compare_digest(row.code_hash, code_hash(role, user.id, code)):
        row.attempts += 1
        db.session.commit()
        left = MAX_ATTEMPTS - row.attempts
        return err(bad if left <= 0 else f"Incorrect code. {left} attempt(s) left.", 400)

    user.password_hash = generate_password_hash(password)
    row.used_at = now()
    if role == "admin":                                   # sign the admin out everywhere
        AdminSession.query.filter_by(admin_id=user.id).delete()
    db.session.commit()
    return jsonify({"ok": True, "message": "Password updated. You can log in now."})


# ------------------------------------------------------------------ reverse geocoding for "use my location"
_geo_cache = {}


@bp.get("/geo/reverse")
def reverse_geocode():
    if too_many("geo", 30, 60):
        return err("Too many location lookups. Please wait a moment.", 429)
    try:
        lat, lng = float(request.args["lat"]), float(request.args["lng"])
    except (KeyError, ValueError):
        return err("Invalid coordinates", 422)
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return err("Invalid coordinates", 422)

    key = (round(lat, 3), round(lng, 3))
    if key in _geo_cache:
        return jsonify(_geo_cache[key])
    url = "https://nominatim.openstreetmap.org/reverse?" + urllib.parse.urlencode(
        {"format": "jsonv2", "lat": lat, "lon": lng, "zoom": 18, "addressdetails": 1})
    req = urllib.request.Request(url, headers={"User-Agent": "FoodieApp/1.0 (food delivery)", "Accept-Language": "en"})
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode())
    except (OSError, ValueError):
        return err("Could not look up that location", 502)

    a = data.get("address") or {}
    area = a.get("suburb") or a.get("neighbourhood") or a.get("village") or a.get("hamlet") or a.get("residential") or ""
    city = a.get("city") or a.get("town") or a.get("municipality") or a.get("county") or a.get("state_district") or ""
    out = {"lat": lat, "lng": lng, "address": data.get("display_name", ""), "area": area, "city": city,
           "state": a.get("state", ""), "pin": a.get("postcode", ""),
           "road": a.get("road", ""), "house": a.get("house_number", "")}
    if len(_geo_cache) > 500:
        _geo_cache.clear()
    _geo_cache[key] = out
    return jsonify(out)
