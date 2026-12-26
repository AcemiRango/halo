// Sets the theme before first paint, so there is no flash of the wrong one.
try {
  var t = localStorage.getItem("halo-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", t);
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", t === "dark" ? "#080A0F" : "#F3F5F9");
} catch (e) {}
