import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from cart import Cart, total  # noqa: E402
from cart.discounts import discount_amount  # noqa: E402


def make_cart():
    c = Cart()
    c.add("Sensor kit", 240.0, 1)
    c.add("Cable set", 32.0, 2)
    return c  # subtotal 304


class CartBasics(unittest.TestCase):
    def test_subtotal(self):
        self.assertEqual(make_cart().subtotal(), 304)

    def test_shipping_added_below_threshold(self):
        self.assertEqual(total(make_cart()), 334)

    def test_free_shipping_from_500(self):
        c = Cart()
        c.add("Dev board", 500.0)
        self.assertEqual(total(c), 500)

    def test_qty_must_be_positive(self):
        with self.assertRaises(ValueError):
            Cart().add("x", 1.0, 0)


class Discounts(unittest.TestCase):
    def test_percent_code(self):
        self.assertEqual(discount_amount("WELCOME10", 304), 30.4)

    def test_fixed_code(self):
        self.assertEqual(discount_amount("SAVE50", 304), 50)

    def test_never_more_than_subtotal(self):
        self.assertEqual(discount_amount("SAVE50", 20), 20)

    def test_codes_are_case_insensitive(self):
        self.assertEqual(discount_amount("student20", 100), 20)

    def test_unknown_code_rejected(self):
        with self.assertRaises(ValueError):
            Cart().apply_code("FREEMONEY")

    def test_total_with_code(self):
        c = make_cart()
        c.apply_code("WELCOME10")
        # 304 - 30.4 = 273.6, plus 30 shipping
        self.assertEqual(total(c), 303.6)

    def test_shipping_uses_discounted_amount(self):
        c = Cart()
        c.add("Dev board", 520.0)
        c.apply_code("SAVE50")
        # 520 - 50 = 470 is below 500, so shipping applies
        self.assertEqual(total(c), 500)


if __name__ == "__main__":
    unittest.main()
