// Inventory manager - JavaScript sample
export class Inventory {
  #items = new Map();

  add(name, qty = 1) {
    const current = this.#items.get(name) ?? 0;
    this.#items.set(name, current + qty);
    return this;
  }

  remove(name, qty = 1) {
    const current = this.#items.get(name) ?? 0;
    if (current < qty) throw new Error(`Not enough ${name}`);
    this.#items.set(name, current - qty);
  }

  toJSON() {
    return Object.fromEntries(this.#items);
  }
}

const inv = new Inventory().add("sword", 2).add("potion", 5);
console.log(JSON.stringify(inv, null, 2));
