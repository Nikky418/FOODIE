"""Help & Support: customers, sellers and riders raise tickets; every ticket lands in the Admin panel."""
from flask import Blueprint, g, jsonify, request

from auth import err, require_role
from models import (Customer, Rider, Seller, SupportMessage, SupportTicket,
                    db, iso, notify, notify_panel, now)

CATEGORIES = {
    "customer": ["Order issue", "Payment / refund", "Delivery problem", "Account", "Feedback", "Other"],
    "seller": ["Order issue", "Menu / pricing", "Payout", "Account / profile", "Technical problem", "Other"],
    "rider": ["Delivery issue", "Earnings / payout", "Account / profile", "App problem", "Safety", "Other"],
}
PRIORITIES = ["Low", "Normal", "High", "Urgent"]
STATUSES = ["Open", "In Progress", "Resolved", "Closed"]
MODEL = {"customer": Customer, "seller": Seller, "rider": Rider}


def requester_name(role, user_id):
    user = db.session.get(MODEL[role], user_id)
    if user is None:
        return "Deleted user"
    if role == "seller":
        return user.restaurant_name or user.owner_name
    return user.name


def requester_contact(role, user_id):
    user = db.session.get(MODEL[role], user_id)
    if user is None:
        return ""
    if role == "seller":
        return " · ".join(x for x in (user.owner_name, user.owner_phone, user.owner_email) if x)
    return " · ".join(x for x in (getattr(user, "phone", ""), getattr(user, "email", "")) if x)


def msg_json(m):
    return {"id": m.id, "sender": m.sender, "body": m.body, "created_at": iso(m.created_at)}


def ticket_json(t, with_messages=False, admin=False):
    last = t.messages[-1] if t.messages else None
    data = {
        "id": t.id, "code": f"#SUP{t.id}", "role": t.role, "subject": t.subject,
        "category": t.category, "priority": t.priority, "status": t.status,
        "order_ref": t.order_ref or "", "created_at": iso(t.created_at), "updated_at": iso(t.updated_at),
        "unread": bool(t.admin_unread if admin else t.user_unread),
        "preview": (last.body[:110] if last else ""), "reply_count": len(t.messages),
    }
    if admin:
        data["requester"] = requester_name(t.role, t.requester_id)
        data["requester_id"] = t.requester_id
        data["contact"] = requester_contact(t.role, t.requester_id)
    if with_messages:
        data["messages"] = [msg_json(m) for m in t.messages]
    return data


def clean(text, limit):
    return " ".join((text or "").split())[:limit] if limit < 200 else (text or "").strip()[:limit]


def make_blueprint(role):
    bp = Blueprint(f"{role}_support", __name__, url_prefix=f"/api/{role}/support")

    def mine(ticket_id):
        return SupportTicket.query.filter_by(id=ticket_id, role=role, requester_id=g.user.id).first()

    @bp.get("")
    @require_role(role)
    def list_tickets():
        tickets = (SupportTicket.query.filter_by(role=role, requester_id=g.user.id)
                   .order_by(SupportTicket.updated_at.desc()).limit(100).all())
        resp = jsonify({
            "tickets": [ticket_json(t) for t in tickets],
            "unread": sum(1 for t in tickets if t.user_unread),
            "categories": CATEGORIES[role],
        })
        resp.headers["Cache-Control"] = "no-store"
        return resp

    @bp.post("")
    @require_role(role)
    def create_ticket():
        data = request.get_json(silent=True) or {}
        subject = clean(data.get("subject"), 150)
        body = clean(data.get("message"), 2000)
        category = data.get("category") if data.get("category") in CATEGORIES[role] else "Other"
        priority = data.get("priority") if data.get("priority") in PRIORITIES else "Normal"
        order_ref = clean(data.get("order_ref"), 20).lstrip("#").upper()
        if len(subject) < 4:
            return err("Please enter a subject (at least 4 characters)")
        if len(body) < 10:
            return err("Please describe your problem (at least 10 characters)")
        ticket = SupportTicket(role=role, requester_id=g.user.id, subject=subject, category=category,
                               priority=priority, order_ref=order_ref, admin_unread=True)
        ticket.messages.append(SupportMessage(sender=role, body=body))
        db.session.add(ticket)
        db.session.flush()
        name = requester_name(role, g.user.id)
        notify("support", f"New support request #SUP{ticket.id}",
               f"{role.title()} {name}: {subject}", "support", {"id": ticket.id, "hl": str(ticket.id)})
        notify_panel(role, g.user.id, f"Support request #SUP{ticket.id} received",
                     "Our team will reply here soon. You can follow the conversation in Help & Support.")
        db.session.commit()
        return jsonify(ticket_json(ticket, with_messages=True)), 201

    @bp.get("/<int:ticket_id>")
    @require_role(role)
    def get_ticket(ticket_id):
        ticket = mine(ticket_id)
        if ticket is None:
            return err("Ticket not found", 404)
        if ticket.user_unread:
            ticket.user_unread = False
            db.session.commit()
        return jsonify(ticket_json(ticket, with_messages=True))

    @bp.post("/<int:ticket_id>/messages")
    @require_role(role)
    def reply(ticket_id):
        ticket = mine(ticket_id)
        if ticket is None:
            return err("Ticket not found", 404)
        body = clean((request.get_json(silent=True) or {}).get("message"), 2000)
        if not body:
            return err("Please type a message")
        if ticket.status == "Closed":
            return err("This ticket is closed. Please raise a new request.", 409)
        ticket.messages.append(SupportMessage(sender=role, body=body))
        if ticket.status == "Resolved":
            ticket.status = "Open"
        ticket.admin_unread = True
        ticket.updated_at = now()
        notify("support", f"New reply on #SUP{ticket.id}",
               f"{role.title()} {requester_name(role, g.user.id)}: {body[:80]}", "support",
               {"id": ticket.id, "hl": str(ticket.id)})
        db.session.commit()
        return jsonify(ticket_json(ticket, with_messages=True)), 201

    @bp.patch("/<int:ticket_id>/close")
    @require_role(role)
    def close(ticket_id):
        ticket = mine(ticket_id)
        if ticket is None:
            return err("Ticket not found", 404)
        ticket.status = "Closed"
        ticket.updated_at = now()
        ticket.admin_unread = True
        notify("support", f"#SUP{ticket.id} closed by user", ticket.subject, "support", {"id": ticket.id})
        db.session.commit()
        return jsonify(ticket_json(ticket, with_messages=True))

    return bp


# ---------------------------------------------------------------- admin side
admin_bp = Blueprint("admin_support", __name__, url_prefix="/api/admin/support")


@admin_bp.get("")
@require_role("admin")
def admin_list():
    query = SupportTicket.query
    for field in ("role", "status", "priority"):
        value = request.args.get(field)
        if value:
            query = query.filter(getattr(SupportTicket, field) == value)
    tickets = query.order_by(SupportTicket.updated_at.desc()).limit(500).all()
    everything = SupportTicket.query.with_entities(SupportTicket.status, SupportTicket.admin_unread).all()
    resp = jsonify({
        "tickets": [ticket_json(t, admin=True) for t in tickets],
        "counts": {s: sum(1 for st, _ in everything if st == s) for s in STATUSES},
        "unread": sum(1 for _, u in everything if u),
        "statuses": STATUSES, "priorities": PRIORITIES,
    })
    resp.headers["Cache-Control"] = "no-store"
    return resp


@admin_bp.get("/<int:ticket_id>")
@require_role("admin")
def admin_get(ticket_id):
    ticket = db.session.get(SupportTicket, ticket_id)
    if ticket is None:
        return err("Ticket not found", 404)
    if ticket.admin_unread:
        ticket.admin_unread = False
        db.session.commit()
    return jsonify(ticket_json(ticket, with_messages=True, admin=True))


@admin_bp.post("/<int:ticket_id>/messages")
@require_role("admin")
def admin_reply(ticket_id):
    ticket = db.session.get(SupportTicket, ticket_id)
    if ticket is None:
        return err("Ticket not found", 404)
    body = clean((request.get_json(silent=True) or {}).get("message"), 2000)
    if not body:
        return err("Please type a reply")
    ticket.messages.append(SupportMessage(sender="admin", body=body))
    if ticket.status in ("Open", "Resolved"):
        ticket.status = "In Progress"
    ticket.user_unread = True
    ticket.admin_unread = False
    ticket.updated_at = now()
    notify_panel(ticket.role, ticket.requester_id, f"Reply on support request #SUP{ticket.id}", body[:200])
    db.session.commit()
    return jsonify(ticket_json(ticket, with_messages=True, admin=True)), 201


@admin_bp.patch("/<int:ticket_id>")
@require_role("admin")
def admin_update(ticket_id):
    ticket = db.session.get(SupportTicket, ticket_id)
    if ticket is None:
        return err("Ticket not found", 404)
    data = request.get_json(silent=True) or {}
    changed = False
    if "status" in data:
        if data["status"] not in STATUSES:
            return err("Invalid status")
        if data["status"] != ticket.status:
            ticket.status = data["status"]
            notify_panel(ticket.role, ticket.requester_id, f"Support request #SUP{ticket.id} is {ticket.status}",
                         f"Admin marked \"{ticket.subject}\" as {ticket.status}.")
            ticket.user_unread = True
            changed = True
    if "priority" in data:
        if data["priority"] not in PRIORITIES:
            return err("Invalid priority")
        ticket.priority = data["priority"]
        changed = True
    if changed:
        ticket.updated_at = now()
        db.session.commit()
    return jsonify(ticket_json(ticket, with_messages=True, admin=True))
