
"""End-to-end check of the whole platform: python -m pytest tests -q
(or: python tests/test_flow.py)
"""
from datetime import date
from models import Customer, Invoice, Offer, Seller, db
import io
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app import create_app  # noqa: E402
from auth import make_token  # noqa: E402
from PIL import Image

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def png(name="x.png"):
    return (io.BytesIO(PNG), name, "image/png")


def make_client():
    tmp = tempfile.mkdtemp()
    app = create_app({
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp}/t.db",
        "UPLOAD_DIR": tmp + "/up",
        "TESTING": True
    })
    return app.test_client()


def auth(tok):
    return {"Authorization": "Bearer " + tok}


def test_full_flow(monkeypatch):
    c = make_client()

    # --- admin login
    r = c.post("/api/auth/login", json={
        "role": "admin",
        "identifier": "admin@foodie.com",
        "password": "admin123"
    })
    assert r.status_code == 200
    admin = auth(r.json["token"])

    assert c.post("/api/auth/login", json={
        "role": "admin",
        "identifier": "admin@foodie.com",
        "password": "bad"
    }).status_code == 401

    # A second successful Admin login replaces the first active session.
    r = c.post("/api/auth/login", json={
        "role": "admin",
        "identifier": "admin@foodie.com",
        "password": "admin123"
    })
    assert r.status_code == 200
    second_admin = auth(r.json["token"])
    assert c.get("/api/admin/bootstrap", headers=admin).status_code == 401
    assert c.get("/api/admin/bootstrap", headers=second_admin).status_code == 200
    admin = second_admin

    # --- registrations from the three panels
    r = c.post("/api/customers/register", json={
        "name": "Ravi Kumar",
        "email": "ravi@mail.com",
        "phone": "9848011122",
        "city": "Vizag",
        "password": "password1"
    })
    assert r.status_code == 201

    assert c.post("/api/customers/register", json={
        "name": "Ravi",
        "email": "RAVI@mail.com",
        "password": "password1"
    }).status_code == 409

    seller_form = {
        "owner_name": "Ramesh G",
        "owner_email": "ramesh@mail.com",
        "owner_phone": "9848055566",
        "password": "password1",
        "confirm_password": "password1",
        "restaurant_name": "Spice Garden",
        "cuisine": "Indian",
        "restaurant_city": "Vizag",
        "restaurant_address": "1 Beach Rd",
        "owner_state": "Other",
        "owner_state_other": "Andhra Pradesh",
        "price": "400",
        "fssai": png("f.png"),
        "pan": png("p.png")
    }

    r = c.post(
        "/api/sellers/register",
        data=seller_form,
        content_type="multipart/form-data"
    )
    assert r.status_code == 201, r.json
    assert r.json["registration_id"].startswith("FOODIE")

    rider_form = {
        "name": "Arjun V",
        "email": "arjun@mail.com",
        "phone": "9848099900",
        "city": "Vizag",
        "password": "password1",
        "confirm_password": "password1",
        "vehicle": "Bike",
        "licence_number": "AP3120240012345",
        "vehicle_number": "AP07AB1234",
        "aadhaar": png(),
        "licence": png(),
        "photo": png()
    }

    r = c.post(
        "/api/riders/register",
        data=rider_form,
        content_type="multipart/form-data"
    )
    assert r.status_code == 201, r.json

    bad = dict(
        rider_form,
        aadhaar=(io.BytesIO(b"MZ-not-an-image"), "a.png", "image/png"),
        licence=png(),
        photo=png(),
        email="z@mail.com",
        phone="9000011122"
    )

    assert c.post(
        "/api/riders/register",
        data=bad,
        content_type="multipart/form-data"
    ).status_code == 422

    # --- they appear in admin
    d = c.get("/api/admin/bootstrap", headers=admin).json

    assert [x["name"] for x in d["customers"]] == ["Ravi Kumar"]
    assert d["sellers"][0]["restaurant"] == "Spice Garden"
    assert d["sellers"][0]["status"] == "Pending"
    assert d["riders"][0]["name"] == "Arjun V"
    assert d["riders"][0]["status"] == "Pending"

    kinds = {n["type"] for n in d["notifications"]}
    assert {"customer", "seller", "rider"} <= kinds

    sid, rid = d["sellers"][0]["id"], d["riders"][0]["id"]

    # --- pending seller is blocked; pending rider cannot log in
    s_tok = auth(c.post("/api/auth/login", json={
        "role": "seller",
        "identifier": "ramesh@mail.com",
        "password": "password1"
    }).json["token"])

    assert c.get(
        "/api/seller/orders",
        headers=s_tok
    ).status_code == 403

    rl = {
        "role": "rider",
        "identifier": "9848099900",
        "password": "password1"
    }

    assert c.post("/api/auth/login", json=rl).status_code == 403

    assert c.post(
        "/api/auth/login",
        json=dict(rl, password="wrongpass")
    ).status_code == 401

    assert c.patch(
        f"/api/admin/riders/{rid}/status",
        json={"status": "Rejected"},
        headers=admin
    ).status_code == 422

    assert c.patch(
        f"/api/admin/riders/{rid}/status",
        json={
            "status": "Rejected",
            "reason": "Blurry documents"
        },
        headers=admin
    ).status_code == 200

    rj = c.post("/api/auth/login", json=rl)
    assert rj.status_code == 403
    assert "Blurry documents" in rj.json["error"]

    assert c.get(
        "/api/admin/bootstrap",
        headers=admin
    ).json["riders"][0]["status"] == "Rejected"

    # --- admin document review: current secure JSON API
    rp = c.get(
        f"/api/admin/review-data/rider/{rid}",
        headers=admin
    )

    assert rp.status_code == 200
    assert rp.json["kind"] == "rider"
    assert b"Arjun V" in rp.data
    assert b"aadhaar" in rp.data.lower()

    # Unauthenticated users cannot access review data
    assert c.get(
        f"/api/admin/review-data/rider/{rid}"
    ).status_code == 401

    # Retrieve the Aadhaar document path from JSON
    aadhaar_doc = next(
        doc for doc in rp.json["documents"]
        if doc["label"].lower() == "aadhaar"
    )

    file_url = f"/api/admin/files/{aadhaar_doc['path']}"

    # Document access requires admin bearer token
    assert c.get(file_url).status_code == 401
    assert c.get(file_url, headers=admin).status_code == 200

    # Uploaded documents must not be publicly accessible
    assert c.get(
        "/uploads/" + aadhaar_doc["path"]
    ).status_code == 404

    # --- admin: reject needs a reason, then approve
    assert c.patch(
        f"/api/admin/sellers/{sid}/status",
        json={"status": "Rejected"},
        headers=admin
    ).status_code == 422

    assert c.patch(
        f"/api/admin/sellers/{sid}/status",
        json={"status": "Approved"},
        headers=admin
    ).status_code == 200

    assert c.patch(
        f"/api/admin/riders/{rid}/status",
        json={"status": "Approved"},
        headers=admin
    ).status_code == 200

    r_tok = auth(
        c.post("/api/auth/login", json=rl).json["token"]
    )

    assert c.get(
        "/api/rider/available",
        headers=r_tok
    ).status_code == 200

    # --- seller creates a dish and photo in one request.
    def dish_photo(format, color):
        image = io.BytesIO()
        Image.new("RGB", (64, 48), color).save(image, format=format)
        return image.getvalue()

    assert c.post(
        "/api/seller/menu/with-photo", headers=s_tok, json={"name": "No photo", "price": 320}
    ).status_code == 415

    invalid = c.post(
        "/api/seller/menu/with-photo", headers=s_tok,
        data={"name": "Invalid dish", "price": "320", "image": png("truncated.png")},
    )
    assert invalid.status_code == 422
    assert c.get("/api/seller/menu", headers=s_tok).json == []

    original = dish_photo("PNG", "orange")
    m = c.post(
        "/api/seller/menu/with-photo", headers=s_tok,
        data={
            "name": "Chicken Biryani", "price": "320", "emoji": "🍛",
            "image": (io.BytesIO(original), "dish.png"),
        },
    )
    assert m.status_code == 201, m.json
    mid = m.json["id"]
    photo_url = m.json["image_url"]
    served = c.get(photo_url)
    assert served.mimetype == "image/png"
    assert served.data == original

    invalid_image = c.post(
        f"/api/seller/menu/{mid}/image", headers=s_tok,
        data={"image": (io.BytesIO(dish_photo("GIF", "red")), "dish.gif")},
    )
    assert invalid_image.status_code == 415
    assert c.get(photo_url).data == original

    replacement = dish_photo("WEBP", "green")
    image_response = c.post(
        f"/api/seller/menu/{mid}/image", headers=s_tok,
        data={"image": (io.BytesIO(replacement), "dish.webp", "application/octet-stream")},
    )
    assert image_response.status_code == 200, image_response.json
    assert image_response.json["image_url"] != photo_url
    assert c.get(photo_url).status_code == 404
    assert c.get(image_response.json["image_url"]).mimetype == "image/webp"
    assert c.get(image_response.json["image_url"]).data == replacement

    # --- customer orders
    cu = auth(
        c.post("/api/auth/login", json={
            "role": "customer",
            "identifier": "ravi@mail.com",
            "password": "password1"
        }).json["token"]
    )

    rests = c.get(
        "/api/customer/restaurants",
        headers=cu
    ).json

    assert rests[0]["name"] == "Spice Garden"

    customer_menu = c.get(
        f"/api/customer/restaurants/{sid}/menu",
        headers=cu
    )

    assert customer_menu.status_code == 200
    assert customer_menu.json["items"][0]["image_url"] == image_response.json["image_url"]

    r = c.post(
        "/api/customer/orders",
        headers=cu,
        json={
            "seller_id": sid,
            "address": "Flat 4, MVP Colony",
            "items": [{
                "menu_item_id": mid,
                "qty": 2,
                "price": 1
            }]
        }
    )

    assert r.status_code == 201
    assert r.json["total"] == 640

    oid = r.json["id"]

    assert r.json["has_invoice"] is True
    customer_invoice_url = f"/api/customer/orders/{oid}/invoice"
    checkout_invoice = c.get(customer_invoice_url, headers=cu)
    assert checkout_invoice.status_code == 200
    assert checkout_invoice.json["total"] == 640
    assert checkout_invoice.headers["Cache-Control"] == "no-store"
    assert c.get(customer_invoice_url).status_code == 401
    history = c.get("/api/customer/orders", headers=cu)
    assert next(order for order in history.json if order["id"] == oid)["has_invoice"] is True
    # the Reorder button needs to know which restaurant an old order came from
    assert next(order for order in history.json if order["id"] == oid)["seller_id"]

    with c.application.app_context():
        assert db.session.get(Invoice, oid) is not None
        other = Customer(name="Another Customer", email="another@example.com", password_hash="unused")
        db.session.add(other)
        db.session.commit()
        other_customer = auth(make_token("customer", other.id))
    assert c.get(customer_invoice_url, headers=other_customer).status_code == 404
    assert c.get("/invoice-preview.js").status_code == 200

    assert c.post(
        f"/api/customer/orders/{oid}/review",
        headers=cu,
        json={"rating": 5}
    ).status_code == 409

    # --- seller -> rider -> delivered

    invoice_url = f"/api/seller/orders/{oid}/invoice"
    assert c.post(invoice_url, headers=s_tok).status_code == 409

    # Preparing is not allowed before Accepted
    assert c.patch(
        f"/api/seller/orders/{oid}/status",
        headers=s_tok,
        json={"status": "Preparing"}
    ).status_code == 409

    # Seller accepts the order
    assert c.patch(
        f"/api/seller/orders/{oid}/status",
        headers=s_tok,
        json={"status": "Accepted"}
    ).status_code == 200

    # Seller moves order to Preparing
    assert c.patch(
        f"/api/seller/orders/{oid}/status",
        headers=s_tok,
        json={"status": "Preparing"}
    ).status_code == 200

    invoice = c.post(invoice_url, headers=s_tok)
    assert invoice.status_code == 200
    assert {key: value for key, value in invoice.json.items() if key != "seller_print"} == checkout_invoice.json
    assert invoice.json["seller_print"]["status"] == "Preparing"
    assert invoice.json["seller_print"]["customer_phone"] == "9848011122"
    assert invoice.json["seller_print"]["delivery_address"] == "Flat 4, MVP Colony"
    assert invoice.json["seller_print"]["ordered_at"]
    assert invoice.json["seller_print"]["delivery_fee"] == 0
    assert invoice.json["seller_print"]["platform_fee"] == 0
    assert invoice.json["order_code"] == f"#FO{oid}"
    assert invoice.json["total"] == 640
    assert invoice.json["items"][0]["price"] == 320
    assert invoice.json["items"][0]["qty"] == 2
    assert c.post(invoice_url, headers=cu).status_code == 403

    assert c.patch("/api/rider/preferences", headers=r_tok, json={"is_online": True}).status_code == 200

    # Seller marks order Ready for Pickup
    assert c.patch(
        f"/api/seller/orders/{oid}/status",
        headers=s_tok,
        json={"status": "Ready for Pickup"}
    ).status_code == 200

    reprint = c.post(invoice_url, headers=s_tok).json
    assert reprint["seller_print"]["status"] == "Ready for Pickup"
    assert {key: value for key, value in reprint.items() if key != "seller_print"} == checkout_invoice.json

    # Rider can now see the ready order
    available = c.get(
        "/api/rider/available",
        headers=r_tok
    )

    assert available.status_code == 200
    assert any(order["id"] == oid for order in available.json)

    # Rider picks up the order
    assert c.post(
        f"/api/rider/orders/{oid}/pickup",
        headers=r_tok
    ).status_code == 200

    # Another pickup attempt must fail
    assert c.post(
        f"/api/rider/orders/{oid}/pickup",
        headers=r_tok
    ).status_code == 409

    # Rider delivers the order
    r = c.post(
        f"/api/rider/orders/{oid}/deliver",
        headers=r_tok,
        json={"km": 3.5}
    )

    assert r.status_code == 200
    assert r.json["pay"] == 46

    # --- rating
    assert c.post(
        f"/api/customer/orders/{oid}/review",
        headers=cu,
        json={"rating": 9}
    ).status_code == 422

    assert c.post(
        f"/api/customer/orders/{oid}/review",
        headers=cu,
        json={
            "rating": 5,
            "comment": "Super tasty"
        }
    ).status_code == 201

    assert c.post(
        f"/api/customer/orders/{oid}/review",
        headers=cu,
        json={"rating": 4}
    ).status_code == 409

    seller_reviews = c.get("/api/seller/reviews", headers=s_tok).json
    assert seller_reviews["average"] == 5
    assert seller_reviews["reviews"][0]["comment"] == "Super tasty"
    assert c.get("/api/rider/reviews", headers=r_tok).json["count"] == 0

    rider_review_url = f"/api/customer/orders/{oid}/rider-review"
    assert c.post(rider_review_url, headers=other_customer, json={"rating": 3}).status_code == 404
    assert c.post(rider_review_url, headers=cu, json={"rating": 0}).status_code == 422
    response = c.post(rider_review_url, headers=cu, json={"rating": 3, "comment": "Delivery feedback"})
    assert response.status_code == 201
    assert response.json["review"]["rating"] == 5
    assert response.json["rider_review"]["rating"] == 3
    assert c.post(rider_review_url, headers=cu, json={"rating": 4}).status_code == 409

    rider_reviews = c.get("/api/rider/reviews", headers=r_tok).json
    assert rider_reviews["count"] == 1
    assert rider_reviews["average"] == 3
    assert rider_reviews["reviews"][0]["comment"] == "Delivery feedback"
    assert rider_reviews["reviews"][0]["order"] == f"#FO{oid}"
    assert c.get("/api/seller/reviews", headers=s_tok).json == seller_reviews
    assert c.get("/api/seller/reviews", headers=r_tok).status_code == 403
    assert c.get("/api/rider/reviews", headers=s_tok).status_code == 403

    # Notifications reach the intended account and read state persists.
    expected_titles = {
        "customer": {"Order placed", "Order accepted", "Order preparing",
                     "Order ready for pickup", "Order out for delivery", "Order delivered"},
        "seller": {"Application approved", "New order", "Order picked up",
                   "Order delivered", "New customer review"},
        "rider": {"Application approved", "Application rejected", "Pickup available", "Pickup confirmed",
                  "Delivery completed", "New delivery feedback"},
    }
    for role, token in (("customer", cu), ("seller", s_tok), ("rider", r_tok)):
        endpoint = f"/api/{role}/notifications"
        response = c.get(endpoint, headers=token)
        assert response.status_code == 200
        inbox = response.json
        assert {note["title"] for note in inbox["notifications"]} == expected_titles[role]
        assert inbox["unread"] == inbox["total"] == len(expected_titles[role])
        note_id = inbox["notifications"][0]["id"]
        if role == "customer":
            assert c.get(endpoint, headers=other_customer).json["total"] == 0
            assert c.patch(f"{endpoint}/{note_id}/read", headers=other_customer).status_code == 404
        assert c.patch(f"{endpoint}/{note_id}/read", headers=token).status_code == 204
        updated = c.get(endpoint, headers=token).json
        assert updated["unread"] == inbox["unread"] - 1
        assert updated["notifications"][0]["read"] is True
        assert c.patch(endpoint + "/read-all", headers=token).status_code == 204
        assert c.get(endpoint, headers=token).json["unread"] == 0

    assert c.get("/api/seller/notifications", headers=cu).status_code == 403
    assert c.get("/api/rider/notifications").status_code == 401
    assert c.get("/panel-notifications.js").status_code == 200

    # --- all of it is visible in admin
    d = c.get("/api/admin/bootstrap", headers=admin).json

    o = d["orders"][0]

    assert (
        o["status"],
        o["customer"],
        o["seller"],
        o["rider"],
        o["total"]
    ) == (
        "Delivered",
        "Ravi Kumar",
        "Spice Garden",
        "Arjun V",
        640
    )

    assert d["reviews"][0]["rating"] == 5
    assert d["reviews"][0]["dish"] == "Chicken Biryani"
    assert d["sellers"][0]["rating"] == 5.0
    assert d["sellers"][0]["orders"] == 1

    assert {"order", "review"} <= {
        n["type"] for n in d["notifications"]
    }

    # --- role separation + admin document review
    assert c.get(
        "/api/admin/bootstrap",
        headers=cu
    ).status_code == 403

    assert c.get(
        "/api/admin/bootstrap"
    ).status_code == 401

    page = c.get(
        f"/api/admin/review-data/seller/{sid}",
        headers=admin
    )

    assert page.status_code == 200
    assert page.json["kind"] == "seller"
    assert b"Spice Garden" in page.data

    assert c.get(
        f"/api/admin/review-data/seller/{sid}"
    ).status_code == 401

    # Path traversal must not expose files
    assert c.get(
        "/api/admin/files/../../etc/passwd",
        headers=admin
    ).status_code == 404

    # --- create global, own-seller and foreign-seller offers
    with c.application.app_context():
        other_seller = Seller(
            password_hash="test-hash",
            owner_name="Other Owner",
            owner_email="other@mail.com",
            owner_phone="9848077788",
            restaurant_name="Other Restaurant",
            status="Approved",
            active=True,
            restaurant_open=True
        )
        db.session.add(other_seller)
        db.session.flush()

        today = date.today().isoformat()

        global_offer = Offer(
            code="GLOBAL20",
            description="Admin global discount",
            max_discount=20,
            discount_type="fixed",
            discount_value=20,
            scope="restaurant",
            start_date=today,
            expiry=today,
            status="Active",
            seller_id=None
        )

        own_offer = Offer(
            code="OWN30",
            description="Seller discount",
            max_discount=30,
            discount_type="fixed",
            discount_value=30,
            scope="restaurant",
            start_date=today,
            expiry=today,
            status="Active",
            seller_id=sid
        )

        foreign_offer = Offer(
            code="OTHER40",
            description="Another seller discount",
            max_discount=40,
            discount_type="fixed",
            discount_value=40,
            scope="restaurant",
            start_date=today,
            expiry=today,
            status="Active",
            seller_id=other_seller.id
        )

        db.session.add_all([global_offer, own_offer, foreign_offer])
        db.session.commit()

        global_offer_id = global_offer.id
        own_offer_id = own_offer.id
        foreign_offer_id = foreign_offer.id

    # --- offer checkout tests

    global_order = c.post(
        "/api/customer/orders",
        headers=cu,
        json={
            "seller_id": sid,
            "address": "Flat 4, MVP Colony",
            "offer_id": global_offer_id,
            "items": [{"menu_item_id": mid, "qty": 2, "price": 1}]
        }
    )
    assert global_order.status_code == 201, global_order.json
    assert global_order.json["total"] == 600

    own_order = c.post(
        "/api/customer/orders",
        headers=cu,
        json={
            "seller_id": sid,
            "address": "Flat 4, MVP Colony",
            "offer_id": own_offer_id,
            "items": [{"menu_item_id": mid, "qty": 2, "price": 1}]
        }
    )
    assert own_order.status_code == 201, own_order.json
    assert own_order.json["total"] == 580
    discounted_invoice = c.get(
        f'/api/customer/orders/{own_order.json["id"]}/invoice', headers=cu
    )
    assert discounted_invoice.status_code == 200
    assert discounted_invoice.json["total"] == 580
    assert discounted_invoice.json["item_total"] == 640
    assert discounted_invoice.json["discount"] == 60
    assert discounted_invoice.json["items"][0]["price"] == 290

    foreign_order = c.post(
        "/api/customer/orders",
        headers=cu,
        json={
            "seller_id": sid,
            "address": "Flat 4, MVP Colony",
            "offer_id": foreign_offer_id,
            "items": [{"menu_item_id": mid, "qty": 2, "price": 1}]
        }
    )
    assert foreign_order.status_code == 422

    cancelled_id = own_order.json["id"]
    cancel_url = f"/api/customer/orders/{cancelled_id}/cancel"
    assert c.post(cancel_url, headers=cu).status_code == 200
    assert c.post(cancel_url, headers=cu).status_code == 409
    for role, token in (("customer", cu), ("seller", s_tok)):
        notifications = c.get(f"/api/{role}/notifications", headers=token).json["notifications"]
        assert sum(
            note["title"] == "Order cancelled" and f"#FO{cancelled_id}." in note["text"]
            for note in notifications
        ) == 1

    # --- panels are served
    for p in ("admin", "seller", "rider", "customer"):
        assert c.get(f"/{p}/").status_code == 200, p


if __name__ == "__main__":
    test_full_flow()
    print("ALL CHECKS PASSED")
