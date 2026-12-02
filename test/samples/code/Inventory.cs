// Inventory manager - C# sample
using System;
using System.Collections.Generic;
using System.Linq;

namespace Samples
{
    public record Item(string Name, int Qty);

    public class Inventory
    {
        private readonly Dictionary<string, int> _items = new();

        public void Add(string name, int qty = 1) =>
            _items[name] = _items.GetValueOrDefault(name) + qty;

        public int Total => _items.Values.Sum();

        public static void Main()
        {
            var inv = new Inventory();
            inv.Add("sword", 2);
            inv.Add("potion", 5);
            Console.WriteLine($"Total: {inv.Total}");
        }
    }
}
