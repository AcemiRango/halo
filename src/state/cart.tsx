import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CartItem } from "../core/types";
import { MAX_YEARS, full, type Tld } from "../lib/names";

interface CartCtx {
  items: CartItem[];
  open: boolean;
  setOpen(v: boolean): void;
  has(label: string, tld: Tld): boolean;
  add(label: string, tld: Tld): void;
  addMany(list: { label: string; tld: Tld }[]): void;
  remove(label: string, tld: Tld): void;
  setYears(label: string, tld: Tld, years: number): void;
  setAllYears(years: number): void;
  clear(): void;
}

const Ctx = createContext<CartCtx | null>(null);
const KEY = "halo-cart";

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
  });
  const [open, setOpen] = useState(false);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* ignore */ } }, [items]);

  const same = (a: CartItem, label: string, tld: Tld) => a.label === label && a.tld === tld;
  const has = useCallback((label: string, tld: Tld) => items.some((i) => same(i, label, tld)), [items]);
  const add = useCallback((label: string, tld: Tld) => {
    setItems((xs) => (xs.some((i) => same(i, label, tld)) ? xs : [...xs, { label, tld, years: xs[0]?.years ?? 1 }]));
  }, []);
  const addMany = useCallback((list: { label: string; tld: Tld }[]) => {
    setItems((xs) => {
      const out = [...xs];
      list.forEach(({ label, tld }) => { if (!out.some((i) => same(i, label, tld))) out.push({ label, tld, years: xs[0]?.years ?? 1 }); });
      return out;
    });
  }, []);
  const remove = useCallback((label: string, tld: Tld) => setItems((xs) => xs.filter((i) => !same(i, label, tld))), []);
  const clamp = (y: number) => Math.max(1, Math.min(MAX_YEARS, y));
  const setYears = useCallback((label: string, tld: Tld, years: number) =>
    setItems((xs) => xs.map((i) => (same(i, label, tld) ? { ...i, years: clamp(years) } : i))), []);
  const setAllYears = useCallback((years: number) => setItems((xs) => xs.map((i) => ({ ...i, years: clamp(years) }))), []);
  const clear = useCallback(() => setItems([]), []);

  const value = useMemo(() => ({ items, open, setOpen, has, add, addMany, remove, setYears, setAllYears, clear }),
    [items, open, has, add, addMany, remove, setYears, setAllYears, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCart must be used inside CartProvider");
  return v;
}

export const cartName = (i: CartItem) => full(i.label, i.tld);
