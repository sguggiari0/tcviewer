// Inventory manager - Rust sample
use std::collections::HashMap;

#[derive(Debug, Default)]
struct Inventory {
    items: HashMap<String, u32>,
}

impl Inventory {
    fn add(&mut self, name: &str, qty: u32) {
        *self.items.entry(name.to_string()).or_insert(0) += qty;
    }

    fn total(&self) -> u32 {
        self.items.values().sum()
    }
}

fn main() {
    let mut inv = Inventory::default();
    inv.add("sword", 2);
    inv.add("potion", 5);
    println!("{:?} total={}", inv, inv.total());
}
