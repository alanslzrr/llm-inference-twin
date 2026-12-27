// Language of the page. The source of every text is English; each page registers its Spanish texts by their English one.
const KEY = "live-pages-language";
const root = document.documentElement;
const texts = {
  "Alan Salazar": "Alan Salazar", "Source code": "Código", "Case study": "Caso de estudio", "Site": "Sitio", "Project": "Proyecto",
  "Language": "Idioma", "Theme": "Tema", "Light": "Claro", "Dark": "Oscuro",
  "Play": "Reproducir", "Pause": "Pausar", "Reset": "Restablecer", "Data table": "Tabla de datos", "Method and limits": "Método y límites",
};
const originals = new WeakMap();

const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const known = (value) => ["en", "es"].find((v) => v === value);
const asked = known(new URLSearchParams(location.search).get("lang"));
let language = asked ?? known(stored()) ?? (navigator.language?.startsWith("es") ? "es" : "en");
if (asked) {
  // The address asks once. After that the switch decides.
  keep();
  const address = new URL(location);
  address.searchParams.delete("lang");
  history.replaceState(history.state, "", address);
}

function keep() { try { localStorage.setItem(KEY, language); } catch { /* It lasts as long as the page. */ } }

export const current = () => language;

/** Text in the language of the page, with its {names} replaced by the values. */
export const t = (text, values) => {
  const own = language === "es" ? texts[text] ?? text : text;
  return values ? own.replace(/\{(\w+)\}/g, (_, name) => values[name]) : own;
};

/** Number with a fixed number of decimals, or with thousands separators when they are not given. */
export const number = (value, decimals) => value.toLocaleString(language, decimals === undefined
  ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });

export const percent = (value, decimals = 0) => `${number(value, decimals)}${language === "es" ? "\u00a0%" : "%"}`;

/** Put the texts and labels that are already in the document in the language of the page. */
export function translate(scope = root) {
  root.lang = language;
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, text = originals.get(node) ?? node.data, key = text.trim();
    if (!(key in texts)) continue;
    originals.set(node, text);
    node.data = text.replace(key, () => t(key));
  }
  for (const name of ["aria-label", "title", "alt"]) {
    for (const element of scope.querySelectorAll(`[${name}]`)) {
      const saved = originals.get(element) ?? {}, key = saved[name] ?? element.getAttribute(name);
      if (!(key in texts)) continue;
      originals.set(element, { ...saved, [name]: key });
      element.setAttribute(name, t(key));
    }
  }
  for (const link of document.querySelectorAll('a[href^="https://alansalazar.com"]')) {
    link.href = link.href.replace(/^(https:\/\/alansalazar\.com)(\/es)?/, language === "es" ? "$1/es" : "$1");
  }
}

export function spanish(own) {
  // A sign after a number stays on its line.
  for (const key in own) texts[key] = own[key].replace(/(\d) (?=[%$])/g, "$1\u00a0");
  translate();
  root.classList.remove("waiting");
}

export function setLanguage(value) {
  if (value === language) return;
  language = value;
  keep();
  translate();
  dispatchEvent(new Event("language"));
}

export const onLanguage = (work) => addEventListener("language", work);

addEventListener("pageshow", (event) => event.persisted && setLanguage(known(stored()) ?? language));
addEventListener("storage", () => setLanguage(known(stored()) ?? language));
