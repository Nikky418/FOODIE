"""Forgot-password, email rules and guest browsing: python -m pytest tests -q"""
import os
import re
import sys
import tempfile
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app import create_app  # noqa: E402
from models import PasswordReset, Rider, Seller, db, now  # noqa: E402
from werkzeug.security import generate_password_hash  # noqa: E402


def make_client():
    tmp = tempfile.mkdtemp()
    app = create_app({"SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp}/t.db", "UPLOAD_DIR": tmp + "/up", "TESTING": True})
    return app.test_client()


def last_code(c):
    box = c.application.extensions["mail_outbox"]
    return re.search(r"\b(\d{6})\b", box[-1]["text"]).group(1)


def login(c, role, ident, pw):
    return c.post("/api/auth/login", json={"role": role, "identifier": ident, "password": pw})


def test_admin_email_cannot_be_used_to_sign_up():
    c = make_client()
    r = c.get("/api/auth/email-check?role=customer&email=Admin@Foodie.com")
    assert r.json["available"] is False and "administrator" in r.json["message"]
    for role in ("seller", "rider"):
        assert c.get(f"/api/auth/email-check?role={role}&email=admin@foodie.com").json["available"] is False

    r = c.post("/api/customers/register", json={"name": "Eve", "email": "admin@foodie.com", "password": "password1"})
    assert r.status_code == 409
    r = c.post("/api/riders/register", data={"name": "Eve", "email": "ADMIN@foodie.com", "phone": "9876543210",
                                             "password": "password1", "confirm_password": "password1", "vehicle": "Bike",
                                             "licence_number": "AP3120240012345", "vehicle_number": "AP07AB1234"})
    assert r.status_code == 409
    # Cycle is no longer an accepted rider vehicle
    r = c.post("/api/riders/register", data={"name": "Eve", "email": "eve.rider@example.com", "phone": "9876543211",
                                             "password": "password1", "confirm_password": "password1", "vehicle": "Cycle"})
    assert r.status_code == 422
    r = c.post("/api/sellers/register", data={"owner_name": "Eve", "owner_email": "admin@foodie.com",
                                              "owner_phone": "9876543210", "restaurant_name": "X",
                                              "password": "password1", "confirm_password": "password1"})
    assert r.status_code == 409

    assert c.get("/api/auth/email-check?role=customer&email=new@example.com").json["available"] is True
    assert c.post("/api/customers/register", json={"name": "Ann", "email": "new@example.com",
                                                   "password": "password1"}).status_code == 201
    assert c.get("/api/auth/email-check?role=customer&email=NEW@example.com").json["available"] is False


def test_forgot_and_reset_every_role():
    c = make_client()
    app = c.application
    c.post("/api/customers/register", json={"name": "Ann", "email": "ann@example.com", "password": "password1"})
    with app.app_context():
        db.session.add(Seller(owner_name="Sam", owner_email="sam@example.com", owner_phone="9000000001",
                              restaurant_name="Sam's", password_hash=generate_password_hash("password1")))
        db.session.add(Rider(name="Rae", email="rae@example.com", phone="9000000002", vehicle="Bike",
                             password_hash=generate_password_hash("password1"), status="Approved"))
        db.session.commit()

    for role, email, old in (("customer", "ann@example.com", "password1"), ("seller", "sam@example.com", "password1"),
                             ("rider", "rae@example.com", "password1"), ("admin", "admin@foodie.com", "admin123")):
        app.extensions["mail_outbox"] = []
        c.environ_base["REMOTE_ADDR"] = f"10.0.0.{len(role)}{ord(role[0]) % 100}"   # separate rate-limit bucket per role
        assert c.post("/api/auth/forgot", json={"role": role, "email": email.upper()}).status_code == 200
        box = app.extensions["mail_outbox"]
        assert len(box) == 1 and box[0]["to"] == email.upper().lower()
        code = last_code(c)

        wrong = "000000" if code != "000000" else "111111"
        assert c.post("/api/auth/reset", json={"role": role, "email": email, "code": wrong,
                                               "password": "brand-new-pw"}).status_code == 400
        assert c.post("/api/auth/reset", json={"role": role, "email": email, "code": code,
                                               "password": "short"}).status_code == 422
        ok = c.post("/api/auth/reset", json={"role": role, "email": email, "code": code, "password": "brand-new-pw"})
        assert ok.status_code == 200, ok.json
        assert login(c, role, email, old).status_code == 401
        assert login(c, role, email, "brand-new-pw").status_code == 200
        # a code works only once
        assert c.post("/api/auth/reset", json={"role": role, "email": email, "code": code,
                                               "password": "another-pw-123"}).status_code == 400


def test_unknown_email_gets_same_answer_and_no_mail():
    c = make_client()
    r = c.post("/api/auth/forgot", json={"role": "customer", "email": "nobody@example.com"})
    assert r.status_code == 200 and r.json["ok"]
    assert not c.application.extensions.get("mail_outbox")
    # a customer's email is not an admin's: roles are separate
    c.post("/api/customers/register", json={"name": "Ann", "email": "ann@example.com", "password": "password1"})
    c.post("/api/auth/forgot", json={"role": "admin", "email": "ann@example.com"})
    assert not c.application.extensions.get("mail_outbox")


def test_code_locks_after_five_wrong_tries_and_expires():
    c = make_client()
    app = c.application
    c.post("/api/auth/forgot", json={"role": "admin", "email": "admin@foodie.com"})
    code = last_code(c)
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        assert c.post("/api/auth/reset", json={"role": "admin", "email": "admin@foodie.com", "code": wrong,
                                               "password": "brand-new-pw"}).status_code == 400
    assert c.post("/api/auth/reset", json={"role": "admin", "email": "admin@foodie.com", "code": code,
                                           "password": "brand-new-pw"}).status_code == 400   # locked out

    c2 = make_client()
    c2.post("/api/auth/forgot", json={"role": "admin", "email": "admin@foodie.com"})
    code = last_code(c2)
    with c2.application.app_context():
        row = PasswordReset.query.first()
        row.expires_at = now() - timedelta(minutes=1)
        db.session.commit()
    assert c2.post("/api/auth/reset", json={"role": "admin", "email": "admin@foodie.com", "code": code,
                                            "password": "brand-new-pw"}).status_code == 400


def test_admin_reset_signs_out_old_session():
    c = make_client()
    token = login(c, "admin", "admin@foodie.com", "admin123").json["token"]
    assert c.get("/api/admin/bootstrap", headers={"Authorization": "Bearer " + token}).status_code == 200
    c.post("/api/auth/forgot", json={"role": "admin", "email": "admin@foodie.com"})
    c.post("/api/auth/reset", json={"role": "admin", "email": "admin@foodie.com", "code": last_code(c),
                                    "password": "brand-new-pw"})
    assert c.get("/api/admin/bootstrap", headers={"Authorization": "Bearer " + token}).status_code == 401


def test_guest_can_browse_but_not_order():
    c = make_client()
    assert c.get("/api/public/restaurants").status_code == 200
    assert c.get("/api/public/offers").status_code == 200
    assert c.get("/api/public/restaurants/999/menu").status_code == 404
    assert c.get("/api/customer/restaurants").status_code == 401           # the private one still needs login
    r = c.post("/api/customer/orders", json={"seller_id": 1, "items": [], "address": "somewhere"})
    assert r.status_code == 401


def test_pages_are_served():
    c = make_client()
    assert c.get("/").status_code == 200
    assert c.get("/customer/").status_code == 200
    assert c.get("/forgot-password").status_code == 200
    assert c.get("/foodie-theme.css").status_code == 200
    assert c.get("/admin", follow_redirects=False).status_code in (301, 302, 308)
    assert c.get("/nope.txt").status_code == 404
