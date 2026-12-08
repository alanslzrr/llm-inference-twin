"use client";
import { useMemo, useRef } from "react";
import type { FlowFrame } from "../lib/lifecycle";
import { profiles } from "../lib/labels";
import { number } from "../lib/observation";
import {
  Block,
  Floor,
  Plate,
  arc,
  curve,
  sample,
  useWidth,
  type Curve,
  type Point,
} from "./ui/iso-scene";
import styles from "./flow.module.css";

type Layout = {
  width: number;
  height: number;
  trace: Point;
  queue: Point;
  engine: Point;
  out: Point;
  routes: { arrive: Curve; admit: Curve; leave: Curve };
  narrow: boolean;
};

function layout(narrow: boolean): Layout {
  if (narrow) {
    const trace = { x: 120, y: 90 };
    const queue = { x: 300, y: 250 };
    const engine = { x: 140, y: 440 };
    const out = { x: 300, y: 630 };
    return {
      width: 420,
      height: 720,
      trace,
      queue,
      engine,
      out,
      narrow,
      routes: {
        arrive: curve(trace, { x: 230, y: 90 }, { x: 300, y: 150 }, queue),
        admit: curve(queue, { x: 300, y: 350 }, { x: 160, y: 360 }, engine),
        leave: curve(engine, { x: 140, y: 560 }, { x: 260, y: 610 }, out),
      },
    };
  }
  const trace = { x: 115, y: 140 };
  const queue = { x: 340, y: 140 };
  const engine = { x: 610, y: 132 };
  const out = { x: 860, y: 140 };
  return {
    width: 960,
    height: 300,
    trace,
    queue,
    engine,
    out,
    narrow,
    routes: {
      arrive: arc(trace, queue, 64),
      admit: arc(queue, engine, 64),
      leave: arc(engine, out, 64),
    },
  };
}

/** Sequence positions on the engine plate: one centred block or a 2 × 2 grid. */
function lanes(engine: Point, slots: number): Point[] {
  if (slots <= 1) return [{ x: engine.x, y: engine.y + 6 }];
  const columns = Math.ceil(Math.sqrt(slots));
  const points: Point[] = [];
  for (let i = 0; i < slots; i++) {
    const c = i % columns;
    const r = Math.floor(i / columns);
    const u = c - (columns - 1) / 2;
    const v = r - (Math.ceil(slots / columns) - 1) / 2;
    points.push({ x: engine.x + (u - v) * 42, y: engine.y + 6 + (u + v) * 22 });
  }
  return points;
}

/** Queue cells on the queue plate, back to front. */
function cells(queue: Point): Point[] {
  const points: Point[] = [];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++) {
      const u = c - 1.5;
      const v = r - 1;
      points.push({ x: queue.x + (u - v) * 22, y: queue.y + (u + v) * 12 });
    }
  return points.sort((a, b) => a.y - b.y);
}

const pct = (value: number, total: number) => `${(value / total) * 100}%`;
/** Arrival rate next to the queue, so a shorter queue is not mistaken for less traffic. */
export const arrivals = (rate: number | null) =>
  `llegan ${rate === null ? "—" : `${number(rate, 2)} pet/s`}`;

export type FlowSignals = {
  running: number | null;
  waiting: number | null;
  kvCache: number | null;
  measured: boolean;
};

export function FlowScene({
  frame,
  signals,
  stage,
  reduced,
}: {
  frame: FlowFrame;
  signals: FlowSignals;
  stage: string;
  reduced: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const narrow = useWidth(root) < 620;
  const l = useMemo(() => layout(narrow), [narrow]);
  const slotPoints = lanes(l.engine, frame.slots);
  const queuePoints = cells(l.queue);
  const shown = frame.queued.slice(0, queuePoints.length);
  const overflow = frame.queued.length - shown.length;
  const engineState = frame.paused
    ? "paused"
    : frame.running > 0
      ? "active"
      : undefined;
  const plateWidth = frame.slots > 1 ? 280 : 230;
  const bob = (row: number) =>
    reduced ? 0 : Math.sin(frame.t / 260 + row) * 1.5;
  const waiting = signals.waiting ?? frame.queued.length;
  const running = signals.running ?? frame.running;
  return (
    <div
      ref={root}
      className={styles.scene}
      data-narrow={narrow || undefined}
      data-stage={stage}
    >
      <svg
        className={styles.svg}
        viewBox={`0 0 ${l.width} ${l.height}`}
        aria-hidden="true"
      >
        <Floor width={l.width} height={l.height} />
        <path className={styles.route} d={l.routes.arrive.d} />
        <path className={styles.route} d={l.routes.admit.d} />
        <path className={styles.route} d={l.routes.leave.d} />

        <Plate {...l.trace} width={170} depth={96} />
        {[0, 1, 2].map((i) => (
          <line
            key={i}
            className={styles.doc}
            x1={l.trace.x - 44 + i * 14}
            y1={l.trace.y - 4 + i * 8}
            x2={l.trace.x + 8 + i * 14}
            y2={l.trace.y - 32 + i * 8}
            data-active={frame.soon > i * 3 || undefined}
          />
        ))}

        <Plate {...l.queue} width={210} depth={118} />
        {shown.map((r, i) => (
          <Block
            key={r.row}
            {...queuePoints[i]!}
            size={11}
            height={10}
            state="queued"
          />
        ))}

        <Plate
          {...l.engine}
          width={plateWidth}
          depth={plateWidth * 0.56}
          state={engineState}
        />
        {slotPoints.map((p, i) => {
          const lane = frame.lanes[i];
          return (
            <g key={i}>
              <Block
                {...p}
                size={frame.slots > 1 ? 21 : 32}
                height={frame.slots > 1 ? 20 : 30}
                state={lane?.phase}
              />
              {lane && (
                <circle
                  className={styles.packet}
                  data-phase={lane.phase}
                  cx={p.x}
                  cy={p.y - (frame.slots > 1 ? 42 : 54) + bob(lane.row)}
                  r={4.5}
                />
              )}
              {lane?.progress != null && (
                <rect
                  className={styles.decodeBar}
                  x={p.x - 14}
                  y={p.y - (frame.slots > 1 ? 32 : 42)}
                  width={28 * Math.min(1, Math.max(0, lane.progress))}
                  height={2}
                  rx={1}
                />
              )}
            </g>
          );
        })}

        <Plate {...l.out} width={170} depth={96} />

        {frame.arriving.map((p) => {
          const at = sample(l.routes.arrive, p.progress);
          return (
            <circle
              key={`a${p.row}`}
              className={styles.packet}
              cx={at.x}
              cy={at.y}
              r={4}
            />
          );
        })}
        {frame.admitting.map((p) => {
          const at = sample(l.routes.admit, p.progress);
          return (
            <circle
              key={`m${p.row}`}
              className={styles.packet}
              data-phase="prefill"
              cx={at.x}
              cy={at.y}
              r={4}
            />
          );
        })}
        {frame.leaving.map((p) => {
          const at = sample(l.routes.leave, p.progress);
          return (
            <circle
              key={`l${p.row}`}
              className={styles.packet}
              data-failed={p.failed || undefined}
              data-phase="done"
              cx={at.x}
              cy={at.y}
              r={4}
              opacity={1 - Math.max(0, p.progress - 0.8) * 5}
            />
          );
        })}
      </svg>

      <div
        className={styles.label}
        style={{
          left: pct(l.trace.x, l.width),
          top: pct(l.trace.y + 66, l.height),
        }}
      >
        <strong>Traza</strong>
        <span className={styles.chip}>
          {number(frame.sent, 0)}/{number(frame.total, 0)} enviadas
        </span>
        <small>{number(frame.soon, 0)} en los próximos 10 s</small>
      </div>
      <div
        className={styles.label}
        style={{
          left: pct(l.queue.x, l.width),
          top: pct(l.queue.y + 76, l.height),
        }}
      >
        <strong>Cola</strong>
        <span
          className={styles.chip}
          data-state={waiting > 0 ? "warning" : "idle"}
        >
          <i aria-hidden /> {number(waiting, 0)} en espera
          {overflow > 0 ? ` · +${overflow}` : ""}
        </span>
        <small>{arrivals(frame.arrivalRate)}</small>
      </div>
      <div
        className={styles.label}
        style={{
          left: pct(l.engine.x, l.width),
          top: pct(l.engine.y + plateWidth * 0.28 + 24, l.height),
        }}
      >
        <strong>Motor</strong>
        <small>
          {frame.profile ? (profiles[frame.profile] ?? frame.profile) : "—"}
        </small>
        <span
          className={styles.chip}
          data-state={
            frame.paused ? "warning" : running > 0 ? "success" : "idle"
          }
        >
          <i aria-hidden />
          {frame.paused
            ? "Cambiando de perfil"
            : `${number(running, 0)}/${frame.slots} secuencias`}
        </span>
        {signals.kvCache !== null && (
          <div className={styles.kv}>
            <span>Caché KV</span>
            <span className={styles.kvTrack}>
              <i
                style={{
                  transform: `scaleX(${Math.min(1, Math.max(0, (signals.kvCache ?? 0) / 100))})`,
                }}
              />
            </span>
            <span className="tabular-nums">
              {`${number(signals.kvCache, 0)} %`}
            </span>
          </div>
        )}
      </div>
      <div
        className={styles.label}
        style={{
          left: pct(l.out.x, l.width),
          top: pct(l.out.y + 66, l.height),
        }}
      >
        <strong>Respuestas</strong>
        <span className={styles.chip} data-state="success">
          <i aria-hidden /> {number(frame.completed, 0)} completadas
        </span>
        {frame.failed > 0 && (
          <span className={styles.chip} data-state="danger">
            <i aria-hidden /> {number(frame.failed, 0)} sin respuesta
          </span>
        )}
      </div>
    </div>
  );
}
