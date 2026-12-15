import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bonus import bonus_for_delivery, bonus_summary


def test_cycle_totals():
    totals = {n: bonus_summary(n)["bonus_earnings"] for n in (0, 4, 5, 9, 10, 14, 15, 16, 20, 25, 30)}
    assert totals == {0: 0, 4: 0, 5: 50, 9: 50, 10: 80, 14: 80, 15: 110, 16: 110,
                      20: 160, 25: 190, 30: 220}


def test_payout_per_fifth_order():
    paid = [bonus_for_delivery(n) for n in range(1, 21)]
    assert paid[4] == 50 and paid[9] == 30 and paid[14] == 30 and paid[19] == 50
    assert sum(1 for p in paid if p) == 4


def test_progress_text_numbers():
    s = bonus_summary(7)
    assert s["next_bonus"] == 30 and s["orders_to_bonus"] == 3
    s = bonus_summary(15)
    assert s["next_bonus"] == 50 and s["orders_to_bonus"] == 5
