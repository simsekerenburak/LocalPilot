# shop-cart (demo workspace)

Synthetic sample for LocalPilot. Discount codes are specified in `cart/discounts.py` and `tests/test_cart.py`
but not implemented. Making all tests pass needs changes in three files: `cart/discounts.py`,
`cart/models.py` (`Cart.apply_code`) and `cart/pricing.py` (`total`).
