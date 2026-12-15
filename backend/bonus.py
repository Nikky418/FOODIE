"""Rider loyalty bonus.

Every 5 completed deliveries the rider earns a bonus. The bonus grows in a
15-delivery cycle and then starts again from the beginning:

    deliveries   1-5   -> +Rs 50   (bonus so far in the cycle: Rs 50)
    deliveries   6-10  -> +Rs 30   (bonus so far in the cycle: Rs 80)
    deliveries  11-15  -> +Rs 30   (bonus so far in the cycle: Rs 110)
    delivery    16     -> cycle restarts, next bonus is Rs 50 again

Change BONUS_STEPS / ORDERS_PER_STEP to change the plan. Nothing else needs to
be edited: the rider dashboard reads every number from the API.
"""

BONUS_STEPS = (50, 30, 30)      # rupees paid at the 5th, 10th and 15th delivery of each cycle
ORDERS_PER_STEP = 5
CYCLE_ORDERS = ORDERS_PER_STEP * len(BONUS_STEPS)     # 15
CYCLE_TOTAL = sum(BONUS_STEPS)                        # 110


def bonus_summary(deliveries):
    """Everything the rider dashboard needs, for a rider with `deliveries` completed orders."""
    deliveries = max(0, int(deliveries or 0))
    full_cycles, in_cycle = divmod(deliveries, CYCLE_ORDERS)
    reached = in_cycle // ORDERS_PER_STEP                       # milestones already paid in this cycle
    total = full_cycles * CYCLE_TOTAL + sum(BONUS_STEPS[:reached])
    return {
        "bonus_earnings": total,
        "next_bonus": BONUS_STEPS[reached],
        "orders_to_bonus": ORDERS_PER_STEP - (in_cycle % ORDERS_PER_STEP),
        "cycle_bonus_so_far": sum(BONUS_STEPS[:reached]),
        "cycle_progress": in_cycle,
        "cycle_orders": CYCLE_ORDERS,
        "bonus_steps": list(BONUS_STEPS),
    }


def bonus_for_delivery(deliveries):
    """Bonus earned by the delivery that just made the count `deliveries`; 0 if it is not a 5th order."""
    if deliveries <= 0 or deliveries % ORDERS_PER_STEP:
        return 0
    return BONUS_STEPS[(deliveries // ORDERS_PER_STEP - 1) % len(BONUS_STEPS)]
