from dataclasses import dataclass, field


@dataclass
class Item:
    name: str
    unit_price: float
    qty: int = 1

    def line_total(self):
        return self.unit_price * self.qty


@dataclass
class Cart:
    items: list = field(default_factory=list)
    discount_code: str | None = None

    def add(self, name, unit_price, qty=1):
        if qty <= 0:
            raise ValueError("qty must be positive")
        self.items.append(Item(name, unit_price, qty))

    def subtotal(self):
        return round(sum(i.line_total() for i in self.items), 2)
