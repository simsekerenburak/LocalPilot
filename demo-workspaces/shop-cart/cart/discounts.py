"""Discount codes.

Rules (from the product spec):
- PERCENT codes take a percentage off the subtotal.
- FIXED codes take a fixed amount off the subtotal.
- A discount can never make the subtotal negative.
- Codes are case-insensitive. Unknown codes are rejected with ValueError.
"""

DISCOUNT_CODES = {
    "WELCOME10": ("percent", 10),
    "STUDENT20": ("percent", 20),
    "SAVE50": ("fixed", 50),
}


def discount_amount(code, subtotal):
    """Return how much money the given code takes off this subtotal."""
    raise NotImplementedError("discount codes are not implemented yet")
