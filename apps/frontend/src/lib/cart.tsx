import { createContext, useContext, useState, type ReactNode } from 'react';
import type { MenuItem, Restaurant } from '../types';

interface Line { item: MenuItem; quantity: number }
interface CartCtx {
  restaurant: Restaurant | null;
  lines: Line[];
  count: number;
  subtotalPaise: number;
  add(restaurant: Restaurant, item: MenuItem): void;
  setQty(itemId: string, quantity: number): void;
  clear(): void;
}

const Ctx = createContext<CartCtx | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  const add = (r: Restaurant, item: MenuItem) => {
    if (restaurant && restaurant.id !== r.id && lines.length > 0) {
      if (!window.confirm(`Your cart has items from ${restaurant.name}. Replace it?`)) return;
      setLines([]);
    }
    setRestaurant(r);
    setLines((prev) => {
      const found = prev.find((l) => l.item.id === item.id);
      if (found) return prev.map((l) => (l.item.id === item.id ? { ...l, quantity: Math.min(l.quantity + 1, 20) } : l));
      return [...prev, { item, quantity: 1 }];
    });
  };

  const setQty = (itemId: string, quantity: number) =>
    setLines((prev) => (quantity <= 0 ? prev.filter((l) => l.item.id !== itemId) : prev.map((l) => (l.item.id === itemId ? { ...l, quantity: Math.min(quantity, 20) } : l))));

  const clear = () => {
    setLines([]);
    setRestaurant(null);
  };

  const value: CartCtx = {
    restaurant,
    lines,
    count: lines.reduce((s, l) => s + l.quantity, 0),
    subtotalPaise: lines.reduce((s, l) => s + l.quantity * l.item.pricePaise, 0), // display only; server recomputes
    add,
    setQty,
    clear,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCart must be used inside CartProvider');
  return c;
}