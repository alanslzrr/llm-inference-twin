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

/** Row of radio buttons from [value, text] pairs. `set(null)` leaves none selected. */
export function segmented(id, options, change) {
  const inputs = options.map(([value, text]) => {
    const label = document.createElement("label"), input = document.createElement("input");
    Object.assign(input, { type: "radio", name: id, value });
    input.addEventListener("change", () => change(value));
    label.append(input, text);
    document.getElementById(id).append(label);
    return input;
  });
  return Object.assign(() => inputs.find((input) => input.checked)?.value, {
    set(value) { for (const input of inputs) input.checked = input.value === String(value); },
  });
}

export function playing(button, active) {
  button.textContent = active ? "Pause" : "Play";
  button.toggleAttribute("data-playing", active);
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
