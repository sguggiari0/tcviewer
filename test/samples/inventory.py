#!/usr/bin/env python3
"""Inventory report: reads stock levels from CSV and prints what to reorder."""
from __future__ import annotations

import csv
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterator

REORDER_FACTOR = 1.5
DEFAULT_PATH = Path("stock.csv")


@dataclass
class Item:
    sku: str
    name: str
    quantity: int = 0
    reorder_level: int = 10
    tags: list[str] = field(default_factory=list)

    @property
    def needs_reorder(self) -> bool:
        return self.quantity < self.reorder_level

    def order_size(self) -> int:
        # Order enough to get comfortably above the reorder level.
        return max(0, round(self.reorder_level * REORDER_FACTOR) - self.quantity)


class Inventory:
    def __init__(self, items: list[Item] | None = None):
        self._items = {item.sku: item for item in items or []}

    def __len__(self) -> int:
        return len(self._items)

    def __iter__(self) -> Iterator[Item]:
        yield from sorted(self._items.values(), key=lambda item: item.name.lower())

    @classmethod
    def load(cls, path: Path) -> "Inventory":
        with path.open(newline="", encoding="utf-8") as f:
            rows = csv.DictReader(f)
            return cls([
                Item(row["sku"], row["name"], int(row["quantity"]), int(row.get("reorder_level") or 10))
                for row in rows
            ])

    def to_reorder(self) -> list[Item]:
        return [item for item in self if item.needs_reorder]


def main(argv: list[str]) -> int:
    path = Path(argv[1]) if len(argv) > 1 else DEFAULT_PATH
    try:
        inventory = Inventory.load(path)
    except FileNotFoundError:
        print(f"error: {path} not found", file=sys.stderr)
        return 1

    low = inventory.to_reorder()
    print(f"{len(inventory)} items, {len(low)} below reorder level\n")
    for item in low:
        print(f"  {item.sku:<10} {item.name:<30} order {item.order_size():>4}")
    return 0 if not low else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
