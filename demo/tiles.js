import { onLanguage, t, translate } from "./language.js";

export const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** Calls step(k), with k eased from 0 to 1. Returns a function that stops it. */
export function ease(step, duration = 260) {
  if (calm.matches) { step(1); return () => {}; }
  const start = performance.now();
  let frame;
  const move = (now) => {
    const k = Math.min(1, Math.max(0, now - start) / duration);
    if (k < 1) frame = requestAnimationFrame(move);
    step(1 - (1 - k) ** 3);
  };
  frame = requestAnimationFrame(move);
  return () => cancelAnimationFrame(frame);
}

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
  let chosen, slide;
  // The mark slides to the chosen option from where it is seen, also in the middle of another slide.
  const move = () => {
    const last = chosen;
    chosen = host.querySelector(":checked")?.parentElement;
    if (last === chosen) return;
    const box = ({ offsetLeft: x, offsetWidth: width }) => ({ x, width });
    const k = slide?.effect.getComputedTiming().progress ?? 1, part = (name) => slide.from[name] + (slide.to[name] - slide.from[name]) * k;
    const from = last && (k < 1 ? { x: part("x"), width: part("width") } : box(last));
    slide = undefined;
    if (!from || !chosen || calm.matches) return;
    const to = box(chosen), frame = ({ x, width }) => ({ left: `${x - to.x}px`, right: "auto", width: `${width}px` });
    slide = Object.assign(chosen.animate([frame(from), frame(to)], { pseudoElement: "::before", duration: 240, easing: "cubic-bezier(.22, .8, .2, 1)" }), { from, to });
  };
  const inputs = options.map(([value, text, name]) => {
    const label = document.createElement("label"), input = document.createElement("input");
    Object.assign(input, { type: "radio", name: id, value, autocomplete: "off" });
    input.addEventListener("change", () => { move(); change(value); });
    if (name) { input.setAttribute("aria-label", name); label.title = name; }
    label.append(input, text);
    host.append(label);
    return input;
  });
  translate(host);
  return Object.assign(() => inputs.find((input) => input.checked)?.value, {
    set(value) { for (const input of inputs) input.checked = input.value === String(value); move(); },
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
