// Small SVG line chart with bands, reference lines, a crosshair and a table view.
import { number, onLanguage, t } from "./language.js";

const NS = "http://www.w3.org/2000/svg";

function node(name, attributes = {}, parent, text) {
  const element = document.createElementNS(NS, name);
  for (const key in attributes) element.setAttribute(key, attributes[key]);
  if (text !== undefined) element.textContent = text;
  if (parent) parent.append(element);
  return element;
}

function html(name, className, text) {
  const element = document.createElement(name);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function ticks(low, high, count = 5) {
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw);
  const values = [];
  for (let v = Math.ceil(low / step - 1e-9) * step; v <= high + step * 1e-6; v += step) values.push(Number(v.toPrecision(12)));
  return values;
}

const isNumber = (v) => v !== null && v !== undefined && Number.isFinite(v);

/**
 * spec: { x: number[], xLabel, yLabel, yDomain?, height?, format?, xFormat?, xTick?,
 *         series: [{ name, color, y, dash?, dots? }], bands: [{ name?, color, low, high }],
 *         stack?: [{ name, color, y }], refs: [{ y, label }], events: [{ x, label, row?, side? }],
 *         shade: [{ from, to, label }], legend? }
 * Lines are named at their end, and in a legend when the chart is narrow.
 */
export function chart(host, spec) {
  const focus = host._focus;
  host.classList.add("chart");
  host.replaceChildren();
  const width = Math.max(240, host.clientWidth || 640);
  const height = spec.height || 260;
  const { x } = spec;
  const series = spec.series || [];
  const bands = spec.bands || [];
  const stack = spec.stack || [];
  const refs = spec.refs || [];
  const minus = (text) => String(text).replace("-", "−");
  const format = (v) => minus((spec.format || ((n) => number(n, 1)))(v));
  const xFormat = spec.xFormat || ((v) => number(v, 1));

  let domain = spec.yDomain;
  if (!domain) {
    const all = [...series.flatMap((s) => s.y), ...bands.flatMap((b) => [...b.low, ...b.high]), ...refs.map((r) => r.y)].filter(isNumber);
    const low = Math.min(...all), high = Math.max(...all), pad = (high - low) * 0.06 || 1;
    domain = [low >= 0 && low - pad < 0 ? 0 : low - pad, high + pad];
  }
  const named = [
    ...series.map((s) => [s.dots ? "dot" : s.dash ? "dash" : "", s]),
    ...bands.filter((b) => b.name).map((b) => ["area", b]),
    ...stack.map((s) => ["area", s]),
    ...refs.map((r) => ["dash", { name: r.label, color: "var(--ink-2)", ref: r.y }]),
  ];
  const direct = width >= 460 && !stack.length && named.length > 1;
  const longest = Math.max(...named.map(([, { name }]) => name.length));
  const margin = { top: 26, right: direct ? 16 + 6.4 * longest : 14, bottom: 40, left: 46 };
  const xDomain = spec.xDomain || [x[0], x[x.length - 1]];
  const px = (v) => margin.left + ((v - xDomain[0]) / (xDomain[1] - xDomain[0])) * (width - margin.left - margin.right);
  const py = (v) => height - margin.bottom - ((v - domain[0]) / (domain[1] - domain[0])) * (height - margin.top - margin.bottom);

  if (named.length > 1 && !direct && spec.legend !== false) {
    const legend = html("ul", "legend");
    for (const [kind, item] of named) {
      const li = html("li"), key = html("i", kind);
      if (kind === "area" || kind === "dot") key.style.background = item.color; else key.style.borderColor = item.color;
      if (kind === "area" && !stack.includes(item)) key.style.opacity = 0.35;
      li.append(key, item.name);
      legend.append(li);
    }
    host.append(legend);
  }

  const svg = node("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", tabindex: 0, "aria-label": spec.title || spec.yLabel });
  host.append(svg);
  const clipId = `clip-${Math.random().toString(36).slice(2)}`;
  node("rect", { x: margin.left, y: margin.top - 4, width: width - margin.left - margin.right, height: height - margin.top - margin.bottom + 4 },
    node("clipPath", { id: clipId }, node("defs", {}, svg)));

  for (const v of ticks(domain[0], domain[1], 4)) {
    node("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "var(--grid)" }, svg);
    node("text", { x: margin.left - 8, y: py(v) + 4, "text-anchor": "end" }, svg, minus(number(Number(v.toPrecision(6)))));
  }
  for (const v of ticks(xDomain[0], xDomain[1], width < 480 ? 4 : 7)) {
    node("text", { x: px(v), y: height - margin.bottom + 18, "text-anchor": "middle" }, svg, (spec.xTick || number)(Number(v.toPrecision(6))));
  }
  node("text", { x: width - margin.right, y: height - 4, "text-anchor": "end" }, svg, spec.xLabel);
  node("text", { x: 0, y: 10 }, svg, spec.yLabel);

  const plot = node("g", { "clip-path": `url(#${clipId})` }, svg);
  for (const s of spec.shade || []) {
    node("rect", { x: px(s.from), y: margin.top, width: Math.max(0, px(s.to) - px(s.from)), height: height - margin.top - margin.bottom, fill: "var(--grid)", opacity: 0.75 }, plot);
    if (s.label) node("text", { x: px(s.from) + 6, y: margin.top + 14 }, plot, s.label);
  }
  const area = (low, high, color, opacity) => {
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        const up = run.map((i) => `${px(x[i]).toFixed(1)},${py(high[i]).toFixed(1)}`);
        const down = run.toReversed().map((i) => `${px(x[i]).toFixed(1)},${py(low[i]).toFixed(1)}`);
        node("path", { d: `M${[...up, ...down].join("L")}Z`, fill: color, opacity }, plot);
      }
      run = [];
    };
    x.forEach((_, i) => (isNumber(low[i]) && isNumber(high[i]) ? run.push(i) : flush()));
    flush();
  };
  for (const b of bands) area(b.low, b.high, b.color, 0.16);
  if (stack.length) {
    let base = x.map(() => 0);
    for (const s of stack) {
      const top = base.map((v, i) => v + s.y[i]);
      area(base, top, s.color, 0.9);
      base = top;
    }
  }
  for (const s of series) {
    let d = "", pen = false;
    s.y.forEach((v, i) => {
      if (!isNumber(v)) { pen = false; return; }
      if (s.dots) node("circle", { cx: px(x[i]), cy: py(v), r: 4, fill: s.color, stroke: "var(--surface)", "stroke-width": 2 }, svg);
      d += `${pen ? "L" : "M"}${px(x[i]).toFixed(1)},${py(v).toFixed(1)}`;
      if (!pen && !isNumber(s.y[i + 1])) d += "h0";
      pen = true;
    });
    if (!s.dots) node("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2, "stroke-linejoin": "round", "stroke-linecap": "round", ...(s.dash ? { "stroke-dasharray": "6 4" } : {}) }, plot);
  }
  for (const r of refs) {
    node("line", { x1: margin.left, x2: width - margin.right, y1: py(r.y), y2: py(r.y), stroke: "var(--ink-2)", "stroke-width": 1.5, "stroke-dasharray": "6 4" }, plot);
  }
  for (const e of spec.events || []) {
    node("line", { x1: px(e.x), x2: px(e.x), y1: margin.top + (e.row || 0) * 16, y2: height - margin.bottom, stroke: e.color || "var(--ink)", "stroke-width": 1.5 }, plot);
    const left = e.side ? e.side === "left" : px(e.x) > Math.min(width * 0.68, width - margin.right - 6.4 * e.label.length);
    node("text", { x: px(e.x) + (left ? -6 : 6), y: margin.top + 10 + (e.row || 0) * 16, "text-anchor": left ? "end" : "start", class: "ref-label" }, svg, e.label);
  }

  if (direct) {
    const inside = (v) => isNumber(v) && v >= domain[0] && v <= domain[1];
    const labels = named.flatMap(([kind, item]) => {
      if (item.ref !== undefined) return [{ item, x: width - margin.right + 8, y: py(item.ref) }];
      const values = kind === "area" ? item.high.map((v, i) => (v + item.low[i]) / 2) : item.y;
      const visible = values.findLastIndex(inside), last = visible < 0 ? values.findLastIndex(isNumber) : visible;
      return last < 0 ? [] : [{ item, x: px(x[last]) + 8, y: Math.max(margin.top, Math.min(height - margin.bottom, py(values[last]))) }];
    }).sort((a, b) => a.y - b.y);
    labels.forEach((l, i) => { if (i) l.y = Math.max(l.y, labels[i - 1].y + 15); });
    const over = labels.length ? Math.max(0, labels.at(-1).y - (height - margin.bottom)) : 0;
    for (const { item, x: left, y } of labels) {
      node("text", { x: left, y: y - over + 4, class: "series-label", style: `fill:color-mix(in oklab, ${item.color} 70%, var(--ink))` }, svg, item.name);
    }
  }

  const readable = [...series, ...stack];
  const hair = node("line", { y1: margin.top, y2: height - margin.bottom, stroke: "var(--ink-2)", visibility: "hidden" }, svg);
  const tip = html("div", "tip");
  tip.hidden = true;
  host.append(tip);
  let index = 0;
  const show = (i) => {
    index = Math.max(0, Math.min(x.length - 1, i));
    hair.setAttribute("x1", px(x[index])); hair.setAttribute("x2", px(x[index])); hair.setAttribute("visibility", "visible");
    tip.replaceChildren(html("p", "", `${spec.xLabel}: ${xFormat(x[index])}`));
    for (const s of readable) {
      const row = html("div"), key = html("i");
      key.style.borderColor = s.color;
      row.append(key, html("b", "", isNumber(s.y[index]) ? format(s.y[index]) : "–"), html("span", "", s.name));
      tip.append(row);
    }
    tip.hidden = false;
    const scale = svg.clientWidth / width, at = px(x[index]) * scale;
    tip.style.left = `${at + 14 + tip.offsetWidth > host.clientWidth ? Math.max(0, at - 14 - tip.offsetWidth) : at + 14}px`;
    tip.style.top = `${svg.getBoundingClientRect().top - host.getBoundingClientRect().top + margin.top * scale}px`;
  };
  const hide = () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    const target = xDomain[0] + (((event.clientX - box.left) * width / box.width - margin.left) / (width - margin.left - margin.right)) * (xDomain[1] - xDomain[0]);
    let best = 0;
    x.forEach((v, i) => { if (Math.abs(v - target) < Math.abs(x[best] - target)) best = i; });
    show(best);
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("focus", () => svg.matches(":focus-visible") && show(index));
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) { event.preventDefault(); show(index + step * (event.shiftKey ? 10 : 1)); }
  });

  if (spec.table !== false) {
    const details = html("details");
    details.open = Boolean(focus);
    details.append(html("summary", "", t("Data table")));
    const fill = () => {
      if (details.querySelector("table")) return;
      const scroll = html("div", "scroll"), table = html("table"), head = html("tr");
      head.append(html("th", "", spec.xLabel), ...readable.map((s) => html("th", "", s.name)));
      table.append(head);
      x.forEach((v, i) => {
        const row = html("tr");
        row.append(html("td", "", xFormat(v)), ...readable.map((s) => html("td", "", isNumber(s.y[i]) ? format(s.y[i]) : "–")));
        table.append(row);
      });
      scroll.append(table);
      details.append(scroll);
    };
    if (details.open) fill();
    details.addEventListener("toggle", () => { host._focus = details.open; if (details.open) fill(); });
    host.append(details);
  }
}

/** Redraw when the width of the page changes. */
export function onResize(draw) {
  let last = innerWidth, timer;
  addEventListener("resize", () => {
    if (innerWidth === last) return;
    last = innerWidth;
    clearTimeout(timer);
    timer = setTimeout(draw, 120);
  });
}

/** Connect a range input to the text that shows its value and return a function with its value. */
export function slider(id, draw, format = (v) => v) {
  const input = document.getElementById(id);
  const output = document.querySelector(`[data-value="${id}"]`);
  const update = () => {
    output.textContent = format(input.valueAsNumber);
    input.setAttribute("aria-valuetext", output.textContent);
    input.style.setProperty("--p", (input.value - input.min) / (input.max - input.min || 1));
  };
  input.addEventListener("input", () => { update(); draw(); });
  onLanguage(update);
  update();
  return Object.assign(() => input.valueAsNumber, { set(value) { input.value = value; update(); } });
}

export function bars(host, rows) {
  host.classList.add("bars");
  host.replaceChildren(...rows.map(({ label, share, text, color }) => {
    const row = html("div"), track = html("span"), bar = html("i");
    bar.style.width = `${Math.max(0, Math.min(1, share)) * 100}%`;
    if (color) bar.style.background = color;
    track.append(bar);
    row.append(html("span", "", label), track, html("b", "", text));
    return row;
  }));
}
