"""Rider delivery bonus - a repeating 15-delivery cycle.

    5th  delivery of the cycle -> Rs 50
    10th delivery of the cycle -> Rs 80   (50 + 30)
    15th delivery of the cycle -> Rs 110  (80 + 30)
    16th delivery starts the cycle again (Rs 50 at delivery 20, 80 at 25, 110 at 30 ...)

The bonus is worked out from the number of delivered orders, so nothing extra is stored and it can't drift.
"""
EVERY = 5
CYCLE = (50, 80, 110)


def milestone_amount(k):
    """Bonus paid at the k-th milestone (k = 1 for the 5th delivery, 2 for the 10th ...)."""
    return CYCLE[(k - 1) % len(CYCLE)]


def bonus_summary(deliveries):
    done = deliveries // EVERY
    return {
        "bonus_earnings": sum(milestone_amount(k) for k in range(1, done + 1)),
        "bonus_count": done,
        "next_bonus": milestone_amount(done + 1),
        "orders_to_bonus": EVERY - deliveries % EVERY,
        "bonus_progress": deliveries % EVERY,
        "bonus_every": EVERY,
        "bonus_cycle": list(CYCLE),
    }
