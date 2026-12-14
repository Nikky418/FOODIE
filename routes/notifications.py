from flask import Blueprint, g, jsonify
from sqlalchemy import func

from auth import err, require_role
from models import PanelNotification, db, iso, now


def make_blueprint(role):
    bp = Blueprint(f"{role}_notifications", __name__, url_prefix=f"/api/{role}/notifications")

    def inbox():
        return PanelNotification.query.filter_by(role=role, recipient_id=g.user.id)

    @bp.get("")
    @require_role(role)
    def list_notifications():
        query = inbox()
        counts = dict(
            query.with_entities(PanelNotification.read_at.is_(None), func.count())
            .group_by(PanelNotification.read_at.is_(None))
            .all()
        )
        notes = query.order_by(PanelNotification.id.desc()).limit(100).all()
        response = jsonify({
            "notifications": [{
                "id": note.id,
                "title": note.title,
                "text": note.text,
                "created_at": iso(note.created_at),
                "read": note.read_at is not None,
            } for note in notes],
            "total": sum(counts.values()),
            "unread": counts.get(True, 0),
        })
        response.headers["Cache-Control"] = "no-store"
        return response

    @bp.patch("/<int:note_id>/read")
    @require_role(role)
    def mark_read(note_id):
        query = inbox().filter_by(id=note_id)
        note = query.first()
        if note is None:
            return err("Notification not found", 404)
        query.filter_by(read_at=None).update({"read_at": now()}, synchronize_session=False)
        db.session.commit()
        return "", 204

    @bp.patch("/read-all")
    @require_role(role)
    def mark_all_read():
        inbox().filter_by(read_at=None).update({"read_at": now()}, synchronize_session=False)
        db.session.commit()
        return "", 204

    return bp
