"""Support tickets: customer / seller / rider -> Admin.  python -m pytest tests -q"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from auth import make_token  # noqa: E402
from models import Customer, Rider, Seller, db  # noqa: E402
from test_flow import make_client  # noqa: E402


APP = None


def bearer(role, uid, sid=None):
    with APP.app_context():
        return {"Authorization": "Bearer " + make_token(role, uid, sid)}


def test_support_flow():
    c = make_client()
    global APP
    app = APP = c.application
    with app.app_context():
        cust = Customer(name="Asha", email="a@x.com", phone="9876543210", password_hash="x")
        seller = Seller(owner_name="Ravi", owner_email="r@x.com", owner_phone="9123456780",
                        restaurant_name="Spice Hub", password_hash="x")
        rider = Rider(name="Kiran", email="k@x.com", phone="9988776655", password_hash="x", vehicle="Bike", status="Approved")
        db.session.add_all([cust, seller, rider])
        db.session.commit()
        ids = {"customer": cust.id, "seller": seller.id, "rider": rider.id}
    admin_login = c.post("/api/auth/login", json={"role": "admin", "identifier": "admin@foodie.com", "password": "admin123"})
    admin = {"Authorization": "Bearer " + admin_login.json["token"]}

    tickets = {}
    for role in ("customer", "seller", "rider"):
        h = bearer(role, ids[role])
        assert c.post(f"/api/{role}/support", json={"subject": "hi", "message": "short"}, headers=h).status_code == 400
        r = c.post(f"/api/{role}/support", headers=h,
                   json={"subject": f"{role} needs help", "message": "Something is wrong with my account", "priority": "High"})
        assert r.status_code == 201, r.json
        tickets[role] = r.json["id"]
        assert c.get(f"/api/{role}/support", headers=h).json["tickets"][0]["status"] == "Open"

    # users only see their own tickets
    other = bearer("customer", ids["customer"])
    assert c.get(f"/api/customer/support/{tickets['seller']}", headers=other).status_code == 404
    assert c.get("/api/customer/support").status_code == 401
    assert c.get("/api/admin/support", headers=other).status_code == 403

    # admin sees all three, with names
    r = c.get("/api/admin/support", headers=admin)
    assert len(r.json["tickets"]) == 3 and r.json["unread"] == 3
    assert {t["requester"] for t in r.json["tickets"]} == {"Asha", "Spice Hub", "Kiran"}
    assert any(n["page"] == "support" for n in c.get("/api/admin/bootstrap", headers=admin).json["notifications"])

    # admin replies -> user gets reply + panel notification, ticket moves to In Progress
    tid = tickets["customer"]
    assert c.get(f"/api/admin/support/{tid}", headers=admin).json["messages"][0]["sender"] == "customer"
    r = c.post(f"/api/admin/support/{tid}/messages", json={"message": "We are on it"}, headers=admin)
    assert r.status_code == 201 and r.json["status"] == "In Progress"
    mine = c.get("/api/customer/support", headers=other).json
    assert mine["unread"] == 1
    assert c.get(f"/api/customer/support/{tid}", headers=other).json["messages"][-1]["sender"] == "admin"
    assert c.get("/api/customer/support", headers=other).json["unread"] == 0
    notes = c.get("/api/customer/notifications", headers=other).json["notifications"]
    assert any("Reply on support request" in n["title"] for n in notes)

    # user replies back, admin resolves, user closes
    assert c.post(f"/api/customer/support/{tid}/messages", json={"message": "Thanks"}, headers=other).status_code == 201
    r = c.patch(f"/api/admin/support/{tid}", json={"status": "Resolved", "priority": "Low"}, headers=admin)
    assert r.json["status"] == "Resolved" and r.json["priority"] == "Low"
    assert c.patch(f"/api/admin/support/{tid}", json={"status": "Nope"}, headers=admin).status_code == 400
    assert c.patch(f"/api/customer/support/{tid}/close", headers=other).json["status"] == "Closed"
    assert c.post(f"/api/customer/support/{tid}/messages", json={"message": "again"}, headers=other).status_code == 409
    assert c.get("/api/admin/support?status=Closed", headers=admin).json["tickets"][0]["id"] == tid
    assert c.get("/panel-support.js").status_code == 200 and c.get("/panel-support.css").status_code == 200
