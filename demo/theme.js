// Theme of the page: the one chosen with the switch, or the one of the system. Loaded in the head, before the first paint.
{
  const KEY = "live-pages-theme", root = document.documentElement;
  const dark = matchMedia("(prefers-color-scheme: dark)"), forced = matchMedia("(forced-colors: active)");
  const system = () => (dark.matches ? "dark" : "light");
  let chosen = null;
  const stored = (key) => { try { return localStorage.getItem(key); } catch { return key === KEY ? chosen : null; } };
  const show = (theme) => {
    if (root.dataset.theme === theme) return;
    root.dataset.theme = theme;
    dispatchEvent(new Event("theme"));
  };
  // With forced colours the page keeps the palette of the system.
  const apply = () => show((!forced.matches && stored(KEY)) || system());
  window.setTheme = (theme) => {
    chosen = theme === system() ? null : theme;
    try { chosen ? localStorage.setItem(KEY, chosen) : localStorage.removeItem(KEY); } catch { /* It lasts as long as the page. */ }
    show(theme);
  };
  apply();
  dark.addEventListener("change", apply);
  forced.addEventListener("change", apply);
  addEventListener("storage", apply);
  addEventListener("pageshow", (event) => event.persisted && apply());

  // Browsers that cannot hold the first paint for a module would show the page in English before its Spanish texts.
  const language = new URLSearchParams(location.search).get("lang") ?? stored("live-pages-language") ?? navigator.language ?? "";
  if (language.startsWith("es") && !document.createElement("script").blocking?.supports?.("render")) {
    root.classList.add("waiting");
    setTimeout(() => root.classList.remove("waiting"), 2000);
  }
}
