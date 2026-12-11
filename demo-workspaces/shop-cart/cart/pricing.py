FREE_SHIPPING_FROM = 500
SHIPPING_FEE = 30


def shipping(amount):
    return 0 if amount >= FREE_SHIPPING_FROM else SHIPPING_FEE


def total(cart):
    """Amount to pay: subtotal plus shipping."""
    sub = cart.subtotal()
    return round(sub + shipping(sub), 2)
