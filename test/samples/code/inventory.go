// Inventory manager - Go sample
package main

import "fmt"

type Inventory struct {
	items map[string]int
}

func NewInventory() *Inventory {
	return &Inventory{items: make(map[string]int)}
}

func (inv *Inventory) Add(name string, qty int) {
	inv.items[name] += qty
}

func main() {
	inv := NewInventory()
	inv.Add("sword", 2)
	inv.Add("potion", 5)
	fmt.Printf("%+v\n", inv.items)
}
