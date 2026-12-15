import json
from datetime import datetime, timezone

from flask import Blueprint, g, jsonify, request
from sqlalchemy.exc import IntegrityError

from auth import err, require_role, clean_phone
from models import Order, RiderReview, RiderPreference, db, iso, now, notify_panel

from bonus import bonus_for_delivery, bonus_summary
from review_feed import review_feed

bp = Blueprint("rider", __name__, url_prefix="/api/rider")


def approved_only():
    if g.user.status != "Approved":
        return err("Your application is " + g.user.status.lower() + ". You can take deliveries after admin approval.", 403)


def prefs_for(rider_id):
    pref = RiderPreference.query.filter_by(rider_id=rider_id).first()
    if not pref:
        pref = RiderPreference(rider_id=rider_id, is_online=False, areas_json="[]")
        db.session.add(pref)
        try:
            db.session.commit()
        except IntegrityError:
            # The dashboard loads /me and /preferences at the same time on a rider's first visit;
            # the other request created the row first, so just use that one.
            db.session.rollback()
            pref = RiderPreference.query.filter_by(rider_id=rider_id).first()
    return pref


def job_json(o):
    return {"id": o.id, "code": f"#FO{o.id}", "status": o.status, "restaurant": o.seller.restaurant_name,
            "pickup": o.seller.restaurant_address, "city": o.seller.restaurant_city,
            "customer": o.customer.name, "phone": o.customer.phone, "address": o.address, "total": o.total,
            "items": [f"{i.qty} × {i.name}" for i in o.items], "created_at": iso(o.created_at), "delivered_at": iso(o.delivered_at),
            "km": o.km, "mins": o.mins, "pay": o.pay}


@bp.get("/me")
@require_role("rider")
def me():
    r = g.user
    done = Order.query.filter_by(rider_id=r.id, status="Delivered").all()
    pref = prefs_for(r.id)
    delivery_pay = sum(o.pay or 0 for o in done)
    bonus = bonus_summary(len(done))
    return jsonify({"id": r.id, "name": r.name, "email": r.email, "phone": r.phone,
                    "vehicle": r.vehicle, "vehicle_number": r.vehicle_number, "licence_number": r.licence_number,
                    "city": r.city, "status": r.status, "reject_reason": r.reject_reason,
                    "deliveries": len(done), "delivery_earnings": delivery_pay,
                    "earnings": delivery_pay + bonus["bonus_earnings"], **bonus,
                    "is_online": pref.is_online, "areas": json.loads(pref.areas_json or "[]")})


@bp.patch("/profile")
@require_role("rider")
def update_profile():
    r = g.user
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    phone = clean_phone(data.get("phone") or "")
    if name:
        if len(name) > 100:
            return err("Name must be 100 characters or fewer", 422)
        r.name = name
    if "phone" in data:
        if len(phone) != 10 or not phone.isdigit() or phone[0] not in "6789":
            return err("Enter a valid 10-digit Indian mobile number", 422)
        from models import Rider
        if Rider.query.filter(Rider.phone == phone, Rider.id != r.id).first():
            return err("That phone number is already used by another rider", 409)
        r.phone = phone
    for key, attr, limit in (("vehicle", "vehicle", 20), ("vehicle_number", "vehicle_number", 20), ("city", "city", 100)):
        if key in data:
            value = (data.get(key) or "").strip()
            if len(value) > limit:
                return err(f"{key.replace('_', ' ').title()} is too long", 422)
            setattr(r, attr, value)
    db.session.commit()
    return jsonify({"ok": True, "name": r.name, "phone": r.phone, "vehicle": r.vehicle,
                    "vehicle_number": r.vehicle_number, "city": r.city})


@bp.get("/preferences")
@require_role("rider")
def get_preferences():
    pref = prefs_for(g.user.id)
    return jsonify({"is_online": pref.is_online, "areas": json.loads(pref.areas_json or "[]")})


@bp.patch("/preferences")
@require_role("rider")
def update_preferences():
    pref = prefs_for(g.user.id)
    data = request.get_json(silent=True) or {}
    if "is_online" in data:
        if data["is_online"] and g.user.status != "Approved":
            return err("Your account must be approved before going online", 403)
        pref.is_online = bool(data["is_online"])
    if "areas" in data:
        areas = data["areas"]
        if not isinstance(areas, list) or len(areas) > 30 or any(not isinstance(x, str) or not x.strip() for x in areas):
            return err("Please provide a valid list of up to 30 delivery areas", 422)
        pref.areas_json = json.dumps(list(dict.fromkeys(x.strip()[:100] for x in areas)))
    db.session.commit()
    return jsonify({"is_online": pref.is_online, "areas": json.loads(pref.areas_json or "[]")})


@bp.get("/reviews")
@require_role("rider")
def reviews():
    return review_feed(RiderReview.query.filter_by(rider_id=g.user.id), RiderReview)


@bp.get("/available")
@require_role("rider")
def available():
    blocked = approved_only()
    if blocked:
        return blocked
    q = (Order.query.filter(Order.rider_id.is_(None), Order.status == "Ready for Pickup")
         .order_by(Order.created_at))
    return jsonify([job_json(o) for o in q])


@bp.get("/orders")
@require_role("rider")
def mine():
    q = Order.query.filter_by(rider_id=g.user.id).order_by(Order.created_at.desc()).limit(100)
    return jsonify([job_json(o) for o in q])


@bp.post("/orders/<int:oid>/pickup")
@require_role("rider")
def pickup(oid):
    blocked = approved_only()
    if blocked:
        return blocked
    changed = (Order.query.filter(Order.id == oid, Order.rider_id.is_(None),
                                  Order.status == "Ready for Pickup")
               .update({"rider_id": g.user.id, "status": "Out for Delivery"}, synchronize_session=False))
    if not changed:
        return err("This order was already taken or is not ready", 409)

    order = db.session.get(Order, oid)
    notify_panel("customer", order.customer_id, "Order out for delivery", f"Your rider picked up order #FO{oid}.")
    notify_panel("seller", order.seller_id, "Order picked up", f"The rider picked up order #FO{oid}.")
    notify_panel("rider", g.user.id, "Pickup confirmed", f"Order #FO{oid} is assigned to you.")
    db.session.commit()
    return jsonify(job_json(order))


@bp.post("/orders/<int:oid>/deliver")
@require_role("rider")
def deliver(oid):
    o = db.session.get(Order, oid)
    if not o or o.rider_id != g.user.id:
        return err("Order not found", 404)
    if o.status != "Out for Delivery":
        return err("This order is not out for delivery", 409)
    d = request.get_json(silent=True) or {}
    try:
        km = round(float(d.get("km")), 1)
        if not 0.1 <= km <= 100:
            raise ValueError
    except (TypeError, ValueError):
        km = round(1.5 + (o.id * 37 % 75) / 10, 1)
    created = o.created_at if o.created_at.tzinfo else o.created_at.replace(tzinfo=timezone.utc)
    delivered_at = now()
    pay = 25 + round(km * 6)
    changed = Order.query.filter_by(id=oid, rider_id=g.user.id, status="Out for Delivery").update({
        "status": "Delivered",
        "delivered_at": delivered_at,
        "km": km,
        "mins": max(1, round((delivered_at - created).total_seconds() / 60)),
        "pay": pay,
    }, synchronize_session=False)
    if not changed:
        return err("This order is not out for delivery", 409)

    notify_panel("customer", o.customer_id, "Order delivered", f"Order #FO{oid} has been delivered.")
    notify_panel("seller", o.seller_id, "Order delivered", f"The rider delivered order #FO{oid}.")
    notify_panel("rider", g.user.id, "Delivery completed", f"You delivered order #FO{oid}. Delivery earnings: ₹{pay}.")

    # Every 5th delivery earns a bonus (₹50, then ₹30, then ₹30, then the cycle restarts) - see bonus.py
    completed = Order.query.filter_by(rider_id=g.user.id, status="Delivered").count()
    bonus = bonus_for_delivery(completed)
    if bonus:
        notify_panel("rider", g.user.id, "Bonus unlocked 🎉",
                     f"You completed {completed} deliveries and earned a ₹{bonus} bonus.")
    db.session.commit()
    return jsonify(job_json(o))
