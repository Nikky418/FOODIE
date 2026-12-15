
from datetime import date
from flask import Blueprint, g, jsonify, request

from sqlalchemy.exc import IntegrityError

from auth import EMAIL_RE, PHONE_RE, clean_phone, err, require_role
from dish_images import DishImageError, read_dish_image, store_dish_image
from models import Invoice, MenuItem, Offer, Order, Review, Rider, RiderPreference, db, iso, notify_panel

from review_feed import review_feed

bp = Blueprint("seller", __name__, url_prefix="/api/seller")

# what the restaurant is allowed to do next
NEXT = {
    "Pending": ["Accepted", "Cancelled"],
    "Accepted": ["Preparing", "Cancelled"],
    "Preparing": ["Ready for Pickup"],
    "Ready for Pickup": []
}


INVOICE_STATUSES = {"Preparing", "Ready for Pickup", "Out for Delivery", "Delivered"}


def approved_only():
    if g.user.status != "Approved":
        return err(
            "Your registration is " + g.user.status.lower()
            + ". You can use this after admin approval.",
            403
        )


def order_json(o):
    from routes.customer import order_json as base
    d = base(o)
    d["customer"] = o.customer.name
    d["phone"] = o.customer.phone
    d["next"] = NEXT.get(o.status, [])
    d["can_print_invoice"] = o.status in INVOICE_STATUSES
    return d


@bp.get("/me")
@require_role("seller")
def me():
    s = g.user
    return jsonify({
        "id": s.id,
        "restaurant": s.restaurant_name,
        "owner": s.owner_name,
        "status": s.status,
        "reject_reason": s.reject_reason,
        "registration_id": s.registration_id,
        "active": s.active,
        "restaurant_open": s.restaurant_open,

        # Restaurant profile details
        "restaurant_name": s.restaurant_name,
        "business_type": s.business_type or "",
        "cuisine": s.cuisine or "",
        "restaurant_phone": s.restaurant_phone or "",
        "restaurant_email": s.restaurant_email or "",
        "established": s.established or "",
        "opening_time": s.opening_time or "",
        "closing_time": s.closing_time or "",
        "price_for_two": s.price_for_two,
        "capacity": s.capacity,
        "restaurant_address": s.restaurant_address or "",
        "restaurant_city": s.restaurant_city or "",
        "restaurant_pin": s.restaurant_pin or "",
        "description": s.description or ""
    })


@bp.patch("/profile")
@require_role("seller")
def update_profile():
    s = g.user
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return err("Please submit valid restaurant details", 422)

    allowed = {
        "restaurant_name": 150,
        "business_type": 60,
        "cuisine": 60,
        "restaurant_phone": 15,
        "restaurant_email": 255,
        "established": 10,
        "opening_time": 10,
        "closing_time": 10,
        "restaurant_address": None,
        "restaurant_city": 100,
        "restaurant_pin": 10,
        "description": None
    }

    # These are deliberately excluded: sellers cannot change account,
    # ownership, approval, or platform-controlled fields here.
    unsupported = set(data) - set(allowed) - {"price_for_two", "capacity"}
    if unsupported:
        return err(
            "Unsupported profile field: " + ", ".join(sorted(unsupported)),
            422
        )

    updates = {}

    for field, max_length in allowed.items():
        if field not in data:
            continue

        value = data[field]
        if not isinstance(value, str):
            return err(f"Invalid value for {field}", 422)

        value = value.strip()

        if max_length is not None and len(value) > max_length:
            return err(f"{field} is too long", 422)

        updates[field] = value

    if "restaurant_name" in updates and not updates["restaurant_name"]:
        return err("Restaurant name is required", 422)

    if "restaurant_email" in updates:
        email = updates["restaurant_email"].lower()
        if email and not EMAIL_RE.match(email):
            return err("Enter a valid restaurant email address", 422)
        updates["restaurant_email"] = email

    if "restaurant_phone" in updates:
        phone = clean_phone(updates["restaurant_phone"])
        if phone and not PHONE_RE.match(phone):
            return err("Enter a valid 10-digit restaurant mobile number", 422)
        updates["restaurant_phone"] = phone

    for field in ("opening_time", "closing_time"):
        if field in updates:
            value = updates[field]
            if value and (
                len(value) != 5
                or value[2] != ":"
                or not value[:2].isdigit()
                or not value[3:].isdigit()
                or not (0 <= int(value[:2]) <= 23)
                or not (0 <= int(value[3:]) <= 59)
            ):
                return err(f"Invalid {field.replace('_', ' ')}", 422)

    for field in ("price_for_two", "capacity"):
        if field not in data:
            continue

        value = data[field]

        if value == "" or value is None:
            updates[field] = None
        elif isinstance(value, bool):
            return err(f"Invalid value for {field}", 422)
        else:
            try:
                number = int(value)
            except (TypeError, ValueError):
                return err(f"{field} must be a whole number", 422)

            if number < 0:
                return err(f"{field} cannot be negative", 422)

            updates[field] = number

    for field, value in updates.items():
        setattr(s, field, value)

    db.session.commit()

    return jsonify({
        "ok": True,
        "message": "Restaurant profile updated successfully"
    })

# ------------------------------------------------------------
# Restaurant availability
# Seller controls Open/Closed.
# Admin controls active and status separately.
# ------------------------------------------------------------

@bp.patch("/availability")
@require_role("seller")
def set_availability():
    blocked = approved_only()
    if blocked:
        return blocked

    data = request.get_json(silent=True) or {}
    is_open = data.get("restaurant_open")

    if not isinstance(is_open, bool):
        return err("Invalid restaurant availability value", 422)

    if is_open and not g.user.active:
        return err(
            "Your restaurant has been deactivated by admin.",
            403
        )

    g.user.restaurant_open = is_open
    db.session.commit()

    return jsonify({
        "ok": True,
        "restaurant_open": g.user.restaurant_open
    })


# ------------------------------------------------------------
# Orders
# ------------------------------------------------------------

@bp.get("/reviews")
@require_role("seller")
def reviews():
    return review_feed(Review.query.filter_by(seller_id=g.user.id), Review)


@bp.get("/orders")
@require_role("seller")
def orders():
    blocked = approved_only()
    if blocked:
        return blocked

    q = (
        Order.query
        .filter_by(seller_id=g.user.id)
        .order_by(Order.created_at.desc())
        .limit(200)
    )

    return jsonify([order_json(o) for o in q])


@bp.post("/orders/<int:oid>/invoice")
@require_role("seller")
def issue_invoice(oid):
    blocked = approved_only()
    if blocked:
        return blocked

    order = Order.query.filter_by(id=oid, seller_id=g.user.id).first()
    if order is None:
        return err("Order not found", 404)
    if order.status not in INVOICE_STATUSES:
        return err("The invoice is available after you start preparing the order", 409)

    invoice = db.session.get(Invoice, oid)
    if invoice is None:
        invoice = Invoice.from_order(order)
        db.session.add(invoice)
        try:
            db.session.commit()
        except IntegrityError:
            # Another request may have issued this order's invoice first.
            db.session.rollback()
            invoice = db.session.get(Invoice, oid)
            if invoice is None:
                raise

    from routes.customer import rating_of

    details = invoice.as_dict()
    rating, rating_count = rating_of(order.seller_id)
    details["seller_print"] = {
        "status": order.status,
        "ordered_at": details.get("ordered_at") or iso(order.created_at),
        "customer_phone": details.get("customer_phone", order.customer.phone),
        "customer_city": details.get("customer_city", order.customer.city),
        "delivery_address": details.get("delivery_address", order.address),
        "rating": rating,
        "rating_count": rating_count,
        "delivery_fee": 0,
        "platform_fee": 0,
    }
    response = jsonify(details)
    response.headers["Cache-Control"] = "no-store"
    return response


@bp.patch("/orders/<int:oid>/status")
@require_role("seller")
def set_status(oid):
    blocked = approved_only()
    if blocked:
        return blocked

    o = db.session.get(Order, oid)

    if not o or o.seller_id != g.user.id:
        return err("Order not found", 404)

    new = (request.get_json(silent=True) or {}).get("status")

    if new not in NEXT.get(o.status, []):
        return err(
            f"Cannot move an order from {o.status} to {new}",
            409
        )

    changed = Order.query.filter_by(id=oid, seller_id=g.user.id, status=o.status).update(
        {"status": new}, synchronize_session=False
    )
    if not changed:
        return err("The order status changed. Refresh and try again.", 409)

    notify_panel("customer", o.customer_id, f"Order {new.lower()}", f"Order #FO{oid} is now {new.lower()}.")
    if new == "Ready for Pickup":
        online_riders = (
            db.session.query(Rider.id)
            .join(RiderPreference, RiderPreference.rider_id == Rider.id)
            .filter(Rider.status == "Approved", RiderPreference.is_online.is_(True))
        )
        for (rider_id,) in online_riders:
            notify_panel("rider", rider_id, "Pickup available", f"Order #FO{oid} is ready. Check Available pickups.")

    db.session.commit()

    return jsonify(order_json(o))


# ------------------------------------------------------------
# Menu
# ------------------------------------------------------------

def item_json(m):
    return {
        "id": m.id,
        "name": m.name,
        "emoji": m.emoji,
        "price": m.price,
        "available": m.available,
        "image_url": m.image_url,
        "image_public_id": m.image_public_id
    }


def read_item(d, partial=False):
    out = {}

    if "name" in d or not partial:
        name = (d.get("name") or "").strip()

        if not name:
            return None, "Enter a dish name"

        out["name"] = name[:120]

    if "price" in d or not partial:
        try:
            price = int(d.get("price"))
        except (TypeError, ValueError):
            price = 0

        if not 1 <= price <= 100000:
            return None, "Enter a valid price"

        out["price"] = price

    if "emoji" in d:
        out["emoji"] = (d.get("emoji") or "🍽️")[:8]

    if "available" in d:
        out["available"] = bool(d["available"])

    return out, None


@bp.get("/menu")
@require_role("seller")
def menu():
    return jsonify([item_json(m) for m in g.user.menu])


@bp.post("/menu")
@bp.post("/menu/with-photo", defaults={"require_photo": True})
@require_role("seller")
def add_item(require_photo=False):
    blocked = approved_only()
    if blocked:
        return blocked

    multipart = request.mimetype == "multipart/form-data"
    if require_photo and not multipart:
        return err("Send the dish details and photo together as form data", 415)
    fields = request.form if multipart else (request.get_json(silent=True) or {})
    data, e = read_item(fields)

    if e:
        return err(e, 422)

    photo = None
    if multipart:
        try:
            photo = read_dish_image(request.files.get("image"))
        except DishImageError as error:
            return err(str(error), error.status)

    m = MenuItem(seller_id=g.user.id, **data)
    db.session.add(m)
    if photo is not None:
        db.session.flush()
        store_dish_image(m, photo)
    db.session.commit()

    return jsonify(item_json(m)), 201


@bp.patch("/menu/<int:mid>")
@require_role("seller")
def edit_item(mid):
    m = db.session.get(MenuItem, mid)

    if not m or m.seller_id != g.user.id:
        return err("Dish not found", 404)

    data, e = read_item(
        request.get_json(silent=True) or {},
        partial=True
    )

    if e:
        return err(e, 422)

    for k, v in data.items():
        setattr(m, k, v)

    db.session.commit()

    return jsonify(item_json(m))


@bp.post("/menu/<int:mid>/image")
@require_role("seller")
def upload_menu_image(mid):
    blocked = approved_only()
    if blocked:
        return blocked

    m = db.session.get(MenuItem, mid)
    if not m or m.seller_id != g.user.id:
        return err("Dish not found", 404)

    try:
        photo = read_dish_image(request.files.get("image"))
    except DishImageError as error:
        return err(str(error), error.status)

    store_dish_image(m, photo)
    db.session.commit()

    return jsonify(item_json(m))

@bp.delete("/menu/<int:mid>")
@require_role("seller")
def delete_item(mid):
    m = db.session.get(MenuItem, mid)

    if not m or m.seller_id != g.user.id:
        return err("Dish not found", 404)

    db.session.delete(m)
    db.session.commit()

    return jsonify({"ok": True})


# ---------------- Seller offers ----------------

def seller_offer_json(o):
    items = o.menu_items if o.scope == "items" else MenuItem.query.filter_by(seller_id=o.seller_id).all()
    return {
        "id": o.id,
        "code": o.code,
        "description": o.description,
        "discount_type": o.discount_type or "fixed",
        "discount_value": o.discount_value if o.discount_value is not None else o.max_discount,
        "scope": o.scope or "restaurant",
        "start_date": o.start_date or date.today().isoformat(),
        "expiry": o.expiry,
        "status": o.status or "Active",
        "items": [
            {
                "id": item.id,
                "name": item.name,
                "price": item.price,
                "offer_price": max(0, item.price - (
                    round(item.price * (o.discount_value or o.max_discount) / 100)
                    if (o.discount_type or "fixed") == "percentage"
                    else (o.discount_value if o.discount_value is not None else o.max_discount)
                ))
            }
            for item in items
        ]
    }


def validate_seller_offer(data, current=None):
    code = str(data.get("code", current.code if current else "") or "").strip().upper()
    description = str(data.get("description", current.description if current else "") or "").strip()
    discount_type = str(data.get("discount_type", current.discount_type if current else "fixed") or "").lower()
    scope = str(data.get("scope", current.scope if current else "restaurant") or "").lower()
    status = str(data.get("status", current.status if current else "Active") or "").title()

    try:
        value = int(data.get("discount_value", current.discount_value if current and current.discount_value is not None else current.max_discount if current else 0))
        start = date.fromisoformat(str(data.get("start_date", current.start_date if current and current.start_date else date.today().isoformat())))
        expiry = date.fromisoformat(str(data.get("expiry", current.expiry if current else "")))
    except (TypeError, ValueError):
        return None, "Enter a valid discount value and start/end dates."

    if not code or len(code) > 20 or not description or len(description) > 200:
        return None, "Enter an offer code (up to 20 characters) and description (up to 200 characters)."
    if not all(ch.isalnum() or ch in "-_" for ch in code):
        return None, "Offer codes may contain only letters, numbers, hyphens and underscores."
    if discount_type not in ("fixed", "percentage") or value < 1:
        return None, "Choose a valid discount type and a positive discount value."
    if discount_type == "percentage" and value > 100:
        return None, "Percentage discount cannot exceed 100%."
    if scope not in ("restaurant", "items"):
        return None, "Choose restaurant-wide or selected-dish scope."
    if status not in ("Active", "Inactive"):
        return None, "Offer status must be Active or Inactive."
    if expiry < start:
        return None, "End date must be on or after the start date."

    duplicate = Offer.query.filter_by(code=code).first()
    if duplicate and (current is None or duplicate.id != current.id):
        return None, "That offer code is already in use."

    if scope == "items":
        raw_ids = data.get("item_ids")
        if raw_ids is None and current:
            selected = list(current.menu_items)
        else:
            try:
                ids = list(dict.fromkeys(int(x) for x in (raw_ids or [])))
            except (TypeError, ValueError):
                return None, "Selected dish list is invalid."
            selected = MenuItem.query.filter(
                MenuItem.seller_id == g.user.id,
                MenuItem.id.in_(ids)
            ).all() if ids else []
            if len(selected) != len(ids):
                return None, "One or more selected dishes do not belong to your restaurant."
        if not selected:
            return None, "Select at least one dish for this offer."
    else:
        selected = MenuItem.query.filter_by(seller_id=g.user.id).all()
        if not selected:
            return None, "Add at least one menu dish before creating a restaurant-wide offer."

    if discount_type == "fixed" and any(value >= item.price for item in selected):
        return None, "Fixed discount must be less than every selected dish price."

    return {
        "code": code,
        "description": description,
        "discount_type": discount_type,
        "discount_value": value,
        "max_discount": value,
        "scope": scope,
        "start_date": start.isoformat(),
        "expiry": expiry.isoformat(),
        "status": status,
        "menu_items": selected if scope == "items" else []
    }, None


@bp.get("/offers")
@require_role("seller")
def list_offers():
    offers = Offer.query.filter_by(seller_id=g.user.id).order_by(Offer.id.desc()).all()
    return jsonify([seller_offer_json(o) for o in offers])


@bp.post("/offers")
@require_role("seller")
def create_offer():
    blocked = approved_only()
    if blocked:
        return blocked

    data, error = validate_seller_offer(request.get_json(silent=True) or {})
    if error:
        return err(error, 422)

    offer = Offer(
        seller_id=g.user.id,
        code=data["code"],
        description=data["description"],
        discount_type=data["discount_type"],
        discount_value=data["discount_value"],
        max_discount=data["max_discount"],
        scope=data["scope"],
        start_date=data["start_date"],
        expiry=data["expiry"],
        status=data["status"],
        menu_items=data["menu_items"]
    )
    db.session.add(offer)
    db.session.commit()
    return jsonify(seller_offer_json(offer)), 201


@bp.patch("/offers/<int:oid>")
@require_role("seller")
def update_offer(oid):
    blocked = approved_only()
    if blocked:
        return blocked

    offer = db.session.get(Offer, oid)
    if not offer or offer.seller_id != g.user.id:
        return err("Offer not found", 404)

    data, error = validate_seller_offer(request.get_json(silent=True) or {}, offer)
    if error:
        return err(error, 422)

    for key in ("code", "description", "discount_type", "discount_value",
                "max_discount", "scope", "start_date", "expiry", "status",
                "menu_items"):
        setattr(offer, key, data[key])

    db.session.commit()
    return jsonify(seller_offer_json(offer))


@bp.delete("/offers/<int:oid>")
@require_role("seller")
def delete_offer(oid):
    blocked = approved_only()
    if blocked:
        return blocked

    offer = db.session.get(Offer, oid)
    if not offer or offer.seller_id != g.user.id:
        return err("Offer not found", 404)

    db.session.delete(offer)
    db.session.commit()
    return jsonify({"ok": True})
