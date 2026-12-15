
import json
from datetime import date, datetime, timezone
from pathlib import Path

import jwt
from flask import Blueprint, current_app, g, jsonify, request, send_from_directory
from sqlalchemy import func
from werkzeug.security import check_password_hash, generate_password_hash

from auth import err, require_role
from models import (
    Admin, Customer, Notification, Offer, Order, Review,
    Rider, Seller, db, iso, notify_panel
)

bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@bp.get("/bootstrap")
@require_role("admin")
def bootstrap():
    """Everything the admin panel needs in one call."""

    avg = dict(
        db.session.query(
            Review.seller_id,
            func.avg(Review.rating)
        ).group_by(Review.seller_id).all()
    )

    cnt = dict(
        db.session.query(
            Order.seller_id,
            func.count(Order.id)
        ).group_by(Order.seller_id).all()
    )

    customers = [
        {
            "id": c.id,
            "name": c.name,
            "email": c.email,
            "phone": c.phone,
            "city": c.city,
            "status": c.status,
            "created_at": iso(c.created_at)
        }
        for c in Customer.query.order_by(Customer.created_at.desc())
    ]

    sellers = [
        {
            "id": s.id,
            "restaurant": s.restaurant_name,
            "owner": s.owner_name,
            "phone": s.owner_phone,
            "city": s.restaurant_city or s.owner_city or "",
            "status": s.status,
            "active": s.active,
            "restaurant_open": s.restaurant_open,
            "reason": s.reject_reason,
            "cuisine": s.cuisine or "—",
            "emoji": s.emoji,
            "rating": round(float(avg[s.id]), 1) if s.id in avg else None,
            "orders": cnt.get(s.id, 0),
            "created_at": iso(s.created_at)
        }
        for s in Seller.query.order_by(Seller.created_at.desc())
    ]

    riders = [
        {
            "id": r.id,
            "name": r.name,
            "vehicle": r.vehicle,
            "phone": r.phone,
            "city": r.city or "",
            "status": r.status,
            "active": r.active,
            "reason": r.reject_reason,
            "created_at": iso(r.created_at)
        }
        for r in Rider.query.order_by(Rider.created_at.desc())
    ]

    orders = [
        {
            "id": o.id,
            "status": o.status,
            "total": o.total,
            "created_at": iso(o.created_at),
            "customer": o.customer.name,
            "seller": o.seller.restaurant_name,
            "rider": o.rider.name if o.rider else None,
            "rider_id": o.rider_id,
            "km": o.km,
            "mins": o.mins,
            "pay": o.pay,
            "items": [
                {
                    "name": i.name,
                    "emoji": i.emoji,
                    "qty": i.qty,
                    "price": i.price
                }
                for i in o.items
            ]
        }
        for o in Order.query.order_by(Order.created_at.desc()).limit(5000)
    ]

    reviews = [
        {
            "id": r.id,
            "customer": r.customer.name,
            "restaurant": r.seller.restaurant_name,
            "dish": r.order.items[0].name if r.order.items else "—",
            "rating": r.rating,
            "comment": r.comment,
            "created_at": iso(r.created_at)
        }
        for r in Review.query.order_by(Review.created_at.desc())
    ]

    offers = []

    for o in Offer.query.order_by(Offer.id.desc()).all():
        seller = db.session.get(Seller, o.seller_id) if o.seller_id else None
        items = o.menu_items if (o.scope or "restaurant") == "items" else []

        offers.append({
            "id": o.id,
            "code": o.code,
            "description": o.description,
            "max": o.max_discount,
            "discount_type": o.discount_type or "fixed",
            "discount_value": (
                o.discount_value
                if o.discount_value is not None
                else o.max_discount
            ),
            "scope": o.scope or "restaurant",
            "start_date": o.start_date,
            "expiry": o.expiry,
            "status": o.status,
            "seller_id": o.seller_id,
            "seller_name": seller.owner_name if seller else "Admin",
            "restaurant_name": (
                seller.restaurant_name if seller else "All restaurants"
            ),
            "items": [
                {
                    "id": item.id,
                    "name": item.name,
                    "price": item.price
                }
                for item in items
            ]
        })

    notes = [
        {
            "id": n.id,
            "type": n.type,
            "title": n.title,
            "text": n.text,
            "page": n.page,
            "params": json.loads(n.params_json or "{}"),
            "created_at": iso(n.created_at)
        }
        for n in Notification.query.order_by(
            Notification.created_at.desc()
        ).limit(100)
    ]

    me = g.user

    host = request.host.split(":")[0]
    port = request.host.split(":")[1] if ":" in request.host else ""

    if host in ("localhost", "127.0.0.1", "::1"):
        from netutil import lan_ip
        host = lan_ip()

    base = f"http://{host}{':' + port if port else ''}"

    links = {
        "seller": f"{base}/seller/seller-registration.html",
        "rider": f"{base}/rider/index.html",
        "customer": f"{base}/customer/register.html"
    }

    return jsonify({
        "links": links,
        "admin": {
            "name": me.name,
            "email": me.email
        },
        "customers": customers,
        "sellers": sellers,
        "riders": riders,
        "orders": orders,
        "reviews": reviews,
        "offers": offers,
        "notifications": notes
    })


def set_review_status(model, rid, label):
    obj = db.session.get(model, rid)

    if not obj:
        return err(f"{label} not found", 404)

    d = request.get_json(silent=True) or {}
    status = d.get("status")

    if status not in ("Approved", "Rejected", "Pending"):
        return err("Invalid status", 422)

    if status == "Rejected":
        reason = (d.get("reason") or "").strip()

        if len(reason) < 5:
            return err(
                "Please give a reason (at least 5 characters)",
                422
            )

        obj.reject_reason = reason[:300]
    else:
        obj.reject_reason = None

    if obj.status != status:
        notify_panel(label.lower(), obj.id, f"Application {status.lower()}",
                     obj.reject_reason or f"Your Foodie application is now {status.lower()}.")
    obj.status = status
    db.session.commit()

    return jsonify({
        "id": obj.id,
        "status": obj.status
    })


@bp.patch("/sellers/<int:rid>/status")
@require_role("admin")
def seller_status(rid):
    return set_review_status(Seller, rid, "Seller")


# Admin can independently activate or deactivate a seller.
@bp.patch("/sellers/<int:rid>/active")
@require_role("admin")
def seller_active(rid):
    s = db.session.get(Seller, rid)

    if not s:
        return err("Seller not found", 404)

    data = request.get_json(silent=True) or {}
    active = data.get("active")

    if not isinstance(active, bool):
        return err("Invalid activation value", 422)

    s.active = active
    db.session.commit()

    return jsonify({
        "id": s.id,
        "active": s.active,
        "restaurant_open": s.restaurant_open
    })


@bp.patch("/riders/<int:rid>/status")
@require_role("admin")
def rider_status(rid):
    return set_review_status(Rider, rid, "Rider")


@bp.patch("/customers/<int:cid>/status")
@require_role("admin")
def customer_status(cid):
    c = db.session.get(Customer, cid)
    status = (request.get_json(silent=True) or {}).get("status")

    if not c or status not in ("Active", "Inactive"):
        return err("Invalid request", 422)

    c.status = status
    db.session.commit()

    return jsonify({
        "id": c.id,
        "status": c.status
    })


@bp.post("/offers")
@require_role("admin")
def create_offer():
    d = request.get_json(silent=True) or {}

    code = (d.get("code") or "").strip().upper()
    desc = (d.get("description") or "").strip()

    try:
        mx = int(d.get("max"))
        date.fromisoformat(d.get("expiry") or "")
    except (TypeError, ValueError):
        return err("Check the discount amount and expiry date", 422)

    if not code or not desc or mx < 1:
        return err("Fill in all offer fields", 422)

    if Offer.query.filter_by(code=code).first():
        return err(f"{code} already exists", 409)

    db.session.add(Offer(
        code=code,
        description=desc[:200],
        max_discount=mx,
        expiry=d["expiry"],
        seller_id=None,
        discount_type="fixed",
        discount_value=mx,
        start_date=date.today().isoformat(),
        scope="restaurant"
    ))

    db.session.commit()

    return jsonify({"ok": True}), 201


@bp.post("/password")
@require_role("admin")
def change_password():
    d = request.get_json(silent=True) or {}

    if not check_password_hash(
        g.user.password_hash,
        d.get("current") or ""
    ):
        return err("Current password is incorrect", 422)

    new = d.get("new") or ""

    if len(new) < 8:
        return err("New password must be at least 8 characters", 422)

    g.user.password_hash = generate_password_hash(new)
    db.session.commit()

    return jsonify({"ok": True})


# ----------------------------------------------------------
# Secure seller and rider document review
# ----------------------------------------------------------

def token_admin():
    """Accept admin authentication only through the Authorization header."""

    header = request.headers.get("Authorization", "")

    if not header.startswith("Bearer "):
        return None

    token = header[7:].strip()

    if not token:
        return None

    try:
        payload = jwt.decode(
            token,
            current_app.config["SECRET_KEY"],
            algorithms=["HS256"]
        )
    except jwt.PyJWTError:
        return None

    if not isinstance(payload, dict) or payload.get("role") != "admin":
        return None

    try:
        admin_id = int(payload.get("sub"))
    except (TypeError, ValueError):
        return None

    return db.session.get(Admin, admin_id)


@bp.get("/review-data/<kind>/<int:rid>")
def review_data(kind, rid):
    """Return registration details and document paths to an authenticated admin."""

    if not token_admin():
        return err("Admin login required", 401)

    if kind == "seller":
        seller = db.session.get(Seller, rid)

        if not seller:
            return err("Seller registration not found", 404)

        rows = [
            ("Restaurant", seller.restaurant_name),
            ("Registration ID", seller.registration_id),
            ("Owner", seller.owner_name),
            ("Email", seller.owner_email),
            ("Mobile", seller.owner_phone),
            ("DOB", seller.owner_dob),
            (
                "ID",
                f"{seller.owner_id_type or ''} "
                f"{seller.owner_id_number or ''}".strip()
            ),
            (
                "Owner address",
                f"{seller.owner_address or ''}, "
                f"{seller.owner_city or ''}, "
                f"{seller.owner_state or ''} "
                f"{seller.owner_pin or ''}".strip(" ,")
            ),
            (
                "Business",
                f"{seller.business_type or ''} · "
                f"{seller.cuisine or ''}".strip(" ·")
            ),
            (
                "Hours",
                f"{seller.opening_time or ''} – "
                f"{seller.closing_time or ''}".strip(" –")
            ),
            (
                "Restaurant address",
                f"{seller.restaurant_address or ''}, "
                f"{seller.restaurant_city or ''} "
                f"{seller.restaurant_pin or ''}".strip(" ,")
            ),
            ("Avg price for two", seller.price_for_two),
            ("Seating", seller.capacity),
            ("About", seller.description),
            ("Status", seller.status)
        ]

        try:
            docs = seller.documents
        except (ValueError, TypeError):
            docs = {}

    elif kind == "rider":
        rider = db.session.get(Rider, rid)

        if not rider:
            return err("Rider registration not found", 404)

        rows = [
            ("Name", rider.name),
            ("Email", rider.email),
            ("Phone", rider.phone),
            ("City", rider.city),
            (
                "Vehicle",
                f"{rider.vehicle or ''} "
                f"{rider.vehicle_number or ''}".strip()
            ),
            ("Licence no.", rider.licence_number or "—"),
            ("Status", rider.status)
        ]

        docs = {
            "aadhaar": rider.aadhaar_path,
            "licence": rider.licence_path,
            "photo": rider.photo_path
        }

    else:
        return err("Invalid registration type", 404)

    details = [
        {
            "label": label,
            "value": (
                str(value)
                if value not in (None, "")
                else "—"
            )
        }
        for label, value in rows
    ]

    documents = [
        {
            "label": str(label),
            "path": str(rel)
        }
        for label, rel in docs.items()
        if isinstance(rel, str) and rel.strip()
    ] if isinstance(docs, dict) else []

    response = jsonify({
        "kind": kind,
        "details": details,
        "documents": documents
    })

    response.headers["Cache-Control"] = "no-store, private, max-age=0"
    response.headers["Pragma"] = "no-cache"

    return response


@bp.get("/files/<path:rel>")
def file(rel):
    """Serve private registration documents only to authenticated admins."""

    if not token_admin():
        return err("Admin login required", 401)

    root = Path(current_app.config["UPLOAD_DIR"]).resolve()
    target = (root / rel).resolve()

    if root not in target.parents or not target.is_file():
        return err("File not found", 404)

    response = send_from_directory(
        root,
        target.relative_to(root).as_posix(),
        as_attachment=False,
        conditional=False
    )

    response.headers["Cache-Control"] = "no-store, private, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Disposition"] = "inline"

    return response


@bp.patch("/offers/<int:oid>")
@require_role("admin")
def update_offer_status(oid):
    offer = db.session.get(Offer, oid)

    if not offer:
        return err("Offer not found", 404)

    data = request.get_json(silent=True) or {}
    status = str(data.get("status") or "").title()

    if status not in ("Active", "Inactive"):
        return err("Status must be Active or Inactive", 422)

    offer.status = status
    db.session.commit()

    return jsonify({
        "ok": True,
        "id": offer.id,
        "status": offer.status
    })


@bp.delete("/offers/<int:oid>")
@require_role("admin")
def delete_seller_offer(oid):
    offer = db.session.get(Offer, oid)

    if not offer:
        return err("Offer not found", 404)

    if offer.seller_id is None:
        return err(
            "Admin-created offers cannot be deleted here.",
            403
        )

    db.session.delete(offer)
    db.session.commit()

    return jsonify({"ok": True})
