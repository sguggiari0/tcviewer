// Inventory manager - C++17 sample
#include <iostream>
#include <string>
#include <unordered_map>

class Inventory {
public:
    void add(const std::string& name, int qty = 1) { items_[name] += qty; }

    bool remove(const std::string& name, int qty = 1) {
        auto it = items_.find(name);
        if (it == items_.end() || it->second < qty) return false;
        it->second -= qty;
        return true;
    }

    int total() const {
        int sum = 0;
        for (const auto& [_, qty] : items_) sum += qty;
        return sum;
    }

private:
    std::unordered_map<std::string, int> items_;
};

int main() {
    Inventory inv;
    inv.add("sword", 2);
    inv.add("potion", 5);
    std::cout << "Total: " << inv.total() << '\n';
}
