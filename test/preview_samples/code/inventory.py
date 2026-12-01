"""Simple inventory manager - Python sample."""
from dataclasses import dataclass, field


@dataclass
class Item:
    name: str
    qty: int = 0
    tags: list[str] = field(default_factory=list)


class Inventory:
    def __init__(self) -> None:
        self._items: dict[str, Item] = {}

    def add(self, name: str, qty: int = 1) -> None:
        item = self._items.setdefault(name, Item(name))
        item.qty += qty

    def remove(self, name: str, qty: int = 1) -> bool:
        item = self._items.get(name)
        if not item or item.qty < qty:
            return False
        item.qty -= qty
        return True

    def __repr__(self) -> str:
        return f"Inventory({len(self._items)} items)"


if __name__ == "__main__":
    inv = Inventory()
    inv.add("sword", 2)
    inv.add("potion", 5)
    print(inv, inv.remove("potion", 3))
