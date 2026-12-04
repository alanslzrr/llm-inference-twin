"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { components } from "./api.generated";
export type Experiment = components["schemas"]["Experiment"];
export function experimentLoadName(experiment: Experiment | null | undefined) {
  const load = (experiment?.manifest as { load?: { name?: string } } | null)
    ?.load;
  return typeof load?.name === "string" ? load.name : null;
}
export function experimentPlannedRequests(
  experiment: Experiment | null | undefined,
) {
  const population = (
    experiment?.manifest as {
      population?: { eligible?: { requests?: number } };
    } | null
  )?.population;
  return typeof population?.eligible?.requests === "number" &&
    Number.isFinite(population.eligible.requests)
    ? population.eligible.requests
    : null;
}
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Observation = Omit<
  components["schemas"]["Observation"],
  "selection"
> & {
  selection: {
    candidate: string;
    repo: string;
    revision: string;
    runtime: { python: string; packages: Record<string, string> };
    configuration: { max_model_len: number; max_num_batched_tokens: number };
    profiles: Record<
      string,
      { max_num_seqs: number; calibrated: boolean; status: string }
    >;
  };
};
export type WindowResult = {
  index: number;
  start_offset_s: number;
  end_offset_s: number;
  status: string;
  observed_p95_ttft_ms: number | null;
  p95_ttft_ms: number | null;
  completed_requests_per_second: number | null;
  output_tokens_per_second: number | null;
  partial_completion_rate: number | null;
  observed_seconds: number;
  sample_count: number;
  completion_count: number;
  failures: number;
  pending: number;
  missing_first_output: number;
  evaluable: boolean;
  reasons: string[];
};
export type Windows = {
  ready: boolean;
  valid_replay: boolean;
  observed_at: string;
  reason: string | null;
  items: WindowResult[];
};
export type RequestEvent = {
  source_row: number;
  state: string;
  ttft_ms: number | null;
  emission_delay_ms: number | null;
  [key: string]: unknown;
};
export async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  if (response.status === 401)
    window.location.replace("/acceso?reason=session");
  if (response.status === 403) window.location.replace("/sin-permiso");
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.message ?? "Sin conexión con el servicio de control");
  return body;
}
export function useRead<T>(url: string | null, interval = 5000) {
  const [snapshot, setSnapshot] = useState<{
    url: string;
    data: T;
    received: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    setError(null);
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await read<T>(
          url!,
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        );
        if (!controller.signal.aborted) {
          setSnapshot({ url: url!, data, received: Date.now() });
          setError(null);
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Sin conexión");
      }
      if (!controller.signal.aborted && interval)
        timer = setTimeout(poll, interval);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, interval, revision]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const current = snapshot?.url === url ? snapshot : null;
  return {
    data: current?.data ?? null,
    error,
    age: current
      ? Math.max(0, Math.floor((now - current.received) / 1000))
      : null,
    refresh: () => setRevision((x) => x + 1),
  };
}
export function useContextLink() {
  const search = useSearchParams();
  return (
    path: string,
    id?: string,
    extra?: Record<string, string | null | undefined>,
  ) => {
    const query = new URLSearchParams();
    for (const key of ["id", "from_s", "to_s"]) {
      const value = key === "id" && id ? id : search.get(key);
      if (value) query.set(key, value);
    }
    if (extra) {
      for (const [key, value] of Object.entries(extra)) {
        if (value) query.set(key, value);
      }
    }
    return path + (query.size ? `?${query}` : "");
  };
}
/** Live observation with adaptive cadence (1.5 s while active, 5 s at rest). */
export function useObservation() {
  const [cadence, setCadence] = useState(5000);
  const { data, error, age, refresh } = useRead<Observation>(
    "/api/observation",
    cadence,
  );
  const active =
    !!data &&
    (data.engine.connected ||
      !!data.active_experiment_id ||
      !!data.pending_change_id);
  useEffect(() => {
    setCadence(active ? 1500 : 5000);
  }, [active]);
  const observedMs = data ? Date.parse(data.observed_at) : NaN;
  const elapsed = data
    ? Math.max(
        0,
        age ?? 0,
        Number.isFinite(observedMs)
          ? Math.floor((Date.now() - observedMs) / 1000)
          : 0,
      )
    : null;
  const stale =
    !!data &&
    (!Number.isFinite(observedMs) ||
      (elapsed !== null &&
        Number.isFinite(data.stale_after_seconds) &&
        elapsed > data.stale_after_seconds));
  return {
    data,
    error,
    refresh,
    elapsed,
    stale,
    active,
    cadence,
    current: !!data && !error && !stale,
  };
}
export type SignalSample = {
  at: string;
  label: string;
  running: number | null;
  waiting: number | null;
  kvCache: number | null;
};
/** Accumulates measured engine samples in memory while the tab stays open. */
export function useSignalHistory(live: ReturnType<typeof useObservation>) {
  const [samples, setSamples] = useState<SignalSample[]>([]);
  const observedAt = live.data?.observed_at;
  const connected = live.data?.engine.connected;
  const current = live.current;
  const signals = live.data?.signals;
  useEffect(() => {
    if (!observedAt || !current || !connected || !signals) return;
    const readSignal = (key: string, scale = 1) => {
      const s = signals[key];
      return s?.quality === "valid" &&
        typeof s.value === "number" &&
        Number.isFinite(s.value) &&
        Number.isFinite(s.value * scale)
        ? Math.round(s.value * scale * 10) / 10
        : null;
    };
    const running = readSignal("running");
    const waiting = readSignal("waiting");
    const kvCache = readSignal("kv_cache", 100);
    if (running === null && waiting === null && kvCache === null) return;
    const parsed = new Date(observedAt);
    const label = Number.isNaN(parsed.getTime())
      ? "—"
      : parsed.toLocaleTimeString("es", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
    setSamples((previous) => {
      if (previous[previous.length - 1]?.at === observedAt) return previous;
      return [
        ...previous.slice(-29),
        { at: observedAt, label, running, waiting, kvCache },
      ];
    });
  }, [observedAt, current, connected, signals]);
  return samples;
}
export const number = (value: unknown, digits = 3) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const normalized = Object.is(value, -0) ? 0 : value;
  const safeDigits = Math.min(20, Math.max(0, Math.trunc(digits)));
  if (Math.abs(normalized) >= 1e15) {
    return normalized.toLocaleString("es", {
      notation: "scientific",
      maximumFractionDigits: Math.min(safeDigits, 2),
    });
  }
  return normalized.toLocaleString("es", { maximumFractionDigits: safeDigits });
};
export const date = (value: string | null | undefined) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es", {
    dateStyle: "short",
    timeStyle: "medium",
  });
};
/** Milliseconds shown as seconds. */
export const seconds = (ms: number | null | undefined) =>
  typeof ms === "number" && Number.isFinite(ms) && Number.isFinite(ms / 1000)
    ? `${number(ms / 1000, 2)} s`
    : "—";
export const percent = (value: number | null | undefined, digits = 1) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  Number.isFinite(value * 100)
    ? `${number(value * 100, digits)} %`
    : "—";
