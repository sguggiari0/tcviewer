// Inventory manager - TypeScript sample
interface Item {
  name: string;
  qty: number;
  rarity?: "common" | "rare" | "epic";
}

export class Inventory<T extends Item = Item> {
  private items = new Map<string, T>();

  add(item: T): void {
    const existing = this.items.get(item.name);
    if (existing) existing.qty += item.qty;
    else this.items.set(item.name, { ...item });
  }

  get total(): number {
    return [...this.items.values()].reduce((sum, i) => sum + i.qty, 0);
  }
}

const inv = new Inventory();
inv.add({ name: "sword", qty: 1, rarity: "epic" });
console.log(`Total items: ${inv.total}`);
