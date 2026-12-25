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

/** Play button that advances a slider and stops at its end. */
export function player(button, slider, last, step, draw) {
  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; button.textContent = "Play"; };
  button.addEventListener("click", () => {
    if (timer) return stop();
    if (slider() >= last()) slider.set(0);
    button.textContent = "Pause";
    timer = setInterval(() => {
      slider.set(Math.min(last(), slider() + step()));
      draw();
      if (slider() >= last()) stop();
    }, 60);
  });
  return stop;
}
