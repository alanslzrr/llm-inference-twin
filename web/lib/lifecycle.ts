"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "./api.generated";
import { read } from "./observation";

export type LifecycleEntry = components["schemas"]["LifecycleEntry"];
export type Lifecycle = components["schemas"]["Lifecycle"];

/** One request through the service, in milliseconds from the replay start. */
export type FlowRequest = {
  row: number;
  /** Position in the schedule, from 1. */
  index: number;
  input: number;
  output: number;
  scheduled: number;
  sent: number | null;
  first: number | null;
  finished: number | null;
  state: string | null;
  ttft: number | null;
  /** Derived: when it took an engine sequence and which one. */
  admitted: number | null;
  lane: number | null;
};

export type FlowRun = {
  requests: FlowRequest[];
  segments: { at: number; profile: string; slots: number }[];
  pauses: { from: number; to: number | null }[];
  duration: number | null;
  /** Latest instant covered by the log. */
  horizon: number;
};

const failures = new Set([
  "failed",
  "timeout",
  "incomplete",
  "cancelled",
  "not_sent",
]);
export const isFailure = (state: string | null) =>
  state !== null && failures.has(state);

/**
 * The engine does not say which sequence serves a request. Requests take the
 * free sequences in the order they were sent, as the scheduler admits them;
 * a request that already produced its first token was certainly running.
 */
function admit(run: FlowRun) {
  const slotsAt = (t: number) => {
    let slots = run.segments[0]?.slots ?? 1;
    for (const s of run.segments) if (s.at <= t) slots = s.slots;
    return slots;
  };
  const sent = run.requests
    .filter((r) => r.sent !== null)
    .sort((a, b) => a.sent! - b.sent! || a.row - b.row);
  const lanes: (FlowRequest | null)[] = [];
  const waiting: FlowRequest[] = [];
  const ends = (r: FlowRequest) => r.finished ?? Infinity;
  type Step = { t: number; kind: 0 | 1; r: FlowRequest };
  const steps: Step[] = [];
  for (const r of sent) {
    steps.push({ t: r.sent!, kind: 1, r });
    if (r.finished !== null) steps.push({ t: r.finished, kind: 0, r });
  }
  steps.sort((a, b) => a.t - b.t || a.kind - b.kind);
  const fill = (t: number) => {
    const slots = slotsAt(t);
    while (waiting.length) {
      let lane = -1;
      for (let i = 0; i < slots; i++)
        if (!lanes[i] || ends(lanes[i]!) <= t) {
          lane = i;
          break;
        }
      if (lane < 0) break;
      const next = waiting.shift()!;
      next.admitted = t;
      next.lane = lane;
      lanes[lane] = next;
    }
  };
  for (const step of steps) {
    if (step.kind === 0) {
      const index = lanes.indexOf(step.r);
      if (index >= 0) lanes[index] = null;
      else {
        const queued = waiting.indexOf(step.r);
        if (queued >= 0) waiting.splice(queued, 1);
      }
    } else waiting.push(step.r);
    fill(step.t);
  }
  // A first token proves the request was running by then, whatever the order says.
  for (const r of sent)
    if (r.first !== null && r.admitted !== null && r.admitted > r.first)
      r.admitted = r.first;
}

export function buildRun(entries: LifecycleEntry[]): FlowRun {
  const byRow = new Map<number, FlowRequest>();
  const segments: FlowRun["segments"] = [];
  const pauses: FlowRun["pauses"] = [];
  let duration: number | null = null;
  let horizon = 0;
  const get = (row: number) => {
    let r = byRow.get(row);
    if (!r) {
      r = {
        row,
        index: 0,
        input: 0,
        output: 0,
        scheduled: 0,
        sent: null,
        first: null,
        finished: null,
        state: null,
        ttft: null,
        admitted: null,
        lane: null,
      };
      byRow.set(row, r);
    }
    return r;
  };
  for (const e of entries) {
    if (e.kind !== "scheduled") horizon = Math.max(horizon, e.t_ms);
    if (e.kind === "start" || e.kind === "profile") {
      if (e.profile && e.slots)
        segments.push({ at: e.t_ms, profile: e.profile, slots: e.slots });
      if (e.kind === "start") duration = e.duration_ms ?? null;
    } else if (e.kind === "paused") pauses.push({ from: e.t_ms, to: null });
    else if (e.kind === "resumed") {
      const open = pauses.findLast((p) => p.to === null);
      if (open) open.to = e.t_ms;
    } else if (e.row != null) {
      const r = get(e.row);
      if (e.kind === "scheduled") {
        r.scheduled = e.t_ms;
        r.input = e.input_tokens ?? 0;
        r.output = e.output_tokens ?? 0;
      } else if (e.kind === "sent") r.sent = e.t_ms;
      else if (e.kind === "first_token") r.first = e.t_ms;
      else if (e.kind === "finished") {
        r.finished = e.t_ms;
        r.state = e.state ?? null;
        r.ttft = e.ttft_ms ?? null;
      }
    }
  }
  const run: FlowRun = {
    requests: [...byRow.values()].sort(
      (a, b) => a.scheduled - b.scheduled || a.row - b.row,
    ),
    segments,
    pauses,
    duration,
    horizon,
  };
  run.requests.forEach((r, i) => (r.index = i + 1));
  admit(run);
  return run;
}

export type Transit = { row: number; progress: number; failed: boolean };

/** Arrivals are counted over the last minute of replay; a shorter span is too noisy to show. */
const ARRIVAL_WINDOW_MS = 60_000;
const ARRIVAL_MIN_SPAN_MS = 10_000;

/** Everything the scene shows at instant `t`. */
export function frameAt(run: FlowRun, t: number) {
  const segment =
    run.segments.findLast((s) => s.at <= t) ?? run.segments[0] ?? null;
  const slots = segment?.slots ?? 1;
  const lanes: ({
    row: number;
    phase: "prefill" | "decode";
    progress: number | null;
  } | null)[] = Array.from({ length: slots }, () => null);
  const queued: FlowRequest[] = [];
  const arriving: Transit[] = [];
  const admitting: Transit[] = [];
  const leaving: Transit[] = [];
  let upcoming = 0;
  let soon = 0;
  let sentCount = 0;
  let recentSent = 0;
  let completed = 0;
  let failed = 0;
  let outputTokens = 0;
  const ttfts: number[] = [];
  const recent: FlowRequest[] = [];
  for (const r of run.requests) {
    if (r.sent === null || r.sent > t) {
      if (r.finished !== null && r.finished <= t) {
        failed += 1; // never sent: admission stopped
        if (t - r.finished < 900)
          leaving.push({
            row: r.row,
            progress: (t - r.finished) / 900,
            failed: true,
          });
        recent.push(r);
        continue;
      }
      upcoming += 1;
      if (r.scheduled - t <= 10_000 && r.scheduled >= t) soon += 1;
      continue;
    }
    sentCount += 1;
    if (t - r.sent < ARRIVAL_WINDOW_MS) recentSent += 1;
    if (t - r.sent < 600)
      arriving.push({
        row: r.row,
        progress: (t - r.sent) / 600,
        failed: false,
      });
    if (r.finished !== null && r.finished <= t) {
      if (isFailure(r.state)) failed += 1;
      else completed += 1;
      if (t - r.finished < 900)
        leaving.push({
          row: r.row,
          progress: (t - r.finished) / 900,
          failed: isFailure(r.state),
        });
      if (t - r.finished <= 30_000) {
        if (r.ttft !== null) ttfts.push(r.ttft);
        if (!isFailure(r.state)) outputTokens += r.output;
      }
      recent.push(r);
      continue;
    }
    if (r.admitted !== null && r.admitted <= t && r.lane !== null) {
      if (t - r.admitted < 450 && r.admitted > r.sent)
        admitting.push({
          row: r.row,
          progress: (t - r.admitted) / 450,
          failed: false,
        });
      if (r.lane < slots) {
        const decoding = r.first !== null && r.first <= t;
        lanes[r.lane] = {
          row: r.row,
          phase: decoding ? "decode" : "prefill",
          progress:
            decoding && r.finished !== null
              ? (t - r.first!) / Math.max(1, r.finished - r.first!)
              : null,
        };
        continue;
      }
    }
    queued.push(r);
  }
  ttfts.sort((a, b) => a - b);
  const quantile = (q: number) =>
    ttfts.length
      ? ttfts[Math.min(ttfts.length - 1, Math.ceil(q * ttfts.length) - 1)]!
      : null;
  recent.sort((a, b) => (b.finished ?? 0) - (a.finished ?? 0));
  const paused = run.pauses.some(
    (p) => p.from <= t && (p.to === null || t < p.to),
  );
  // Time spent paused admits nothing, so it does not dilute the rate after a change.
  const windowStart = Math.max(0, t - ARRIVAL_WINDOW_MS);
  const open =
    t -
    windowStart -
    run.pauses.reduce(
      (sum, p) =>
        sum +
        Math.max(0, Math.min(t, p.to ?? t) - Math.max(windowStart, p.from)),
      0,
    );
  return {
    t,
    profile: segment?.profile ?? null,
    slots,
    lanes,
    queued,
    arriving,
    admitting,
    leaving,
    upcoming,
    soon,
    sent: sentCount,
    completed,
    failed,
    running: lanes.filter(Boolean).length,
    paused,
    /** Requests sent per second over the last minute, or null when nothing can be said. */
    arrivalRate:
      paused || recentSent === 0 || open < ARRIVAL_MIN_SPAN_MS
        ? null
        : recentSent / (open / 1000),
    ttftP50: quantile(0.5),
    ttftP95: quantile(0.95),
    outputTokensPerSecond: t > 0 ? outputTokens / Math.min(30, t / 1000) : 0,
    recent: recent.slice(0, 5),
    total: run.requests.length,
  };
}
export type FlowFrame = ReturnType<typeof frameAt>;

/** In-flight requests sampled once per second up to `t`, for the trend line. */
export function inFlightSeries(run: FlowRun, t: number, seconds = 60) {
  const points: number[] = [];
  for (let i = seconds - 1; i >= 0; i--) {
    const at = t - i * 1000;
    let count = 0;
    for (const r of run.requests)
      if (
        r.sent !== null &&
        r.sent <= at &&
        (r.finished === null || r.finished > at)
      )
        count += 1;
    points.push(at < 0 ? 0 : count);
  }
  return points;
}

/**
 * Accumulates the lifecycle of one experiment: every 0.5 s while it runs, once
 * when it has finished. `clock()` maps the browser's time onto the replay clock.
 */
export function useLifecycle(id: string | null) {
  const [entries, setEntries] = useState<LifecycleEntry[]>([]);
  const [meta, setMeta] = useState<Omit<Lifecycle, "items"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const anchor = useRef<{ server: number; local: number } | null>(null);
  useEffect(() => {
    setEntries([]);
    setMeta(null);
    setError(null);
    anchor.current = null;
    if (!id) return;
    const controller = new AbortController();
    let after = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const page = await read<Lifecycle>(
          `/api/experiments/${id}/lifecycle?after=${after}&limit=2000`,
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        );
        if (controller.signal.aborted) return;
        const { items, ...rest } = page;
        after = page.next_after;
        if (items.length) setEntries((old) => [...old, ...items]);
        setMeta(rest);
        setError(null);
        if (page.now_ms !== null)
          anchor.current = { server: page.now_ms, local: performance.now() };
        if (page.complete) return;
        const behind = page.next_after < page.total;
        timer = setTimeout(
          poll,
          behind ? 0 : page.source === "live" ? 500 : 2000,
        );
      } catch (e) {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "Sin conexión");
        timer = setTimeout(poll, 2000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);
  const clock = useCallback(
    () =>
      anchor.current
        ? anchor.current.server + (performance.now() - anchor.current.local)
        : null,
    [],
  );
  return { entries, meta, error, clock };
}
