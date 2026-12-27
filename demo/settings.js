// Language and theme switches of the top bar.
import { current, onLanguage, setLanguage } from "./language.js";
import { segmented } from "./tiles.js";

const ICONS = {
  light: '<circle cx="8" cy="8" r="3"/><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3.05 3.05l1.13 1.13M11.82 11.82l1.13 1.13M3.05 12.95l1.13-1.13M11.82 4.18l1.13-1.13"/>',
  dark: '<path d="M13.6 9.7A6 6 0 0 1 6.3 2.4a6 6 0 1 0 7.3 7.3Z"/>',
};
const icon = (name) => {
  const box = document.createElement("template");
  box.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${ICONS[name]}</svg>`;
  return box.content.firstChild;
};

const settings = Object.assign(document.createElement("div"), { className: "settings" });
for (const [id, name] of [["language", "Language"], ["theme", "Theme"]]) {
  const group = Object.assign(document.createElement("div"), { id, className: "segmented" });
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", name);
  settings.append(group);
}
document.querySelector(".top").append(settings);

const language = segmented("language", [["en", "EN", "English"], ["es", "ES", "Español"]], setLanguage);
const theme = segmented("theme", [["light", icon("light"), "Light"], ["dark", icon("dark"), "Dark"]], window.setTheme);
const show = () => { language.set(current()); theme.set(document.documentElement.dataset.theme); };
show();
onLanguage(show);
addEventListener("theme", show);
addEventListener("pageshow", show);
