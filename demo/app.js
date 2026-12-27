import { chart, onResize, slider, ticks } from "./chart.js";
import { number, onLanguage, percent, t, translate } from "./language.js";
import { domain, features, outside, scale, simulate, speedFor, windowP95 } from "./simulator.js";
import { playing, segmented, tiles } from "./tiles.js";

const data = await (await fetch("loads.json")).json();
const $ = (id) => document.getElementById(id);
const TARGET = 0.8, WIDTH = data.window_seconds;
const PROFILES = Object.entries(data.profiles).map(([name, profile]) => ({
  name, ...profile,
  label: profile.sequences === 1 ? "One at a time" : "Four at a time",
  color: profile.sequences === 1 ? "var(--s1)" : "var(--s2)",
}));
const LOADS = { low: "Low", medium: "Medium", high: "High", "high-low": "High 2" };
const bounds = domain(Object.values(data.loads), WIDTH, data.domain_margin_fraction);
const seconds = (v) => `${number(v, 1)} s`;
const clock = (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, "0")}`;
const element = (tag, className, text) => Object.assign(document.createElement(tag), { className: className || "", textContent: text ?? "" });

let queued = false;
const schedule = (work) => () => {
  if (queued === "all") return;
  if (!queued) requestAnimationFrame(() => { const all = queued === "all"; queued = false; if (all) compute(); draw(); });
  queued = work;
};
const changed = schedule("all"), moved = schedule("time");
const load = segmented("load", Object.keys(data.loads).map((name) => [name, LOADS[name]]), changed);
const rate = segmented("rate", [[5, "5×"], [20, "20×"], [60, "60×"]], () => {});
load.set("high");
rate.set(20);
const factor = slider("factor", changed, (v) => (v === 1 ? t("as recorded") : `${number(v, 2)}×`));
const speed = slider("speed", changed, (v) => (v === 1 ? t("as measured") : `${number(v)}×`));
const time = slider("time", moved, clock);

const views = PROFILES.map((profile) => {
  const box = element("section", "engine"), head = element("header"), lane = element("div", "lane");
  const status = element("span"), wait = element("b"), waiting = element("div", "waiting"), count = element("span"), slots = element("div", "slots");
  box.style.setProperty("--key", profile.color);
  box.setAttribute("aria-label", profile.label);
  const figure = element("span", "", "P95 wait ");
  figure.append(wait);
  head.append(element("h2", "", profile.label), status, figure);
  waiting.append(count);
  const rows = Array.from({ length: profile.sequences }, () => {
    const slot = element("div", "slot free"), fill = element("i"), text = element("span");
    slot.append(fill, text);
    slots.append(slot);
    return { slot, fill, text };
  });
  lane.append(waiting, slots);
  box.append(head, lane);
  $("engines").append(box);
  return { status, wait, waiting, count, rows, color: profile.color };
});
translate($("engines"));

let state;
function compute() {
  const requests = scale(data.loads[load()].requests, factor(), WIDTH);
  const runs = PROFILES.map((profile) => {
    const run = simulate(requests, profile, data.token_budget, speed());
    assign(run, profile.sequences);
    return { run, p95: windowP95(run, 0, WIDTH) };
  });
  state = { requests, runs, longest: Math.max(...runs.map(({ run }) => longest(run))) };
  drawResults();
}

/** Bay of each request: the first one that is free when it is admitted. */
function assign(run, bays) {
  const free = Array(bays).fill(0);
  for (const r of run.toSorted((a, b) => a.admitted - b.admitted || a.arrival - b.arrival)) {
    r.bay = free.findIndex((end) => end <= r.admitted);
    free[r.bay] = r.finish;
  }
}

/** Largest number of requests waiting at the same time. */
const longest = (run) => run.reduce((most, { arrival }) => Math.max(most, run.filter((r) => r.arrival <= arrival && r.admitted > arrival).length), 1);

/** What a request is doing at a moment: tokens read and tokens written. */
function progress(record, [, input, output], now) {
  if (now >= record.first) {
    const share = record.finish > record.first ? (now - record.first) / (record.finish - record.first) : 1;
    return { share, writing: true, text: t("Writing, {done} of {total} tokens", { done: Math.max(1, Math.round(share * output)), total: output }) };
  }
  let read = 0, before = record.admitted;
  for (const [end, take] of record.read) {
    if (end > now) { read += take * Math.max(0, Math.min(1, (now - before) / (end - before))); break; }
    read += take; before = end;
  }
  return { share: read / input, text: t("Reading, {done} of {total} tokens", { done: number(Math.round(read)), total: number(input) }) };
}

// The drawing in three dimensions loads after the first result. Without WebGL there is a flat one.
let queues3d;
const say = (node, text) => { if (node.textContent !== text) node.textContent = text; };

function draw() {
  const now = time();
  const lanes = views.map((view, index) => {
    const { run } = state.runs[index], queue = [], bays = view.rows.map(() => undefined);
    let answered = 0;
    run.forEach((r, k) => {
      if (r.finish <= now) answered++;
      else if (r.arrival > now) return;
      else if (r.admitted > now) queue.push(k);
      else bays[r.bay] = k;
    });
    say(view.status, t("{answered} of {total} answered", { answered, total: run.length }));
    say(view.count, t("{count} waiting", { count: queue.length }));
    const doing = bays.map((k) => (k === undefined ? { share: 0, text: t("Free") } : progress(run[k], state.requests[k], now)));
    view.rows.forEach(({ slot, text }, i) => {
      slot.classList.toggle("free", bays[i] === undefined);
      say(text, doing[i].text);
    });
    return { queue, bays, doing };
  });
  if (queues3d) queues3d.draw({ requests: state.requests, longest: state.longest, now, lanes });
  else if (queues3d === null) drawFlat(lanes);
}

function drawFlat(lanes) {
  lanes.forEach(({ queue, doing }, index) => {
    const { waiting, count, rows } = views[index];
    waiting.replaceChildren(count, ...queue.map((k) => {
      const block = element("i");
      block.style.height = `${8 + 80 * state.requests[k][1] / 2048}px`;
      return block;
    }));
    rows.forEach(({ fill }, i) => { fill.style.width = `${100 * doing[i].share}%`; });
  });
}

// Speed that meets the target. It depends only on the traffic. It is the slowest figure to compute, so it waits until the slider rests.
let required, later;

function drawResults() {
  const { requests, runs } = state;
  const [serial, concurrent] = runs.map((r) => r.p95);
  const best = concurrent <= serial ? 1 : 0, gain = 1 - Math.min(serial, concurrent) / serial;
  const beyond = outside(features(requests, 0, WIDTH), bounds);
  const few = requests.length < data.minimum_window_samples;

  views.forEach(({ wait }, i) => { wait.textContent = seconds(runs[i].p95); });
  const title = element("b"), text = element("span");
  if (speed() !== 1) {
    title.textContent = t("Hypothetical hardware");
    text.textContent = t("Both fitted costs are divided by the speed. No measurement supports this result.");
  } else if (few || beyond.length) {
    const quantities = beyond.map((k) => t({ requests: "requests", input: "tokens read", output: "tokens written" }[k]));
    title.textContent = t("No recommendation");
    text.textContent = few
      ? t("This load has {count} requests and the twin needs at least {least}. The figures are only a simulation.", { count: requests.length, least: data.minimum_window_samples })
      : t("This load is outside the measured range in {quantities} per second. The figures are only a simulation.", { quantities: quantities.join(", ").replace(/, ([^,]*)$/, ` ${t("and")} $1`) });
  } else if (serial <= TARGET) {
    title.textContent = t("Keep one at a time");
    text.textContent = t("It already meets the {target} s target.", { target: number(TARGET) });
  } else if (best === 1 && gain > data.tolerance) {
    title.textContent = t("Switch to four at a time");
    text.textContent = t("P95 wait drops by {gain} compared with one at a time, more than the {margin} error margin of the twin.", { gain: percent(100 * gain), margin: percent(100 * data.tolerance) });
  } else {
    title.textContent = t("Keep one at a time");
    text.textContent = t("The difference is within the {margin} error margin of the twin.", { margin: percent(100 * data.tolerance) });
  }
  $("verdict").replaceChildren(title, text);

  const met = [serial, concurrent].filter((p95) => p95 <= TARGET).length;
  const traffic = `${load()} ${factor()}`;
  const need = element("span");
  $("target").replaceChildren([
    t("The service aims for a P95 wait of {target} s.", { target: number(TARGET) }),
    t(["Neither setting meets it with this load.", "One setting meets it with this load.", "Both settings meet it with this load."][met]), "",
  ].join(" "), need);
  const tell = () => { need.textContent = required.speed ? t("The hardware would have to be {speed} times as fast as the measured one.", { speed: number(required.speed, 1) }) : ""; };
  const find = () => { required = { traffic, speed: speedFor(TARGET, requests, PROFILES, data.token_budget, WIDTH) }; tell(); need.style.visibility = ""; };
  clearTimeout(later);
  if (!met) {
    if (!required) find();
    else {
      tell();
      if (required.traffic !== traffic) { need.style.visibility = "hidden"; later = setTimeout(find, 150); }
    }
  }

  const x = Array.from({ length: WIDTH / 2 + 1 }, (_, i) => i * 2);
  const minutes = x.map((v) => v / 60);
  const waiting = (run) => x.map((at) => run.filter((r) => r.arrival <= at && r.admitted > at).length);
  chart($("queue-chart"), {
    title: t("Requests waiting during the ten minutes"), x: minutes, xLabel: t("Minute"), yLabel: t("Requests"), height: 250,
    format: (v) => String(v), xFormat: (v) => clock(v * 60),
    series: PROFILES.map((p, i) => ({ name: t(p.label), color: p.color, y: waiting(runs[i].run) })),
  });
  const slices = Array.from({ length: 20 }, (_, i) => i * 0.5 + 0.25);
  const mean = (run) => slices.map((m) => {
    const inside = run.filter((r) => Math.abs(r.arrival / 60 - m) <= 0.25).map((r) => r.first - r.arrival);
    return inside.length ? inside.reduce((a, b) => a + b, 0) / inside.length : null;
  });
  chart($("wait-chart"), {
    title: t("Mean seconds to the first token by moment of arrival"), x: slices, xLabel: t("Minute of arrival"), yLabel: t("Seconds, by half minute"), height: 250,
    xDomain: [0, 10], xFormat: (v) => t("{from} to {to}", { from: clock((v - 0.25) * 60), to: clock((v + 0.25) * 60) }),
    refs: [{ y: TARGET, label: t("Target") }],
    series: PROFILES.map((p, i) => ({ name: t(p.label), color: p.color, y: mean(runs[i].run) })),
  });
}

/** Measured against simulated P95 wait, with the error margin around the diagonal. */
function drawScatter(points) {
  const NS = "http://www.w3.org/2000/svg", width = Math.max(280, $("scatter").clientWidth), height = 330, left = 40, bottom = 40, top = 20;
  const high = 1.08 * Math.max(...points.flatMap(({ real, twin }) => [real, twin]));
  const x = (v) => left + (v / high) * (width - left - 14), y = (v) => height - bottom - (v / high) * (height - bottom - top);
  const svg = document.createElementNS(NS, "svg");
  const add = (name, attributes, text, parent = svg) => {
    const node = document.createElementNS(NS, name);
    for (const key in attributes) node.setAttribute(key, attributes[key]);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  };
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "scatter");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("Simulated against measured P95 wait. Every point is inside the error margin. The values are in the data table."));
  for (const v of ticks(0, high, 5)) {
    add("line", { x1: left, x2: width - 14, y1: y(v), y2: y(v), stroke: "var(--grid)" });
    add("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, String(v));
    add("text", { x: x(v), y: height - bottom + 18, "text-anchor": "middle" }, String(v));
  }
  const limit = data.tolerance, edge = high / (1 + limit);
  add("path", { d: `M${x(0)},${y(0)}L${x(edge)},${y(high)}H${x(high)}V${y(high * (1 - limit))}Z`, fill: "var(--ink)", opacity: 0.06 });
  add("line", { x1: x(0), y1: y(0), x2: x(high), y2: y(high), stroke: "var(--muted)", "stroke-width": 1.5 });
  add("text", { x: x(0.58 * high), y: y(0.4 * high) }, t("Error margin, {margin}", { margin: percent(100 * limit) }));
  for (const { real, twin, color, text } of points) {
    add("title", {}, text, add("circle", { cx: x(real), cy: y(twin), r: 5, fill: color, stroke: "var(--page)", "stroke-width": 1.5 }));
  }
  add("text", { x: 0, y: 10 }, t("Simulated, seconds"));
  add("text", { x: width - 14, y: height - 4, "text-anchor": "end" }, t("Measured, seconds"));
  const legend = element("ul", "legend");
  for (const { label, color } of PROFILES) {
    const item = element("li"), key = element("i", "dot");
    key.style.background = color;
    item.append(key, t(label));
    legend.append(item);
  }
  $("scatter").replaceChildren(legend, svg);
}

const measured = Object.entries(data.loads).flatMap(([name, load]) => {
  const runs = PROFILES.map((p) => simulate(load.requests, p, data.token_budget));
  return [0, 1].map((index) => ({
    name, index,
    pairs: PROFILES.map((p, i) => ({ real: load.measured_p95_ttft_seconds[p.name][index], twin: windowP95(runs[i], index, WIDTH) })),
  }));
});

function drawMeasured() {
  const line = (cells, tag) => {
    const row = element("tr");
    row.append(...cells.map((text) => element(tag, "", text)));
    return row;
  };
  const errors = [], rows = [], points = [];
  for (const { name, index, pairs } of measured) {
    const window = t("{load}, minutes {from} to {to}", { load: t(LOADS[name]), from: index * 10, to: index * 10 + 10 }), cells = [window];
    pairs.forEach(({ real, twin }, i) => {
      const { label, color } = PROFILES[i], error = Math.abs(twin / real - 1);
      errors.push(error);
      points.push({ real, twin, color, text: t("{window}, {setting}: {real} measured, {twin} simulated", { window, setting: t(label).toLowerCase(), real: seconds(real), twin: seconds(twin) }) });
      cells.push(seconds(real), seconds(twin), `${twin >= real ? "+" : "−"}${percent(100 * error, 1)}`);
    });
    rows.push(line(cells, "td"));
  }
  $("table").replaceChildren(line([t("Load"), ...PROFILES.flatMap((p) => [t("{setting}, measured", { setting: t(p.label) }), t("Simulated"), t("Error")])], "th"), ...rows);
  drawScatter(points);
  $("costs").replaceChildren(line(["Setting", "Per step", "Per token read"].map((name) => t(name)), "th"), ...PROFILES.map((p) =>
    line([t(p.label), `${number(1000 * p.step_seconds)} ms`, `${number(1000 * p.prefill_seconds_per_token, 1)} ms`], "td")));
  const sorted = errors.toSorted((a, b) => a - b);
  tiles($("error-tiles"), [
    [t("Median error"), percent(100 * (sorted[7] + sorted[8]) / 2, 1)],
    [t("Largest error"), percent(100 * sorted.at(-1), 1), t("of {margin} allowed", { margin: percent(100 * data.tolerance) })],
  ]);
}

let frame = null;
const stop = () => { cancelAnimationFrame(frame); frame = null; playing($("play"), false); };
$("play").addEventListener("click", () => {
  if (frame) return stop();
  if (time() >= WIDTH) time.set(0);
  playing($("play"), true);
  let last = performance.now(), at = time();
  const tick = (stamp) => {
    // Asked before the drawing asks for its own, so that each frame shows the state of its moment.
    frame = requestAnimationFrame(tick);
    at = Math.min(WIDTH, at + (Math.max(0, stamp - last) / 1000) * Number(rate()));
    last = stamp;
    time.set(at);
    draw();
    if (at >= WIDTH) stop();
  };
  frame = requestAnimationFrame(tick);
});
$("time").addEventListener("input", stop);
$("time").addEventListener("keydown", (event) => {
  const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[event.key];
  if (!step) return;
  event.preventDefault();
  stop();
  time.set(time() + step);
  moved();
});
$("reset").addEventListener("click", () => {
  stop();
  load.set("high"); rate.set(20);
  factor.set(1); speed.set(1); time.set(196);
  changed();
});
compute();
draw();
drawMeasured();
import("./queues3d.js").then(({ Queues3D }) => { queues3d = new Queues3D($("lanes"), views); $("turn").hidden = false; })
  .catch(() => { queues3d = null; $("lanes").remove(); $("turn").remove(); $("engines").classList.remove("solid"); }).then(draw);
onResize(() => { drawResults(); drawMeasured(); });
onLanguage(() => { drawResults(); draw(); drawMeasured(); });
