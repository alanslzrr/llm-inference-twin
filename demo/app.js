import { chart, onResize, slider } from "./chart.js";
import { domain, features, outside, scale, simulate, speedFor, windowP95 } from "./simulator.js";
import { tiles } from "./tiles.js";

const data = await (await fetch("loads.json")).json();
const $ = (id) => document.getElementById(id);
const TARGET = 0.8, WIDTH = data.window_seconds;
const PROFILES = Object.entries(data.profiles).map(([name, profile]) => ({
  name, ...profile,
  label: profile.sequences === 1 ? "One at a time" : "Four at a time",
  color: profile.sequences === 1 ? "var(--s1)" : "var(--s2)",
}));
const LOADS = { low: "Low", medium: "Medium", high: "High", "high-low": "High, then low" };
const bounds = domain(Object.values(data.loads), WIDTH, data.domain_margin_fraction);
const seconds = (v) => `${v.toFixed(1)} s`;
const clock = (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, "0")}`;
const element = (tag, className, text) => Object.assign(document.createElement(tag), { className: className || "", textContent: text ?? "" });

$("load").append(...Object.keys(data.loads).map((name) => new Option(LOADS[name], name)));
$("load").value = "high";

let queued = false;
const schedule = (work) => () => {
  if (queued === "all") return;
  if (!queued) requestAnimationFrame(() => { const all = queued === "all"; queued = false; if (all) compute(); draw(); });
  queued = work;
};
const changed = schedule("all"), moved = schedule("time");
const factor = slider("factor", changed, (v) => (v === 1 ? "as recorded" : `${v.toFixed(2)} times`));
const speed = slider("speed", changed, (v) => (v === 1 ? "as measured" : `${v} times`));
const time = slider("time", moved, clock);

const views = PROFILES.map((profile) => {
  const box = element("section", "engine"), head = element("header"), lane = element("div", "lane");
  const status = element("span"), waiting = element("div", "waiting"), count = element("span"), slots = element("div", "slots");
  box.style.setProperty("--key", profile.color);
  box.setAttribute("aria-label", profile.label);
  head.append(element("b", "", profile.label), status);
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
  return { profile, status, waiting, count, rows };
});

let state;
function compute() {
  const requests = scale(data.loads[$("load").value].requests, factor(), WIDTH);
  const runs = PROFILES.map((profile) => {
    const run = simulate(requests, profile, data.token_budget, speed());
    return { run, p95: windowP95(run, 0, WIDTH) };
  });
  state = { requests, runs };
  drawResults();
}

/** What a request is doing at a moment: tokens read and tokens written. */
function progress(record, [, input, output], now) {
  if (now >= record.first) {
    const share = record.finish > record.first ? (now - record.first) / (record.finish - record.first) : 1;
    return { share, text: `Writing, ${Math.max(1, Math.round(share * output))} of ${output} tokens` };
  }
  let read = 0, before = record.admitted;
  for (const [end, take] of record.read) {
    if (end > now) { read += take * Math.max(0, Math.min(1, (now - before) / (end - before))); break; }
    read += take; before = end;
  }
  return { share: read / input, text: `Reading, ${Math.round(read).toLocaleString("en")} of ${input.toLocaleString("en")} tokens` };
}

function draw() {
  const now = time();
  views.forEach((view, index) => {
    const { run } = state.runs[index];
    const queue = [], active = [];
    let answered = 0;
    run.forEach((r, k) => {
      if (r.finish <= now) answered++;
      else if (r.arrival > now) return;
      else if (r.admitted > now || r.first === 0) queue.push(k);
      else active.push(k);
    });
    active.sort((a, b) => run[a].admitted - run[b].admitted);
    view.status.textContent = `${answered} of ${run.length} answered`;
    view.count.textContent = `${queue.length} waiting`;
    const blocks = queue.map((k) => {
      const block = element("i");
      block.style.height = `${8 + 80 * state.requests[k][1] / 2048}px`;
      return block;
    });
    view.waiting.replaceChildren(view.count, ...blocks);
    view.rows.forEach(({ slot, fill, text }, i) => {
      const k = active[i];
      slot.classList.toggle("free", k === undefined);
      const doing = k === undefined ? { share: 0, text: "Free" } : progress(run[k], state.requests[k], now);
      fill.style.width = `${100 * doing.share}%`;
      text.textContent = doing.text;
    });
  });
}

function drawResults() {
  const { requests, runs } = state;
  const [serial, concurrent] = runs.map((r) => r.p95);
  const best = concurrent <= serial ? 1 : 0, gain = 1 - Math.min(serial, concurrent) / serial;
  const beyond = outside(features(requests, 0, WIDTH), bounds);
  const few = requests.length < data.minimum_window_samples;
  const needed = speedFor(TARGET, requests, PROFILES, data.token_budget, WIDTH);

  const title = element("b"), text = document.createTextNode("");
  if (speed() !== 1) {
    title.textContent = "Hypothetical machine";
    text.data = "Both costs of the simulator are divided by the speed. No measurement supports this result.";
  } else if (few || beyond.length) {
    title.textContent = "The twin would not answer";
    text.data = few
      ? `The window has ${requests.length} requests and the twin asks for ${data.minimum_window_samples}. The figures are only the simulation.`
      : `This load is outside the measured range in ${beyond.map((k) => ({ requests: "requests", input: "tokens read", output: "tokens written" }[k])).join(", ").replace(/, ([^,]*)$/, " and $1")} per second. The figures are only the simulation.`;
  } else if (serial <= TARGET) {
    title.textContent = "Keep one at a time";
    text.data = "It already meets the target.";
  } else if (best === 1 && gain > data.tolerance) {
    title.textContent = "Change to four at a time";
    text.data = `If the service runs one at a time, the change lowers the P95 by ${(100 * gain).toFixed(0)}%, more than the ${100 * data.tolerance}% of error that the twin admits.`;
  } else {
    title.textContent = "Keep one at a time";
    text.data = `The difference does not exceed the ${100 * data.tolerance}% of error that the twin admits.`;
  }
  $("verdict").replaceChildren(title, text);

  tiles($("tiles"), [
    ["P95, one at a time", seconds(serial)],
    ["P95, four at a time", seconds(concurrent)],
    ["Target of the service", "0.8 s", Math.min(serial, concurrent) <= TARGET ? "met" : "not met"],
    ["Speed needed for the target", needed === null ? "–" : needed.toFixed(1), "times the measured one"],
  ]);

  const x = Array.from({ length: WIDTH / 2 + 1 }, (_, i) => i * 2);
  const minutes = x.map((v) => v / 60);
  const waiting = (run) => x.map((t) => run.filter((r) => r.arrival <= t && r.admitted > t).length);
  chart($("queue-chart"), {
    title: "Requests waiting during the ten minutes", x: minutes, xLabel: "Minute", yLabel: "Requests", height: 250,
    format: (v) => String(v), xFormat: (v) => clock(v * 60),
    series: PROFILES.map((p, i) => ({ name: p.label, color: p.color, y: waiting(runs[i].run) })),
  });
  const slices = Array.from({ length: 20 }, (_, i) => i * 0.5 + 0.25);
  const mean = (run) => slices.map((m) => {
    const inside = run.filter((r) => Math.abs(r.arrival / 60 - m) <= 0.25).map((r) => r.first - r.arrival);
    return inside.length ? inside.reduce((a, b) => a + b, 0) / inside.length : null;
  });
  chart($("wait-chart"), {
    title: "Mean seconds to the first token by moment of arrival", x: slices, xLabel: "Minute of arrival", yLabel: "Seconds, mean of each half minute", height: 250,
    xDomain: [0, 10], xFormat: (v) => `${clock((v - 0.25) * 60)} to ${clock((v + 0.25) * 60)}`,
    refs: [{ y: TARGET, label: "" }],
    series: PROFILES.map((p, i) => ({ name: p.label, color: p.color, y: mean(runs[i].run) })),
  });
}

function drawMeasured() {
  const line = (cells, tag) => {
    const row = element("tr");
    row.append(...cells.map((text) => element(tag, "", text)));
    return row;
  };
  const errors = [], rows = [];
  for (const [name, load] of Object.entries(data.loads)) {
    const runs = PROFILES.map((p) => simulate(load.requests, p, data.token_budget));
    for (const index of [0, 1]) {
      const cells = [`${LOADS[name]}, minutes ${index * 10} to ${index * 10 + 10}`];
      PROFILES.forEach((p, i) => {
        const real = load.measured_p95_ttft_seconds[p.name][index], twin = windowP95(runs[i], index, WIDTH);
        errors.push(Math.abs(twin / real - 1));
        cells.push(seconds(real), seconds(twin), `${twin >= real ? "+" : "−"}${(100 * Math.abs(twin / real - 1)).toFixed(1)}%`);
      });
      rows.push(line(cells, "td"));
    }
  }
  $("table").append(line(["Load", ...PROFILES.flatMap((p) => [`${p.label}, measured`, "Simulated", "Error"])], "th"), ...rows);
  const sorted = errors.toSorted((a, b) => a - b);
  tiles($("error-tiles"), [
    ["Windows compared", String(errors.length)],
    ["Median error", `${(100 * (sorted[7] + sorted[8]) / 2).toFixed(1)}%`],
    ["Largest error", `${(100 * sorted.at(-1)).toFixed(1)}%`, `limit ${100 * data.tolerance}%`],
  ]);
}

let playing = null;
const stop = () => { cancelAnimationFrame(playing); playing = null; $("play").textContent = "Play"; };
$("play").addEventListener("click", () => {
  if (playing) return stop();
  if (time() >= WIDTH) time.set(0);
  $("play").textContent = "Pause";
  let last = performance.now(), at = time();
  const tick = (stamp) => {
    at = Math.min(WIDTH, at + (Math.max(0, stamp - last) / 1000) * Number($("rate").value));
    last = stamp;
    time.set(at);
    draw();
    if (at >= WIDTH) return stop();
    playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
});
$("time").addEventListener("input", stop);
$("load").addEventListener("change", changed);
$("reset").addEventListener("click", () => {
  stop();
  $("load").value = "high"; $("rate").value = "20";
  factor.set(1); speed.set(1); time.set(196);
  changed();
});
$("costs").textContent = PROFILES.map((p) => `${p.label}: ${1000 * p.step_seconds} ms per step + ${(1000 * p.prefill_seconds_per_token).toFixed(1)} ms per token read`).join("\n");
$("costs").style.whiteSpace = "pre-line";
compute();
draw();
drawMeasured();
onResize(() => { drawResults(); });
