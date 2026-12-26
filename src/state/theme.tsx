import { useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "halo-theme";

function systemTheme(): Theme {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Day and night mode. Starts from the system setting and remembers the visitor's choice. */
export function useTheme() {
  const [saved, setSaved] = useState<Theme | null>(() => {
    try { return (localStorage.getItem(KEY) as Theme | null) ?? null; } catch { return null; }
  });
  const [sys, setSys] = useState<Theme>(systemTheme);
  const theme = saved ?? sys;

  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)");
    const f = () => setSys(m.matches ? "dark" : "light");
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#0C0E14" : "#F6F7FB");
  }, [theme]);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setSaved(next);
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  };
  return { theme, toggle };
}
