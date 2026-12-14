
from datetime import date
from flask import Blueprint, g, jsonify, request
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from auth import err, require_role, clean_phone
from models import CustomerAddress, Invoice, MenuItem, Offer, Order, OrderItem, Review, RiderReview, Seller, db, iso, notify, notify_panel

bp = Blueprint("customer", __name__, url_prefix="/api/customer")


def rating_of(seller_id):
    avg, n = db.session.query(
        func.avg(Review.rating),
        func.count(Review.id)
    ).filter_by(seller_id=seller_id).one()

    return (round(float(avg), 1) if avg else None), n


@bp.patch("/profile")
@require_role("customer")
def update_profile():
    customer = g.user
    data = request.get_json(silent=True) or {}

    if "name" in data:
        name = (data.get("name") or "").strip()
        if not name or len(name) > 100:
            return err("Enter a name of 1 to 100 characters", 422)
        customer.name = name

    if "phone" in data:
        phone = clean_phone(data.get("phone") or "")
        if len(phone) != 10 or not phone.isdigit() or phone[0] not in "6789":
            return err("Enter a valid 10-digit Indian mobile number", 422)
        customer.phone = phone

    if "city" in data:
        city = (data.get("city") or "").strip()
        if len(city) > 100:
            return err("City must be 100 characters or fewer", 422)
        customer.city = city

    db.session.commit()
    return jsonify({
        "ok": True, "id": customer.id, "name": customer.name,
        "email": customer.email, "phone": customer.phone, "city": customer.city
    })


@bp.get("/restaurants")
@require_role("customer")
def restaurants():
    out = []

    sellers = (
        Seller.query
        .filter_by(
            status="Approved",
            active=True,
            restaurant_open=True
        )
        .order_by(Seller.restaurant_name)
    )

    for s in sellers:
        avg, n = rating_of(s.id)

        out.append({
            "id": s.id,
            "name": s.restaurant_name,
            "emoji": s.emoji,
            "cuisine": s.cuisine,
            "city": s.restaurant_city,
            "rating": avg,
            "reviews": n,
            "price_for_two": s.price_for_two,
            "opens": s.opening_time,
            "closes": s.closing_time
        })

    return jsonify(out)


@bp.get("/restaurants/<int:sid>/menu")
@require_role("customer")
def menu(sid):
    s = db.session.get(Seller, sid)

    if (
        not s
        or s.status != "Approved"
        or not s.active
        or not s.restaurant_open
    ):
        return err("This restaurant is not available", 404)

    items = [
        {
            "id": m.id,
            "name": m.name,
            "emoji": m.emoji,
            "price": m.price,
            "image_url": m.image_url
        }
        for m in s.menu if m.available
    ]

    return jsonify({
        "restaurant": s.restaurant_name,
        "items": items
    })


def order_json(o):
    return {
        "id": o.id,
        "code": f"#FO{o.id}",
        "status": o.status,
        "total": o.total,
        "restaurant": o.seller.restaurant_name,
        "created_at": iso(o.created_at),
        "address": o.address,
        "items": [
            {
                "name": i.name,
                "emoji": i.emoji,
                "price": i.price,
                "qty": i.qty
            }
            for i in o.items
        ],
        "rider": o.rider.name if o.rider else None,
        "review": {
            "rating": o.review.rating,
            "comment": o.review.comment
        } if o.review else None,
        "rider_review": {
            "rating": o.rider_review.rating,
            "comment": o.rider_review.comment
        } if o.rider_review else None
    }


@bp.post("/orders")
@require_role("customer")
def place_order():
    d = request.get_json(silent=True) or {}

    sid = d.get("seller_id")
    lines = d.get("items") or []
    address = (d.get("address") or "").strip()[:300]

    seller = db.session.get(Seller, sid) if sid else None

    if (
        not seller
        or seller.status != "Approved"
        or not seller.active
        or not seller.restaurant_open
    ):
        return err("This restaurant is not available", 404)

    if not lines:
        return err("Your cart is empty", 422)

    if len(address) < 5:
        return err("Enter a delivery address", 422)

    offer = None
    eligible_ids = None
    raw_offer_id = d.get("offer_id")

    if raw_offer_id not in (None, "", 0, "0"):
        try:
            offer_id = int(raw_offer_id)
        except (TypeError, ValueError):
            return err("Invalid offer selected", 422)

        offer = Offer.query.filter_by(
            id=offer_id,
           status="Active"
        ).first()

        if offer and offer.seller_id not in (None, seller.id):
            offer = None

        today = date.today().isoformat()

        if (
            not offer
            or (offer.start_date and offer.start_date > today)
            or not offer.expiry
            or offer.expiry < today
        ):
            return err("This offer is no longer valid. Please select another offer.", 422)

        if offer.discount_type not in ("fixed", "percentage"):
            return err("This offer has an invalid discount type", 422)

        try:
            discount_value = int(offer.discount_value)
        except (TypeError, ValueError):
            return err("This offer has an invalid discount value", 422)

        if (
            discount_value <= 0
            or (offer.discount_type == "percentage" and discount_value > 100)
        ):
            return err("This offer has an invalid discount value", 422)

        if offer.scope == "items":
            eligible_ids = {
                item.id for item in offer.menu_items
                if item.seller_id == seller.id
            }

    priced_lines = []
    item_total = 0
    total = 0
    discount_applied = False

    for ln in lines:
        try:
            qty = int(ln.get("qty", 0))
        except (TypeError, ValueError):
            qty = 0

        m = db.session.get(MenuItem, ln.get("menu_item_id"))

        # Price always comes from the database, never from the browser.
        if (
            not m
            or m.seller_id != seller.id
            or not m.available
            or not (1 <= qty <= 20)
        ):
            return err(
                "One of the items in your cart is no longer available",
                422
            )

        unit_price = m.price

        if offer and (eligible_ids is None or m.id in eligible_ids):
            if offer.discount_type == "percentage":
                unit_discount = round(m.price * discount_value / 100)
            else:
                unit_discount = discount_value

            unit_discount = min(m.price, max(0, unit_discount))
            unit_price = m.price - unit_discount

            if unit_discount:
                discount_applied = True

        item_total += m.price * qty
        total += unit_price * qty
        priced_lines.append((m, qty, unit_price))

    if offer and not discount_applied:
        return err("This offer does not apply to the items in your cart", 422)

    order = Order(
        customer_id=g.user.id,
        seller_id=seller.id,
        address=address,
        total=total
    )

    for m, qty, unit_price in priced_lines:
        order.items.append(
            OrderItem(
                name=m.name,
                emoji=m.emoji,
                price=unit_price,
                qty=qty
            )
        )

    db.session.add(order)
    db.session.flush()
    db.session.add(Invoice.from_order(order, item_total=item_total))

    code = f"#FO{order.id}"
    notify_panel("customer", order.customer_id, "Order placed", f"Order {code} was sent to {seller.restaurant_name}.")
    notify_panel("seller", order.seller_id, "New order", f"Order {code} is waiting for your response.")

    first = order.items[0]

    notify(
        "order",
        f"New order #FO{order.id}",
        f"{first.name} - {g.user.name} - Rs.{total}",
        "orders",
        {"q": f"#FO{order.id}"}
    )

    db.session.commit()

    return jsonify({**order_json(order), "has_invoice": True}), 201


@bp.get("/orders")
@require_role("customer")
def my_orders():
    rows = (
        db.session.query(Order, Invoice.order_id)
        .outerjoin(Invoice, Invoice.order_id == Order.id)
        .filter(Order.customer_id == g.user.id)
        .order_by(Order.created_at.desc())
    )

    return jsonify([
        {**order_json(order), "has_invoice": invoice_id is not None}
        for order, invoice_id in rows
    ])


@bp.get("/orders/<int:oid>/invoice")
@require_role("customer")
def view_invoice(oid):
    invoice = (
        Invoice.query.join(Order, Order.id == Invoice.order_id)
        .filter(Invoice.order_id == oid, Order.customer_id == g.user.id)
        .first()
    )
    if invoice is None:
        return err("Invoice not found", 404)

    response = jsonify(invoice.as_dict())
    response.headers["Cache-Control"] = "no-store"
    return response


@bp.post("/orders/<int:oid>/cancel")
@require_role("customer")
def cancel(oid):
    o = db.session.get(Order, oid)

    if not o or o.customer_id != g.user.id:
        return err("Order not found", 404)

    if o.status != "Pending":
        return err(
            "Only orders the restaurant has not accepted yet can be cancelled",
            409
        )

    changed = Order.query.filter_by(id=oid, customer_id=g.user.id, status="Pending").update(
        {"status": "Cancelled"}, synchronize_session=False
    )
    if not changed:
        return err("This order can no longer be cancelled", 409)

    notify_panel("seller", o.seller_id, "Order cancelled", f"The customer cancelled order #FO{o.id}.")
    notify_panel("customer", o.customer_id, "Order cancelled", f"You cancelled order #FO{o.id}.")
    db.session.commit()

    return jsonify(order_json(o))


@bp.post("/orders/<int:oid>/review")
@bp.post("/orders/<int:oid>/rider-review", defaults={"delivery": True})
@require_role("customer")
def review(oid, delivery=False):
    d = request.get_json(silent=True) or {}

    o = db.session.get(Order, oid)

    if not o or o.customer_id != g.user.id:
        return err("Order not found", 404)

    if o.status != "Delivered":
        return err(
            "You can rate an order after it has been delivered",
            409
        )

    if delivery and o.rider_id is None:
        return err("This order has no assigned rider", 409)

    model = RiderReview if delivery else Review
    if model.query.filter_by(order_id=oid).first():
        return err("You have already submitted this review", 409)

    try:
        rating = int(d.get("rating"))
    except (TypeError, ValueError):
        rating = 0

    if not 1 <= rating <= 5:
        return err("Choose a rating from 1 to 5 stars", 422)

    comment = (d.get("comment") or "").strip()[:500]

    recipient = {"rider_id": o.rider_id} if delivery else {"seller_id": o.seller_id}
    db.session.add(model(
        order_id=o.id,
        customer_id=g.user.id,
        rating=rating,
        comment=comment,
        **recipient,
    ))
    if delivery:
        notify_panel("rider", o.rider_id, "New delivery feedback",
                     f"Order #FO{o.id} received a {rating}-star delivery review.")
    else:
        notify_panel("seller", o.seller_id, "New customer review",
                     f"Order #FO{o.id} received a {rating}-star restaurant review.")
        notify(
            "review",
            f"New {rating}-star review from {g.user.name}",
            f'"{comment or "No comment"}" on {o.items[0].name}',
            "reviews",
            {"hl": g.user.name},
        )

    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        if model.query.filter_by(order_id=oid).first():
            return err("You have already submitted this review", 409)
        raise

    return jsonify(order_json(o)), 201


@bp.get("/offers")
@require_role("customer")
def customer_offers():
    today = date.today().isoformat()
    offers = Offer.query.filter_by(status="Active").order_by(Offer.id.desc()).all()
    result = []

    for offer in offers:
        start_date = offer.start_date or "0001-01-01"
        if start_date > today or offer.expiry < today:
            continue

        seller = db.session.get(Seller, offer.seller_id) if offer.seller_id else None

        if offer.seller_id is not None:
            if not seller or seller.status != "Approved" or not seller.active or not seller.restaurant_open:
                continue
            if offer.scope == "items":
                items = [
                    item for item in offer.menu_items
                    if item.seller_id == seller.id and item.available
                ]
            else:
                items = MenuItem.query.filter_by(seller_id=seller.id, available=True).all()
        else:
            # Existing Admin-created offers remain global promotions.
            items = []

        discount_type = offer.discount_type or "fixed"
        discount_value = offer.discount_value if offer.discount_value is not None else offer.max_discount

        item_data = []
        for item in items:
            if discount_type == "percentage":
                discount = round(item.price * discount_value / 100)
            else:
                discount = discount_value
            offer_price = max(0, item.price - discount)
            item_data.append({
                "id": item.id,
                "name": item.name,
                "emoji": item.emoji,
                "price": item.price,
                "offer_price": offer_price
            })

        result.append({
            "id": offer.id,
            "code": offer.code,
            "description": offer.description,
            "discount_type": discount_type,
            "discount_value": discount_value,
            "scope": offer.scope or "restaurant",
            "start_date": start_date,
            "expiry": offer.expiry,
            "seller_id": offer.seller_id,
            "restaurant_name": seller.restaurant_name if seller else "Foodie",
            "items": item_data
        })

    return jsonify(result)


# ---------------------------------------------------------------- saved addresses (profile -> checkout)
MAX_ADDRESSES = 10


def address_json(a):
    return {"id": a.id, "label": a.label, "address": a.address, "city": a.city, "pin": a.pin,
            "lat": a.lat, "lng": a.lng, "is_default": a.is_default}


def read_address(d, partial=False):
    """Validated fields from a request body. Returns (fields, error)."""
    out = {}
    if "address" in d or not partial:
        text = " ".join(str(d.get("address") or "").split())
        if len(text) < 6:
            return None, "Enter the full delivery address (house no, street, area)"
        if len(text) > 300:
            return None, "Address must be 300 characters or fewer"
        out["address"] = text
    if "label" in d or not partial:
        label = " ".join(str(d.get("label") or "Home").split())[:30] or "Home"
        out["label"] = label
    for key, limit in (("city", 100), ("pin", 10)):
        if key in d or not partial:
            out[key] = str(d.get(key) or "").strip()[:limit]
    for key, lo, hi in (("lat", -90, 90), ("lng", -180, 180)):
        if key in d:
            try:
                v = None if d[key] in (None, "") else float(d[key])
            except (TypeError, ValueError):
                return None, "Invalid location"
            if v is not None and not lo <= v <= hi:
                return None, "Invalid location"
            out[key] = v
    return out, None


def set_default(customer_id, keep_id):
    CustomerAddress.query.filter(CustomerAddress.customer_id == customer_id, CustomerAddress.id != keep_id) \
        .update({"is_default": False}, synchronize_session=False)


@bp.get("/addresses")
@require_role("customer")
def list_addresses():
    rows = CustomerAddress.query.filter_by(customer_id=g.user.id) \
        .order_by(CustomerAddress.is_default.desc(), CustomerAddress.id.desc()).all()
    return jsonify([address_json(a) for a in rows])


@bp.post("/addresses")
@require_role("customer")
def add_address():
    d = request.get_json(silent=True) or {}
    fields, problem = read_address(d)
    if problem:
        return err(problem, 422)
    existing = CustomerAddress.query.filter_by(customer_id=g.user.id).count()
    if existing >= MAX_ADDRESSES:
        return err(f"You can save up to {MAX_ADDRESSES} addresses. Delete one to add another.", 409)
    a = CustomerAddress(customer_id=g.user.id, is_default=bool(d.get("is_default")) or existing == 0, **fields)
    db.session.add(a)
    db.session.flush()
    if a.is_default:
        set_default(g.user.id, a.id)
    db.session.commit()
    return jsonify(address_json(a)), 201


def own_address(aid):
    return CustomerAddress.query.filter_by(id=aid, customer_id=g.user.id).first()


@bp.patch("/addresses/<int:aid>")
@require_role("customer")
def edit_address(aid):
    a = own_address(aid)
    if not a:
        return err("Address not found", 404)
    d = request.get_json(silent=True) or {}
    fields, problem = read_address(d, partial=True)
    if problem:
        return err(problem, 422)
    for k, v in fields.items():
        setattr(a, k, v)
    if d.get("is_default"):
        a.is_default = True
        set_default(g.user.id, a.id)
    db.session.commit()
    return jsonify(address_json(a))


@bp.delete("/addresses/<int:aid>")
@require_role("customer")
def delete_address(aid):
    a = own_address(aid)
    if not a:
        return err("Address not found", 404)
    was_default = a.is_default
    db.session.delete(a)
    db.session.flush()
    if was_default:                                   # promote the newest remaining address
        nxt = CustomerAddress.query.filter_by(customer_id=g.user.id).order_by(CustomerAddress.id.desc()).first()
        if nxt:
            nxt.is_default = True
    db.session.commit()
    return jsonify({"ok": True})


# ---------------------------------------------------------------- guest browsing (no login needed)
# Visitors can look around freely; only placing an order (POST /orders) requires a customer account.
storefront = Blueprint("storefront", __name__, url_prefix="/api/public")
storefront.add_url_rule("/restaurants", endpoint="restaurants", view_func=restaurants.__wrapped__)
storefront.add_url_rule("/restaurants/<int:sid>/menu", endpoint="menu", view_func=menu.__wrapped__)
storefront.add_url_rule("/offers", endpoint="offers", view_func=customer_offers.__wrapped__)
