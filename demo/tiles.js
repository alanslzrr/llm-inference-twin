import { onLanguage, t, translate } from "./language.js";

/** Row of figures: [label, value, unit?, alarm?]. A boolean alarm adds a status mark. */
export function tiles(host, rows) {
  host.replaceChildren(...rows.map(([label, value, unit, alarm]) => {
    const box = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
    box.className = "tile";
    dt.textContent = label;
    dd.textContent = value;
    if (alarm !== undefined) dd.className = `status${alarm ? " alarm" : ""}`;
    if (unit) dd.append(" ", Object.assign(document.createElement("small"), { textContent: unit }));
    box.append(dt, dd);
    return box;
  }));
}

/** Row of radio buttons from [value, text or icon, name?]. `set(null)` leaves none selected. */
export function segmented(id, options, change) {
  const host = document.getElementById(id);
  const inputs = options.map(([value, text, name]) => {
    const label = document.createElement("label"), input = document.createElement("input");
    Object.assign(input, { type: "radio", name: id, value, autocomplete: "off" });
    input.addEventListener("change", () => change(value));
    if (name) { input.setAttribute("aria-label", name); label.title = name; }
    label.append(input, text);
    host.append(label);
    return input;
  });
  translate(host);
  return Object.assign(() => inputs.find((input) => input.checked)?.value, {
    set(value) { for (const input of inputs) input.checked = input.value === String(value); },
  });
}

const buttons = new Set();
const name = (button) => { button.textContent = t(button.hasAttribute("data-playing") ? "Pause" : "Play"); };
onLanguage(() => buttons.forEach(name));

export function playing(button, active) {
  button.toggleAttribute("data-playing", active);
  buttons.add(button);
  name(button);
}

/** Play button that advances a slider and stops at its end. */
export function player(button, slider, last, step, draw) {
  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; playing(button, false); };
  button.addEventListener("click", () => {
    if (timer) return stop();
    if (slider() >= last()) slider.set(0);
    playing(button, true);
    timer = setInterval(() => {
      slider.set(Math.min(last(), slider() + step()));
      draw();
      if (slider() >= last()) stop();
    }, 60);
  });
  return stop;
}
