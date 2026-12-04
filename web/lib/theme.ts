export type Theme = "light" | "dark";

const storageKey = "theme";

/** Runs before the first paint: stored choice first, then the system setting. */
export const themeScript = `try{var t=localStorage.getItem("${storageKey}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`;

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(storageKey, theme);
  } catch {}
}

/** Reveals the new theme with a blurred circle from the top left corner. */
export function changeTheme(theme: Theme, reduced: boolean) {
  const root = document.documentElement;
  if (reduced || typeof document.startViewTransition !== "function") {
    applyTheme(theme);
    return;
  }
  root.dataset.themeMotion = "";
  const transition = document.startViewTransition(() => applyTheme(theme));
  void transition.finished.finally(() => delete root.dataset.themeMotion);
}
