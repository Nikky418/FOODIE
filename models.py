import json
from datetime import datetime, timezone

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy.dialects.mysql import MEDIUMBLOB

db = SQLAlchemy()


def now():
    return datetime.now(timezone.utc)


def iso(dt):
    """Always send UTC with a Z so browsers parse it correctly."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Admin(db.Model):
    __tablename__ = "admins"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), default="Admin")
    email = db.Column(db.String(255), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)


class AdminSession(db.Model):
    """One active Admin login session, shared across devices and workers."""
    __tablename__ = "admin_sessions"
    admin_id = db.Column(db.Integer, db.ForeignKey("admins.id"), primary_key=True)
    session_id = db.Column(db.String(64), nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), default=now, onupdate=now)


class Customer(db.Model):
    __tablename__ = "customers"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(255), unique=True, nullable=False, index=True)
    phone = db.Column(db.String(15), default="")
    city = db.Column(db.String(100), default="")
    password_hash = db.Column(db.String(255), nullable=False)
    status = db.Column(db.String(10), default="Active")       # Active / Inactive
    created_at = db.Column(db.DateTime(timezone=True), default=now)


class Seller(db.Model):
    """One row = one owner + their restaurant (matches the 3-step seller form)."""
    __tablename__ = "sellers"
    id = db.Column(db.Integer, primary_key=True)
    password_hash = db.Column(db.String(255), nullable=False)
    # --- owner ---
    owner_name = db.Column(db.String(100), nullable=False)
    owner_email = db.Column(db.String(255), unique=True, nullable=False, index=True)
    owner_phone = db.Column(db.String(15), unique=True, nullable=False, index=True)
    owner_dob = db.Column(db.String(10))
    owner_gender = db.Column(db.String(20))
    owner_id_type = db.Column(db.String(30))
    owner_id_number = db.Column(db.String(50))
    owner_address = db.Column(db.Text)
    owner_city = db.Column(db.String(100))
    owner_state = db.Column(db.String(100))
    owner_pin = db.Column(db.String(10))
    # --- restaurant ---
    restaurant_name = db.Column(db.String(150), nullable=False)
    business_type = db.Column(db.String(60))
    cuisine = db.Column(db.String(60))
    restaurant_phone = db.Column(db.String(15))
    restaurant_email = db.Column(db.String(255))
    established = db.Column(db.String(10))
    opening_time = db.Column(db.String(10))
    closing_time = db.Column(db.String(10))
    price_for_two = db.Column(db.Integer)
    capacity = db.Column(db.Integer)
    restaurant_address = db.Column(db.Text)
    restaurant_city = db.Column(db.String(100))
    restaurant_pin = db.Column(db.String(10))
    description = db.Column(db.Text)
    emoji = db.Column(db.String(8), default="🍽️")
    # --- documents (paths on disk) ---
    documents_json = db.Column(db.Text, default="{}")
    # --- admin review ---
    status = db.Column(db.String(10), default="Pending", index=True)  # Pending/Approved/Rejected
    reject_reason = db.Column(db.String(300))
    active = db.Column(db.Boolean, default=True)
    restaurant_open = db.Column(db.Boolean, default=True, nullable=False)
    registration_id = db.Column(db.String(20), unique=True)
    created_at = db.Column(db.DateTime(timezone=True), default=now)

    menu = db.relationship("MenuItem", backref="seller", cascade="all, delete-orphan")

    @property
    def documents(self):
        return json.loads(self.documents_json or "{}")


class Rider(db.Model):
    __tablename__ = "riders"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(255), unique=True, nullable=False, index=True)
    phone = db.Column(db.String(10), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    vehicle = db.Column(db.String(20), nullable=False)
    licence_number = db.Column(db.String(50))
    vehicle_number = db.Column(db.String(20))
    city = db.Column(db.String(100), default="")
    aadhaar_path = db.Column(db.String(500))
    licence_path = db.Column(db.String(500))
    photo_path = db.Column(db.String(500))
    status = db.Column(db.String(10), default="Pending", index=True)
    reject_reason = db.Column(db.String(300))
    active = db.Column(db.Boolean, default=True)
    created_at = db.Column(db.DateTime(timezone=True), default=now)


class MenuItem(db.Model):
    __tablename__ = "menu_items"
    id = db.Column(db.Integer, primary_key=True)
    seller_id = db.Column(db.Integer, db.ForeignKey("sellers.id"), nullable=False, index=True)
    name = db.Column(db.String(120), nullable=False)
    emoji = db.Column(db.String(8), default="🍽️")
    price = db.Column(db.Integer, nullable=False)
    available = db.Column(db.Boolean, default=True)
    image_url = db.Column(db.String(500), nullable=True)
    image_public_id = db.Column(db.String(255), nullable=True)


    photo = db.relationship("MenuImage", uselist=False, cascade="all, delete-orphan")


class MenuImage(db.Model):
    __tablename__ = "menu_images"
    menu_item_id = db.Column(db.Integer, db.ForeignKey("menu_items.id", ondelete="CASCADE"), primary_key=True)
    version = db.Column(db.String(32), nullable=False)
    content_type = db.Column(db.String(20), nullable=False)
    data = db.Column(db.LargeBinary().with_variant(MEDIUMBLOB(), "mysql", "mariadb"), nullable=False)


ORDER_STATUSES = ["Pending", "Accepted", "Preparing", "Ready for Pickup", "Out for Delivery", "Delivered", "Cancelled"]


class Order(db.Model):
    __tablename__ = "orders"
    id = db.Column(db.Integer, primary_key=True)
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False, index=True)
    seller_id = db.Column(db.Integer, db.ForeignKey("sellers.id"), nullable=False, index=True)
    rider_id = db.Column(db.Integer, db.ForeignKey("riders.id"), nullable=True, index=True)
    status = db.Column(db.String(20), default="Pending", index=True)
    total = db.Column(db.Integer, nullable=False)
    address = db.Column(db.String(300), default="")
    km = db.Column(db.Float)
    mins = db.Column(db.Integer)
    pay = db.Column(db.Integer)                      # rider earning
    created_at = db.Column(db.DateTime(timezone=True), default=now, index=True)
    delivered_at = db.Column(db.DateTime(timezone=True))

    customer = db.relationship("Customer")
    seller = db.relationship("Seller")
    rider = db.relationship("Rider")
    items = db.relationship("OrderItem", backref="order", cascade="all, delete-orphan")
    review = db.relationship("Review", backref="order", uselist=False)
    rider_review = db.relationship("RiderReview", uselist=False)


class OrderItem(db.Model):
    __tablename__ = "order_items"
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=False, index=True)
    name = db.Column(db.String(120), nullable=False)
    emoji = db.Column(db.String(8), default="🍽️")
    price = db.Column(db.Integer, nullable=False)
    qty = db.Column(db.Integer, nullable=False)


class Invoice(db.Model):
    __tablename__ = "invoices"
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id", ondelete="CASCADE"), primary_key=True)
    issued_at = db.Column(db.DateTime(timezone=True), default=now, nullable=False)
    details = db.Column(db.JSON, nullable=False)

    @classmethod
    def from_order(cls, order, *, item_total=None):
        return cls(order_id=order.id, details={
            "restaurant": order.seller.restaurant_name,
            "restaurant_address": order.seller.restaurant_address,
            "customer": order.customer.name,
            "customer_phone": order.customer.phone,
            "customer_city": order.customer.city,
            "delivery_address": order.address,
            "ordered_at": iso(order.created_at),
            "item_total": item_total,
            "discount": item_total - order.total if item_total is not None else None,
            "items": [
                {"name": item.name, "qty": item.qty, "price": item.price}
                for item in sorted(order.items, key=lambda item: item.id)
            ],
            "total": order.total,
        })

    def as_dict(self):
        return {
            **self.details,
            "number": f"INV-{self.order_id:06d}",
            "order_code": f"#FO{self.order_id}",
            "issued_at": iso(self.issued_at),
        }


class Review(db.Model):
    __tablename__ = "reviews"
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), unique=True, nullable=False)
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False)
    seller_id = db.Column(db.Integer, db.ForeignKey("sellers.id"), nullable=False, index=True)
    rating = db.Column(db.Integer, nullable=False)           # 1..5
    comment = db.Column(db.String(500), default="")
    created_at = db.Column(db.DateTime(timezone=True), default=now)

    customer = db.relationship("Customer")
    seller = db.relationship("Seller")


class RiderReview(db.Model):
    __tablename__ = "rider_reviews"
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), unique=True, nullable=False)
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False)
    rider_id = db.Column(db.Integer, db.ForeignKey("riders.id"), nullable=False, index=True)
    rating = db.Column(db.Integer, nullable=False)
    comment = db.Column(db.String(500), default="")
    created_at = db.Column(db.DateTime(timezone=True), default=now)

    customer = db.relationship("Customer")


class RiderPreference(db.Model):
    __tablename__ = "rider_preferences"
    id = db.Column(db.Integer, primary_key=True)
    rider_id = db.Column(db.Integer, db.ForeignKey("riders.id"), unique=True, nullable=False, index=True)
    is_online = db.Column(db.Boolean, default=False, nullable=False)
    areas_json = db.Column(db.Text, default="[]", nullable=False)
    rider = db.relationship("Rider")


offer_menu_items = db.Table(
    "offer_menu_items",
    db.Column("offer_id", db.Integer, db.ForeignKey("offers.id"), primary_key=True),
    db.Column("menu_item_id", db.Integer, db.ForeignKey("menu_items.id"), primary_key=True),
)


class Offer(db.Model):
    __tablename__ = "offers"
    id = db.Column(db.Integer, primary_key=True)

    # Legacy fields retained for existing Admin offers and API compatibility.
    code = db.Column(db.String(20), unique=True, nullable=False)
    description = db.Column(db.String(200), nullable=False)
    max_discount = db.Column(db.Integer, nullable=False)
    expiry = db.Column(db.String(10), nullable=False)        # YYYY-MM-DD
    status = db.Column(db.String(10), default="Active")

    # New seller-offer fields. NULL seller_id means an Admin-created offer.
    seller_id = db.Column(db.Integer, db.ForeignKey("sellers.id"), nullable=True, index=True)
    discount_type = db.Column(db.String(12), nullable=True, default="fixed")
    discount_value = db.Column(db.Integer, nullable=True)
    start_date = db.Column(db.String(10), nullable=True)     # YYYY-MM-DD
    scope = db.Column(db.String(12), nullable=True, default="restaurant")

    seller = db.relationship("Seller", foreign_keys=[seller_id])
    menu_items = db.relationship("MenuItem", secondary=offer_menu_items, lazy="select")


class Notification(db.Model):
    """Events shown in the admin bell: new registrations, orders, reviews."""
    __tablename__ = "notifications"
    id = db.Column(db.Integer, primary_key=True)
    type = db.Column(db.String(12), nullable=False)          # order/seller/rider/review/customer/offer
    title = db.Column(db.String(200), nullable=False)
    text = db.Column(db.String(300), default="")
    page = db.Column(db.String(30), default="dashboard")
    params_json = db.Column(db.Text, default="{}")
    created_at = db.Column(db.DateTime(timezone=True), default=now, index=True)


def notify(type_, title, text, page, params=None):
    db.session.add(Notification(type=type_, title=title, text=text, page=page,
                                params_json=json.dumps(params or {})))


class PanelNotification(db.Model):
    __tablename__ = "panel_notifications"
    __table_args__ = (
        db.Index("ix_panel_notifications_inbox", "role", "recipient_id", "id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    role = db.Column(db.String(12), nullable=False)
    recipient_id = db.Column(db.Integer, nullable=False)
    title = db.Column(db.String(150), nullable=False)
    text = db.Column(db.String(500), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=now, nullable=False)
    read_at = db.Column(db.DateTime(timezone=True))


def notify_panel(role, recipient_id, title, text):
    db.session.add(PanelNotification(
        role=role, recipient_id=recipient_id, title=title, text=text
    ))


class SupportTicket(db.Model):
    """A help request raised from the customer / seller / rider panel and handled by Admin."""
    __tablename__ = "support_tickets"
    __table_args__ = (
        db.Index("ix_support_requester", "role", "requester_id", "id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    role = db.Column(db.String(12), nullable=False)             # customer / seller / rider
    requester_id = db.Column(db.Integer, nullable=False)
    subject = db.Column(db.String(150), nullable=False)
    category = db.Column(db.String(30), default="Other")
    priority = db.Column(db.String(10), default="Normal")       # Low / Normal / High / Urgent
    status = db.Column(db.String(12), default="Open", index=True)  # Open / In Progress / Resolved / Closed
    order_ref = db.Column(db.String(20), default="")            # optional, e.g. FO12
    admin_unread = db.Column(db.Boolean, default=True)          # admin has not seen the latest message
    user_unread = db.Column(db.Boolean, default=False)          # requester has not seen the latest admin reply
    created_at = db.Column(db.DateTime(timezone=True), default=now)
    updated_at = db.Column(db.DateTime(timezone=True), default=now, onupdate=now, index=True)

    messages = db.relationship("SupportMessage", backref="ticket", cascade="all, delete-orphan",
                               order_by="SupportMessage.id")


class SupportMessage(db.Model):
    __tablename__ = "support_messages"
    id = db.Column(db.Integer, primary_key=True)
    ticket_id = db.Column(db.Integer, db.ForeignKey("support_tickets.id"), nullable=False, index=True)
    sender = db.Column(db.String(12), nullable=False)           # customer / seller / rider / admin
    body = db.Column(db.Text, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=now)


class PasswordReset(db.Model):
    """One-time email code used by 'Forgot password' (all four roles). Only a keyed hash of the code is stored."""
    __tablename__ = "password_resets"
    __table_args__ = (db.Index("ix_password_resets_user", "role", "user_id"),)
    id = db.Column(db.Integer, primary_key=True)
    role = db.Column(db.String(12), nullable=False)
    user_id = db.Column(db.Integer, nullable=False)
    code_hash = db.Column(db.String(64), nullable=False)
    attempts = db.Column(db.Integer, default=0, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=now, nullable=False)
    expires_at = db.Column(db.DateTime(timezone=True), nullable=False)
    used_at = db.Column(db.DateTime(timezone=True))


class CustomerAddress(db.Model):
    """Saved delivery addresses, managed from the customer's profile and picked at checkout."""
    __tablename__ = "customer_addresses"
    id = db.Column(db.Integer, primary_key=True)
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True)
    label = db.Column(db.String(30), default="Home", nullable=False)       # Home / Work / Other / free text
    address = db.Column(db.String(300), nullable=False)
    city = db.Column(db.String(100), default="")
    pin = db.Column(db.String(10), default="")
    lat = db.Column(db.Float)
    lng = db.Column(db.Float)
    is_default = db.Column(db.Boolean, default=False, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=now, nullable=False)
