// Inventory manager - Java sample
import java.util.HashMap;
import java.util.Map;

public class Inventory {
    private final Map<String, Integer> items = new HashMap<>();

    public void add(String name, int qty) {
        items.merge(name, qty, Integer::sum);
    }

    public int total() {
        return items.values().stream().mapToInt(Integer::intValue).sum();
    }

    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.add("sword", 2);
        inv.add("potion", 5);
        System.out.println("Total: " + inv.total());
    }
}
