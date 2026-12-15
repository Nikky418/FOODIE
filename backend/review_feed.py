from flask import jsonify
from sqlalchemy import func
from sqlalchemy.orm import joinedload

from models import iso


def review_feed(query, model):
    average, count = query.with_entities(func.avg(model.rating), func.count(model.id)).one()
    rows = (
        query.options(joinedload(model.customer))
        .order_by(model.created_at.desc(), model.id.desc())
        .all()
    )
    return jsonify({
        "average": round(float(average), 1) if count else None,
        "count": count,
        "reviews": [{
            "id": review.id,
            "customer": review.customer.name,
            "order": f"#FO{review.order_id}",
            "rating": review.rating,
            "comment": review.comment or "",
            "created_at": iso(review.created_at),
        } for review in rows],
    })
