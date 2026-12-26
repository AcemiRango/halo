import { useCart } from "../state/cart";
import { useRegistry } from "../state/registry";
import { usd } from "../lib/format";
import { Icon } from "./icons";

/** A checkout bar pinned to the bottom of the screen on phones while the cart has names. */
export function CartBar() {
  const cart = useCart();
  const reg = useRegistry();
  if (!cart.items.length || cart.open) return null;
  const q = reg.quote(cart.items);
  return (
    <div className="cartbar" role="region" aria-label="Cart summary">
      <div>
        <b>{cart.items.length} {cart.items.length === 1 ? "name" : "names"}</b>
        <span className="muted tnum"> · {usd(q.total)}</span>
      </div>
      <button className="btn primary" onClick={() => cart.setOpen(true)}>Checkout<Icon name="arrow" size={16} /></button>
    </div>
  );
}
