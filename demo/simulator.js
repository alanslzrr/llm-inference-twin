// Port of backend/twin/calibration_model.py and of the scenario rules in backend/twin/scenarios.py.
// backend/tests/test_demo_page.py runs both versions and compares their results.

/** requests: [arrival seconds, input tokens, output tokens]. Returns one record per request. */
export function simulate(requests, profile, budget, speed = 1) {
  const order = requests.map((_, k) => k).sort((a, b) => requests[a][0] - requests[b][0]);
  const step = profile.step_seconds / speed, prefill = profile.prefill_seconds_per_token / speed;
  const result = requests.map(([arrival]) => ({ arrival, admitted: 0, first: 0, finish: 0, read: [] }));
  const waiting = [];
  let running = [], now = 0, arrived = 0;
  while (arrived < order.length || waiting.length || running.length) {
    while (arrived < order.length && requests[order[arrived]][0] <= now) {
      const k = order[arrived++];
      waiting.push({ k, input: requests[k][1], output: requests[k][2] });
    }
    if (!waiting.length && !running.length) { now = requests[order[arrived]][0]; continue; }
    const decoding = running.filter((r) => r.input === 0), first = [], touched = [];
    let left = budget - decoding.length, chunked = 0;
    const feed = (r) => {
      const take = Math.min(r.input, Math.max(left, 0));
      r.input -= take; left -= take; chunked += take;
      if (take) touched.push([r, take]);
      if (take && r.input === 0) first.push(r);
    };
    // Running prefills continue first; waiting requests are admitted in order of arrival.
    for (const r of running) if (r.input > 0) feed(r);
    while (waiting.length && running.length < profile.sequences && left > 0) {
      const r = waiting.shift();
      result[r.k].admitted = now;
      running.push(r);
      feed(r);
    }
    now += step + prefill * chunked;
    for (const [r, take] of touched) result[r.k].read.push([now, take]);
    for (const r of first) { result[r.k].first = now; r.output -= 1; }
    for (const r of decoding) r.output -= 1;
    running = running.filter((r) => {
      if (r.input !== 0 || r.output > 0) return true;
      result[r.k].finish = now;
      return false;
    });
  }
  return result;
}

export function percentile95(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : null;
}

/** P95 of the seconds to the first token, for the requests that arrive in a window. */
export function windowP95(simulated, index, width) {
  return percentile95(simulated.filter((r) => r.arrival >= index * width && r.arrival < (index + 1) * width).map((r) => r.first - r.arrival));
}

/** The first window of a load whose arrivals come `factor` times faster; the requests are the same. */
export function scale(requests, factor, width) {
  return requests.map(([arrival, input, output]) => [arrival / factor, input, output]).filter(([arrival]) => arrival < width);
}

export function features(requests, index, width) {
  const inside = requests.filter(([arrival]) => arrival >= index * width && arrival < (index + 1) * width);
  const sum = (column) => inside.reduce((total, r) => total + r[column], 0) / width;
  return { requests: inside.length / width, input: sum(1), output: sum(2) };
}

/** Range of the measured windows, with the margin that the twin admits. */
export function domain(loads, width, margin) {
  const points = loads.flatMap((load) => [0, 1].map((index) => features(load.requests, index, width)));
  return Object.fromEntries(Object.keys(points[0]).map((key) => {
    const values = points.map((p) => p[key]), low = Math.min(...values), high = Math.max(...values);
    const slack = margin * Math.max(high - low, Math.abs(low) * 0.1, 1e-6);
    return [key, [low - slack, high + slack]];
  }));
}

export const outside = (point, bounds) => Object.keys(bounds).filter((key) => point[key] < bounds[key][0] || point[key] > bounds[key][1]);

/** Smallest speed of the machine, relative to the measured one, that meets the target. */
export function speedFor(target, requests, profiles, budget, width) {
  const best = (speed) => Math.min(...profiles.map((p) => windowP95(simulate(requests, p, budget, speed), 0, width)));
  let low = 1, high = 64;
  if (best(low) <= target) return 1;
  if (best(high) > target) return null;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    if (best(middle) <= target) high = middle; else low = middle;
  }
  return high;
}
