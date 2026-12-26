/**
 * Motion primitives. One IntersectionObserver for the whole page, so adding a
 * reveal costs nothing, and everything stops when the visitor asks for less
 * motion. Only transform and opacity are animated, which keeps work off the
 * main thread.
 */
import { useEffect, useRef, useState } from "react";

export const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

let io: IntersectionObserver | null = null;
const marks = new WeakMap<Element, () => void>();

function observer() {
  if (io) return io;
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        marks.get(e.target)?.();
        io!.unobserve(e.target);
        marks.delete(e.target);
      }
    },
    { rootMargin: "0px 0px -12% 0px", threshold: 0.08 },
  );
  return io;
}

/**
 * Adds `is-in` to the element the first time it scrolls into view. The CSS does
 * the rest, so nothing animates in JavaScript. Elements already on screen at
 * load are revealed on the next frame, which keeps the first paint stable.
 */
export function useReveal<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reducedMotion() || typeof IntersectionObserver === "undefined") { el.classList.add("is-in"); return; }
    // Content is visible in the markup; only once JS is running do we hide it to
    // animate it in. Without JS, or if anything throws, nothing is ever hidden.
    el.classList.add("armed");
    const show = () => el.classList.add("is-in");
    marks.set(el, show);
    observer().observe(el);
    return () => { observer().unobserve(el); marks.delete(el); };
  }, []);
  return ref;
}

/** Counts up to `value` once visible. Returns the number to render. */
export function useCountUp(value: number, ms = 900) {
  const [n, setN] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reducedMotion()) { setN(value); return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setN(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return n;
}

/** Types through a list of words, pausing on each. Used under the search box. */
export function useTypewriter(words: string[], { type = 85, hold = 1600, erase = 40 } = {}) {
  const [text, setText] = useState(words[0] ?? "");
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (reducedMotion() || words.length < 2) { setText(words[0] ?? ""); setDone(true); return; }
    let i = 0, j = words[0].length, dir: 1 | -1 = -1, timer = 0;
    const step = () => {
      const w = words[i];
      j += dir;
      setText(w.slice(0, j));
      let wait = dir === 1 ? type : erase;
      if (dir === 1 && j >= w.length) { dir = -1; wait = hold; }
      else if (dir === -1 && j <= 0) { dir = 1; i = (i + 1) % words.length; wait = 240; }
      timer = window.setTimeout(step, wait);
    };
    timer = window.setTimeout(step, hold);
    return () => clearTimeout(timer);
  }, [words, type, hold, erase]);
  return { text, done };
}
