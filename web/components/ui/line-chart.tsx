"use client";

import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useInView,
  useMotionValue,
  useMotionValueEvent,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./line-chart.module.css";

export interface LineChartSeries {
  /** Stable identity. A series keeps its line across data changes, so switching ranges morphs the path instead of redrawing it. */
  key: string;
  /** Name in the legend, the tooltip, and the data table. */
  label: string;
  /** Any CSS color. Defaults to the accent for the first series, then quieter neutral steps. */
  color?: string;
  /** Draws a dashed stroke, useful for a previous period or a target. */
  dashed?: boolean;
  /** Fills the area under the line with a faint tint of its color. Defaults to true for the first series. */
  area?: boolean;
}

export interface LineChartDatum {
  /** Stable identity, such as an ISO date. */
  key: string;
  /** Full label for the tooltip and screen readers, such as "Tue, Sep 15". */
  label: string;
  /** Short label on the x axis, such as "Sep 15". Leave it out to keep the axis quiet at that point. */
  axisLabel?: string;
  /** One value per series key. A missing value counts as zero. */
  values: Record<string, number | undefined>;
}

/** Use a line chart for one or more measures over time, when the shape of the trend matters more than any single value. */
export interface LineChartProps {
  data: LineChartDatum[];
  series: LineChartSeries[];
  /** What is measured, such as "Signups". Names the chart for assistive technology. */
  label: string;
  /** Unit after each value in the tooltip, such as "ms". */
  unit?: string;
  /** Plot height in pixels. The width follows the container. */
  height?: number;
  /** Formats values in the tooltip and data table. */
  formatValue?: (value: number, series: LineChartSeries) => string;
  /** Formats the value axis. Defaults to a compact number, such as 1.2K. */
  formatTick?: (value: number) => string;
  /** Controlled hidden series keys. */
  hiddenSeries?: string[];
  defaultHiddenSeries?: string[];
  onHiddenSeriesChange?: (hidden: string[]) => void;
  /** Called as the crosshair moves, and with null when it leaves. Use it to drive a headline readout. */
  onActiveChange?: (index: number | null, datum: LineChartDatum | null) => void;
  /** Keeps the current lines on screen, dimmed, while the next range loads. */
  loading?: boolean;
  /** Shown when there are no points. */
  emptyLabel?: string;
  /** Series toggles above the plot. Shown by default when there is more than one series. */
  legend?: boolean;
  /** Header of the first column in the data table read by screen readers. */
  categoryLabel?: string;
  /** Smooth monotone curves that never swing past the data, or straight segments. */
  curve?: "smooth" | "linear";
  ref?: Ref<HTMLElement>;
  className?: string;
}

type Point = [x: number, value: number];
type Track = {
  shape: Point[];
  presence: number;
  fade: { stop: () => void } | null;
};

const { spring, duration, ease } = motionTokens;
/** Motion drops inherited velocity on time-defined springs, so values that retarget mid-flight run the same springs written as stiffness and damping. */
const physical = (
  { visualDuration, bounce }: { visualDuration: number; bounce: number },
  restDelta = 0.001,
) => {
  const root = (2 * Math.PI) / (visualDuration * 1.2);
  return {
    type: "spring" as const,
    stiffness: root * root,
    damping: 2 * (1 - bounce) * root,
    restDelta,
    restSpeed: restDelta * 2,
  };
};
const settle = physical(spring.smooth);
const glide = physical(spring.snappy, 0.0001);
const follow = {
  stiffness: glide.stiffness,
  damping: glide.damping,
  restDelta: 0.01,
};
const draw = {
  duration: duration.considered * 1.4,
  ease: [...ease.standard],
} as const;
const fadeFast = {
  duration: duration.instant,
  ease: [...ease.exit],
} as const;
const reducedFade = {
  duration: duration.instant,
  ease: [...ease.standard],
} as const;

/** Room above the top gridline, and the gap between the crosshair and its tooltip. */
const TOP = 12,
  GAP = 14;
const PALETTE = [
  "var(--accent)",
  "color-mix(in oklab, var(--foreground) 46%, var(--surface))",
  "color-mix(in oklab, var(--foreground) 26%, var(--surface))",
];
const grouped = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("es", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const colorOf = (series: LineChartSeries, index: number) =>
  series.color ?? PALETTE[Math.min(index, PALETTE.length - 1)];
const clean = (value: number) => Number(value.toPrecision(12));
const finiteOrZero = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Fraction of a finite range, scaled before subtraction to avoid overflow. */
function fractionOf(value: number, min: number, max: number) {
  const scale = Math.max(Math.abs(value), Math.abs(min), Math.abs(max), 1);
  const lo = min / scale,
    span = max / scale - lo;
  return (value / scale - lo) / (span || 1);
}

/** Interpolate opposite extreme values without forming an infinite difference. */
function mixFinite(from: number, to: number, progress: number) {
  if (Math.max(Math.abs(from), Math.abs(to)) < 1e300)
    return from + (to - from) * progress;
  const t = clamp(progress, 0, 1);
  return from * (1 - t) + to * t;
}

/** Keep spring inputs bounded when scale endpoints approach the numeric limit. */
function animateScaleValue(value: MotionValue<number>, target: number) {
  const start = value.get();
  if (Math.max(Math.abs(start), Math.abs(target)) < 1e300)
    return animate(value, target, settle);
  return animate(0, 1, {
    ...settle,
    onUpdate: (progress) => value.set(mixFinite(start, target, progress)),
    onComplete: () => value.set(target),
  });
}

/** Clean gridlines: the smallest step of 1, 2, 2.5, or 5 that covers the data in four rows or fewer, from zero unless the data dips below it. */
function niceScale(low: number, high: number) {
  const lo = Math.min(0, low),
    hi = Math.max(high, lo + 1);
  const span = hi - lo;
  if (!Number.isFinite(span))
    return {
      min: lo,
      max: hi,
      ticks: [lo, ...(lo < 0 && hi > 0 ? [0] : []), hi],
    };
  const magnitude = 10 ** Math.floor(Math.log10(span / 4));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    const step = factor * magnitude,
      bottom = Math.floor(lo / step) * step,
      top = Math.ceil(hi / step) * step;
    if ((top - bottom) / step <= 4 + 1e-9) {
      const ticks: number[] = [];
      for (let value = bottom; value <= top + step / 2; value += step)
        ticks.push(clean(value));
      return { min: clean(bottom), max: clean(top), ticks };
    }
  }
  return { min: lo, max: hi, ticks: [lo, hi] };
}

/** The line through every value, sampled densely on x from 0 to 1 in data units. Monotone cubic tangents keep a smooth curve from swinging past the data. */
function curveFor(values: number[], smooth: boolean): Point[] {
  if (values.length === 0) return [];
  if (values.length === 1)
    return [
      [0, values[0]!],
      [1, values[0]!],
    ];
  const last = values.length - 1,
    step = 1 / last;
  if (!smooth) return values.map((value, index) => [index * step, value]);
  const largest = values.reduce(
    (max, value) => Math.max(max, Math.abs(value)),
    0,
  );
  const magnitude = largest > 1e300 ? largest : 1;
  if (magnitude !== 1) values = values.map((value) => value / magnitude);
  const slopes = values
    .slice(1)
    .map((value, index) => (value - values[index]!) / step);
  const tangents = values.map((_, index) =>
    index === 0 || index === last
      ? 0
      : (Math.sign(slopes[index - 1]!) + Math.sign(slopes[index]!)) *
          Math.min(
            Math.abs(slopes[index - 1]!),
            Math.abs(slopes[index]!),
            Math.abs(slopes[index - 1]! + slopes[index]!) / 4,
          ) || 0,
  );
  if (last > 1) {
    tangents[0] = (3 * slopes[0]! - tangents[1]!) / 2;
    tangents[last] = (3 * slopes[last - 1]! - tangents[last - 1]!) / 2;
  } else {
    tangents[0] = slopes[0]!;
    tangents[1] = slopes[0]!;
  }
  const samples = Math.max(1, Math.min(16, Math.round(192 / last)));
  const points: Point[] = [];
  for (let index = 0; index < last; index++) {
    const low = Math.min(values[index]!, values[index + 1]!),
      high = Math.max(values[index]!, values[index + 1]!);
    for (let sample = 0; sample < samples; sample++) {
      const t = sample / samples,
        t2 = t * t,
        t3 = t2 * t;
      const value =
        (2 * t3 - 3 * t2 + 1) * values[index]! +
        (t3 - 2 * t2 + t) * step * tangents[index]! +
        (3 * t2 - 2 * t3) * values[index + 1]! +
        (t3 - t2) * step * tangents[index + 1]!;
      points.push([(index + t) * step, clamp(value, low, high) * magnitude]);
    }
  }
  points.push([1, values[last]! * magnitude]);
  return points;
}

/** Value of a sampled line at x, straight between samples. */
function valueAt(shape: Point[], x: number) {
  if (!shape.length) return 0;
  let low = 0,
    high = shape.length - 1;
  if (x <= shape[low]![0]) return shape[low]![1];
  if (x >= shape[high]![0]) return shape[high]![1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (shape[middle]![0] < x) low = middle;
    else high = middle;
  }
  const [x0, y0] = shape[low]!,
    [x1, y1] = shape[high]!;
  return x1 === x0 ? y1 : mixFinite(y0, y1, (x - x0) / (x1 - x0));
}

/** Tracks are mutable animation state read by the painter, never by render. */
const update = (track: Track, patch: Partial<Track>) =>
  Object.assign(track, patch);

const grid = Array.from({ length: 241 }, (_, index) => index / 240);

const subscribeNothing = () => () => {};
/** Reduced motion is only known in the browser, so the first client render matches the server before it takes effect. */
function useReducedMotionSafe() {
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  return useLiveReducedMotion() && hydrated;
}

type Scale = { min: MotionValue<number>; max: MotionValue<number> };
function useRowY(value: number, scale: Scale, height: number) {
  return useTransform(() => {
    const fraction = fractionOf(value, scale.min.get(), scale.max.get());
    return Math.round(TOP + (1 - fraction) * (height - TOP)) + 0.5;
  });
}

/** A gridline rides the scale, so a taller range slides it down while new rows fade in above. */
function Gridline({
  value,
  scale,
  height,
  reduced,
}: {
  value: number;
  scale: Scale;
  height: number;
  reduced: boolean;
}) {
  const y = useRowY(value, scale, height);
  return (
    <motion.line
      className={styles.grid}
      x1={0}
      x2="100%"
      y1={y}
      y2={y}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: reduced ? reducedFade : fadeFast }}
      transition={
        reduced
          ? reducedFade
          : { duration: duration.standard, ease: [...ease.standard] }
      }
    />
  );
}

function TickLabel({
  value,
  scale,
  height,
  format,
  reduced,
}: {
  value: number;
  scale: Scale;
  height: number;
  format: (value: number) => string;
  reduced: boolean;
}) {
  const y = useRowY(value, scale, height);
  const transform = useTransform(() => `translate3d(0, ${y.get()}px, 0)`);
  return (
    <motion.span
      className={styles.tick}
      style={{ transform }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: reduced ? reducedFade : fadeFast }}
      transition={
        reduced
          ? reducedFade
          : { duration: duration.standard, ease: [...ease.standard] }
      }
    >
      <span className={styles.tickText}>{format(value)}</span>
    </motion.span>
  );
}

/** Axis labels that fit: at most one per 76 pixels, counted back from the latest so the newest date always shows. */
function axisPicks(data: LineChartDatum[], width: number) {
  const labeled = data.flatMap((item, index) =>
    item.axisLabel ? [index] : [],
  );
  if (!width || !labeled.length) return [];
  const room = Math.max(2, Math.floor(width / 76));
  const stride = Math.ceil(labeled.length / room);
  return labeled
    .reverse()
    .filter((_, rank) => rank % stride === 0)
    .reverse();
}

export function LineChart({
  data,
  series,
  label,
  unit = "",
  height = 220,
  formatValue,
  formatTick = (value) => compact.format(value),
  hiddenSeries,
  defaultHiddenSeries,
  onHiddenSeriesChange,
  onActiveChange,
  loading = false,
  emptyLabel = "Sin datos en este rango",
  legend,
  categoryLabel = "Punto",
  curve = "smooth",
  ref,
  className,
}: LineChartProps) {
  const reduced = useReducedMotionSafe();
  const figure = useRef<HTMLElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const clip = useRef<SVGRectElement>(null);
  const crosshair = useRef<SVGLineElement>(null);
  const lines = useRef(new Map<string, SVGPathElement>());
  const areas = useRef(new Map<string, SVGPathElement>());
  const dots = useRef(new Map<string, SVGCircleElement>());
  const groups = useRef(new Map<string, SVGGElement>());
  useImperativeHandle(ref, () => figure.current as HTMLElement);
  const inView = useInView(figure, { once: true, amount: 0.3 });
  const uid = `line${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const last = data.length - 1;
  const empty = data.length === 0;

  // Hidden series, controlled or not.
  const [ownHidden, setOwnHidden] = useState<string[]>(
    defaultHiddenSeries ?? [],
  );
  const hidden = hiddenSeries ?? ownHidden;
  const toggle = (key: string) => {
    const next = hidden.includes(key)
      ? hidden.filter((item) => item !== key)
      : [...hidden, key];
    if (hiddenSeries === undefined) setOwnHidden(next);
    onHiddenSeriesChange?.(next);
  };
  const visible = series.filter((item) => !hidden.includes(item.key));
  const showLegend = legend ?? series.length > 1;

  // Each series becomes a dense curve in data units; the scale fits only the series on show.
  const signature = JSON.stringify([
    curve,
    series.map((item) => item.key),
    data.map((item) => [
      item.key,
      series.map((line) => String(finiteOrZero(item.values[line.key]))),
    ]),
  ]);
  const targets = useMemo(
    () =>
      new Map(
        series.map((line) => [
          line.key,
          curveFor(
            data.map((item) => finiteOrZero(item.values[line.key])),
            curve === "smooth",
          ),
        ]),
      ),
    [signature],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  let low = Infinity,
    high = -Infinity;
  for (const line of visible)
    for (const item of data) {
      const value = finiteOrZero(item.values[line.key]);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  const range = Number.isFinite(low) ? niceScale(low, high) : null;
  const [steady, setSteady] = useState(() => range ?? niceScale(0, 100));
  if (range && (range.min !== steady.min || range.max !== steady.max))
    setSteady(range);
  const scale = {
    min: useMotionValue(steady.min),
    max: useMotionValue(steady.max),
  };

  // Scrubbing: a new range lets go of the crosshair.
  const [active, setActive] = useState<number | null>(null);
  const [seenSignature, setSeenSignature] = useState(signature);
  if (seenSignature !== signature) {
    setSeenSignature(signature);
    setActive(null);
  }
  const index = active === null || empty ? null : Math.min(active, last);
  const scrubbing = index !== null;

  const width = useRef(0);
  const [plotWidth, setPlotWidth] = useState(0);
  const plotRect = useRef<{ left: number; width: number } | null>(null);
  const activeRef = useRef<number | null>(active);
  const reducedRef = useRef(reduced);
  const dragRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    axis: "pending" | "horizontal";
  } | null>(null);
  const directDragRef = useRef(false);
  const cursorAnimRef = useRef<{ stop: () => void } | null>(null);
  const lastTouchAtRef = useRef(-Infinity);
  useLayoutEffect(() => {
    activeRef.current = active;
    reducedRef.current = reduced;
  });
  const tipSize = useRef({ w: 0, h: 0 });
  const tracks = useRef(new Map<string, Track>());
  const drawn = useMotionValue(0);
  const cursor = useMotionValue(1);
  const tipTargetX = useMotionValue(0),
    tipTargetY = useMotionValue(0);
  const tipSpringX = useSpring(tipTargetX, follow),
    tipSpringY = useSpring(tipTargetY, follow);
  const live = useRef({ series, hidden });
  useLayoutEffect(() => {
    live.current = { series, hidden };
  });

  // Split writers so cursor scrubbing and draw-in never rebuild SVG path strings every frame.
  const paintCursor = useCallback(() => {
    const w = width.current;
    if (!w) return;
    const lo = scale.min.get(),
      hi = scale.max.get();
    const toY = (value: number, presence = 1) =>
      TOP + (1 - fractionOf(value, lo, hi) * presence) * (height - TOP);
    const at = cursor.get();
    const dotYs: number[] = [];
    for (const line of live.current.series) {
      const track = tracks.current.get(line.key);
      if (!track || !track.shape.length) continue;
      const p = track.presence;
      const dot = dots.current.get(line.key);
      if (dot) {
        const cy = toY(valueAt(track.shape, at), p);
        dot.setAttribute("cx", (at * w).toFixed(1));
        dot.setAttribute("cy", cy.toFixed(1));
        if (p > 0.5) dotYs.push(cy);
      }
    }
    const cx = Math.round(at * w) + 0.5;
    crosshair.current?.setAttribute("x1", String(cx));
    crosshair.current?.setAttribute("x2", String(cx));
    // The tooltip sits beside the crosshair, flips sides before it would leave the plot, and centres on the points it describes.
    const { w: tw, h: th } = tipSize.current;
    let x = cx + GAP;
    if (x + tw > w) x = cx - GAP - tw;
    const nextTipX = clamp(x, 0, Math.max(0, w - tw));
    tipTargetX.set(nextTipX);
    const middle = dotYs.length
      ? dotYs.reduce((sum, value) => sum + value, 0) / dotYs.length
      : height / 2;
    const nextTipY = clamp(middle - th / 2, 0, Math.max(0, height - th));
    tipTargetY.set(nextTipY);
    if (directDragRef.current || reducedRef.current) {
      tipSpringX.jump(nextTipX);
      tipSpringY.jump(nextTipY);
    }
  }, [
    cursor,
    height,
    scale.max,
    scale.min,
    tipSpringX,
    tipSpringY,
    tipTargetX,
    tipTargetY,
  ]);

  const paintClip = useCallback(() => {
    const w = width.current;
    if (!w) return;
    clip.current?.setAttribute("width", String(drawn.get() * (w + 16)));
  }, [drawn]);

  const paintPaths = useCallback(() => {
    const w = width.current;
    if (!w) return;
    const lo = scale.min.get(),
      hi = scale.max.get();
    const toY = (value: number, presence = 1) =>
      TOP + (1 - fractionOf(value, lo, hi) * presence) * (height - TOP);
    for (const line of live.current.series) {
      const track = tracks.current.get(line.key);
      if (!track) continue;
      const p = track.presence;
      const y = (value: number) => toY(value, p);
      const path = track.shape.length
        ? `M${track.shape.map(([x, value]) => `${(x * w).toFixed(1)},${y(value).toFixed(1)}`).join("L")}`
        : "";
      lines.current.get(line.key)?.setAttribute("d", path);
      areas.current
        .get(line.key)
        ?.setAttribute("d", path ? `${path}L${w},${height}L0,${height}Z` : "");
      const group = groups.current.get(line.key);
      if (group) group.style.opacity = String(p);
    }
    paintCursor();
  }, [height, paintCursor, scale.max, scale.min]);

  useMotionValueEvent(cursor, "change", paintCursor);
  useMotionValueEvent(drawn, "change", paintClip);
  useMotionValueEvent(scale.min, "change", paintPaths);
  useMotionValueEvent(scale.max, "change", paintPaths);
  const seriesLayoutKey = series
    .map((line, at) => `${line.key}:${(line.area ?? at === 0) ? 1 : 0}`)
    .join("|");
  useLayoutEffect(() => {
    paintPaths();
    paintClip();
  }, [paintClip, paintPaths, seriesLayoutKey]);

  // The plot draws in its own pixels: measure the width, follow resizes, and size the tooltip for its flip.
  useLayoutEffect(() => {
    const node = plot.current,
      bubble = tip.current;
    if (!node) return;
    const syncPlot = () => {
      const nextWidth = node.clientWidth;
      width.current = nextWidth;
      plotRect.current = null;
      setPlotWidth((current) => (current === nextWidth ? current : nextWidth));
      paintPaths();
      paintClip();
    };
    const syncTip = (entry?: ResizeObserverEntry) => {
      if (!bubble) return;
      const box = entry?.borderBoxSize?.[0];
      tipSize.current = box
        ? { w: box.inlineSize, h: box.blockSize }
        : { w: bubble.offsetWidth, h: bubble.offsetHeight };
      paintCursor();
    };
    if (bubble)
      tipSize.current = { w: bubble.offsetWidth, h: bubble.offsetHeight };
    syncPlot();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      let plotResized = false;
      let tipEntry: ResizeObserverEntry | undefined;
      for (const entry of entries) {
        if (entry.target === node) plotResized = true;
        else if (entry.target === bubble) tipEntry = entry;
      }
      if (tipEntry) {
        const box = tipEntry.borderBoxSize?.[0];
        tipSize.current = box
          ? { w: box.inlineSize, h: box.blockSize }
          : { w: bubble!.offsetWidth, h: bubble!.offsetHeight };
      }
      if (plotResized) syncPlot();
      else if (tipEntry) syncTip(tipEntry);
    });
    observer.observe(node);
    if (bubble) observer.observe(bubble);
    return () => observer.disconnect();
  }, [paintClip, paintCursor, paintPaths]);

  // New data morphs every line from the shape on screen, sampled on shared x positions so a range that gains or loses points still flows.
  const morph = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    const moves: {
      track: Track;
      xs: number[];
      from: number[];
      to: number[];
      target: Point[];
    }[] = [];
    for (const [key, target] of targets) {
      const track = tracks.current.get(key);
      if (!track) {
        tracks.current.set(key, {
          shape: target,
          presence: live.current.hidden.includes(key) ? 0 : 1,
          fade: null,
        });
        continue;
      }
      if (!track.shape.length || !target.length || reduced) {
        update(track, { shape: target });
        continue;
      }
      const xs = [...new Set([...grid, ...target.map(([x]) => x)])].sort(
        (a, b) => a - b,
      );
      moves.push({
        track,
        xs,
        from: xs.map((x) => valueAt(track.shape, x)),
        to: xs.map((x) => valueAt(target, x)),
        target,
      });
    }
    morph.current?.stop();
    if (!moves.length) {
      paintPaths();
      return;
    }
    morph.current = animate(0, 1, {
      ...settle,
      restDelta: 0.0005,
      onUpdate: (progress) => {
        for (const move of moves)
          update(move.track, {
            shape: move.xs.map((x, at): Point => [
              x,
              mixFinite(move.from[at]!, move.to[at]!, progress),
            ]),
          });
        paintPaths();
      },
      onComplete: () => {
        for (const move of moves) update(move.track, { shape: move.target });
        paintPaths();
      },
    });
    return () => morph.current?.stop();
  }, [paintPaths, reduced, targets]);

  // A hidden series flattens into the baseline as it fades; the ones that stay rescale around it.
  const hiddenKey = JSON.stringify(hidden);
  useEffect(() => {
    for (const [key, track] of tracks.current) {
      const to = hidden.includes(key) ? 0 : 1;
      if (track.presence === to) continue;
      track.fade?.stop();
      if (reduced) {
        update(track, { presence: to });
        continue;
      }
      update(track, {
        fade: animate(track.presence, to, {
          ...settle,
          onUpdate: (value) => {
            update(track, { presence: value });
            paintPaths();
          },
        }),
      });
    }
    paintPaths();
  }, [hiddenKey, paintPaths, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const map = tracks.current;
    return () => {
      for (const track of map.values()) track.fade?.stop();
    };
  }, []);

  useEffect(() => {
    if (reduced) {
      scale.min.jump(steady.min);
      scale.max.jump(steady.max);
      return;
    }
    const controls = [
      animateScaleValue(scale.min, steady.min),
      animateScaleValue(scale.max, steady.max),
    ];
    return () => controls.forEach((control) => control.stop());
  }, [reduced, scale.max, scale.min, steady]);

  // The lines draw left to right the first time the chart is seen with data.
  useEffect(() => {
    if (empty) return;
    if (reduced) {
      drawn.jump(1);
      return;
    }
    if (!inView || drawn.get() >= 1) return;
    const controls = animate(drawn, 1, draw);
    return () => controls.stop();
  }, [drawn, empty, inView, reduced]);

  // Direct drags move the crosshair 1:1 with the pointer; discrete hover/keyboard jumps glide smoothly.
  const wasScrubbing = useRef(false);
  const settleCursor = useCallback(
    (targetIndex: number | null) => {
      cursorAnimRef.current?.stop();
      cursorAnimRef.current = null;
      if (targetIndex === null) return;
      const to = last > 0 ? targetIndex / last : 0.5;
      if (reducedRef.current) {
        cursor.jump(to);
        paintCursor();
        return;
      }
      const controls = animate(cursor, to, glide);
      cursorAnimRef.current = controls;
    },
    [cursor, last, paintCursor],
  );
  useEffect(() => {
    if (index === null) {
      wasScrubbing.current = false;
      cursorAnimRef.current?.stop();
      cursorAnimRef.current = null;
      if (empty) {
        dragRef.current = null;
        directDragRef.current = false;
      }
      return;
    }
    if (directDragRef.current) {
      wasScrubbing.current = true;
      return;
    }
    const to = last > 0 ? index / last : 0.5;
    cursorAnimRef.current?.stop();
    cursorAnimRef.current = null;
    if (reduced || !wasScrubbing.current) {
      cursor.jump(to);
      paintCursor();
      tipSpringX.jump(tipTargetX.get());
      tipSpringY.jump(tipTargetY.get());
    }
    wasScrubbing.current = true;
    if (reduced) return;
    const controls = animate(cursor, to, glide);
    cursorAnimRef.current = controls;
    return () => {
      controls.stop();
      if (cursorAnimRef.current === controls) cursorAnimRef.current = null;
    };
  }, [
    cursor,
    empty,
    index,
    last,
    paintCursor,
    reduced,
    tipSpringX,
    tipSpringY,
    tipTargetX,
    tipTargetY,
  ]);
  useEffect(
    () => () => {
      cursorAnimRef.current?.stop();
    },
    [],
  );

  const onActive = useRef(onActiveChange);
  useLayoutEffect(() => {
    onActive.current = onActiveChange;
  });
  // Keep host readouts in sync with the selected datum, including metadata or
  // values outside the plotted series, without emitting for equivalent objects.
  const activeDatum = index === null ? null : (data[index] ?? null);
  const activeSignature = activeDatum
    ? JSON.stringify([
        activeDatum.key,
        activeDatum.label,
        activeDatum.axisLabel,
        Object.entries(activeDatum.values)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, value]) => [key, String(value)]),
      ])
    : "";
  useEffect(() => {
    onActive.current?.(index, activeDatum);
  }, [index, activeSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  const readRect = () => {
    const rect = plot.current?.getBoundingClientRect();
    plotRect.current = rect?.width
      ? { left: rect.left, width: rect.width }
      : null;
    return plotRect.current;
  };
  const selectActive = (next: number | null) => {
    if (next === activeRef.current) return;
    activeRef.current = next;
    setActive(next);
  };
  const pointAt = (clientX: number) => {
    const rect = plotRect.current ?? readRect();
    if (!rect?.width || last < 1) return Math.max(0, last);
    return clamp(
      Math.round(((clientX - rect.left) / rect.width) * last),
      0,
      last,
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && scrubbing) {
      event.preventDefault();
      selectActive(null);
      return;
    }
    const from = index ?? last + 1,
      page = Math.max(1, Math.round(data.length / 6));
    const next = (
      {
        ArrowLeft: from - 1,
        ArrowDown: from - 1,
        ArrowRight: index === null ? last : from + 1,
        ArrowUp: index === null ? last : from + 1,
        PageDown: from - page,
        PageUp: from + page,
        Home: 0,
        End: last,
      } as Record<string, number>
    )[event.key];
    if (next === undefined || empty) return;
    event.preventDefault();
    selectActive(clamp(next, 0, last));
  };
  const ratioAt = (clientX: number) => {
    const rect = plotRect.current ?? readRect();
    if (!rect?.width) return last > 0 ? 1 : 0.5;
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  };
  const trackDirectly = (clientX: number) => {
    cursorAnimRef.current?.stop();
    cursorAnimRef.current = null;
    const ratio = ratioAt(clientX);
    const unchanged = cursor.get() === ratio;
    cursor.jump(ratio);
    if (unchanged) paintCursor();
    selectActive(pointAt(clientX));
  };
  const releaseCapture = (target: HTMLDivElement, pointerId: number) => {
    if (target.hasPointerCapture?.(pointerId)) {
      try {
        target.releasePointerCapture(pointerId);
      } catch {}
    }
  };
  const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse")
      lastTouchAtRef.current = performance.now();
    const shouldRelease =
      dragRef.current !== null && event.pointerId === dragRef.current.pointerId;
    dragRef.current = null;
    directDragRef.current = false;
    plotRect.current = null;
    if (shouldRelease) releaseCapture(event.currentTarget, event.pointerId);
    selectActive(null);
  };
  const isSyntheticMouse = (event: PointerEvent<HTMLDivElement>) =>
    event.pointerType === "mouse" &&
    performance.now() - lastTouchAtRef.current < 500;
  const onPointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    if (empty || event.pointerType !== "mouse" || isSyntheticMouse(event))
      return;
    readRect();
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (empty) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (dragRef.current !== null) return;
    if (event.pointerType !== "mouse")
      lastTouchAtRef.current = performance.now();
    readRect();
    const isMouse = event.pointerType === "mouse";
    dragRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      axis: isMouse ? "horizontal" : "pending",
    };
    directDragRef.current = true;
    if (isMouse) {
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {}
    }
    trackDirectly(event.clientX);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (empty) return;
    const drag = dragRef.current;
    if (drag) {
      if (event.pointerId !== drag.pointerId) return;
      if (drag.pointerType === "mouse" && event.buttons === 0) {
        dragRef.current = null;
        directDragRef.current = false;
        releaseCapture(event.currentTarget, event.pointerId);
        settleCursor(activeRef.current);
        return;
      }
      if (drag.axis === "pending") {
        const dx = Math.abs(event.clientX - drag.startX);
        const dy = Math.abs(event.clientY - drag.startY);
        if (dy > 6 && dy > dx) {
          dragRef.current = null;
          directDragRef.current = false;
          plotRect.current = null;
          selectActive(null);
          return;
        }
        if (dx >= 4 && dx >= dy) {
          drag.axis = "horizontal";
          try {
            event.currentTarget.setPointerCapture?.(event.pointerId);
          } catch {}
        }
      }
      trackDirectly(event.clientX);
      return;
    }
    if (event.pointerType === "mouse" && !isSyntheticMouse(event)) {
      selectActive(pointAt(event.clientX));
    }
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse")
      lastTouchAtRef.current = performance.now();
    const drag = dragRef.current;
    if (drag && event.pointerId === drag.pointerId) {
      const wasMouse = drag.pointerType === "mouse";
      dragRef.current = null;
      directDragRef.current = false;
      releaseCapture(event.currentTarget, event.pointerId);
      if (!wasMouse) {
        plotRect.current = null;
        selectActive(null);
        return;
      }
      const rect = plot.current?.getBoundingClientRect();
      const inside =
        !!rect &&
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) {
        plotRect.current = null;
        selectActive(null);
      } else {
        settleCursor(activeRef.current);
      }
      return;
    }
    if (event.pointerType !== "mouse") {
      plotRect.current = null;
      selectActive(null);
    }
  };
  const onLostPointerCapture = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && event.pointerId === dragRef.current.pointerId) {
      dragRef.current = null;
      directDragRef.current = false;
      plotRect.current = null;
      selectActive(null);
    }
  };

  const format = (value: number, line: LineChartSeries) =>
    `${formatValue ? formatValue(value, line) : grouped.format(value)}${unit ? ` ${unit}` : ""}`;
  const reading = index === null ? null : data[index];
  const valueText = reading
    ? `${reading.label}: ${visible.map((line) => `${line.label} ${format(finiteOrZero(reading.values[line.key]), line)}`).join(", ")}`
    : empty
      ? emptyLabel
      : series.length === 1
        ? visible.length === 1
          ? "1 serie mostrada"
          : "0 series mostradas"
        : `${visible.length} de ${series.length} series mostradas`;
  const summary = empty
    ? `${label}. ${emptyLabel}.`
    : `${label}, ${
        data.length === 1
          ? data[0]!.label
          : `de ${data[0]!.label} a ${data[last]!.label}`
      }. ${visible.map((line) => `${line.label}, último valor ${format(finiteOrZero(data[last]!.values[line.key]), line)}`).join(". ")}.`;
  const picks = axisPicks(data, plotWidth);
  const allHidden = !empty && visible.length === 0;
  const tipX = reduced ? tipTargetX : tipSpringX,
    tipY = reduced ? tipTargetY : tipSpringY;
  const tipTransform = useTransform(
    () => `translate3d(${tipX.get()}px, ${tipY.get()}px, 0)`,
  );

  return (
    <figure
      ref={figure}
      className={[styles.figure, className].filter(Boolean).join(" ")}
      aria-label={label}
      aria-busy={loading || undefined}
    >
      {showLegend && (
        <div
          className={styles.legend}
          role="group"
          aria-label={`Series de ${label}`}
        >
          {series.map((line, at) => (
            <button
              key={line.key}
              type="button"
              className={styles.toggle}
              aria-pressed={!hidden.includes(line.key)}
              onClick={() => toggle(line.key)}
              style={{ "--series": colorOf(line, at) } as CSSProperties}
            >
              <span
                className={styles.swatch}
                data-dashed={line.dashed || undefined}
                aria-hidden="true"
              />
              <span className={styles.toggleLabel}>{line.label}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className={styles.chart}
        data-scrubbing={scrubbing || undefined}
        data-loading={loading || undefined}
      >
        <div
          ref={plot}
          className={styles.plot}
          style={{ height }}
          role={empty ? undefined : "slider"}
          tabIndex={empty ? -1 : 0}
          aria-label={`${label}, explorar por ${categoryLabel.toLowerCase()}`}
          aria-orientation={empty ? undefined : "horizontal"}
          aria-valuemin={empty ? undefined : 1}
          aria-valuemax={empty ? undefined : data.length}
          aria-valuenow={empty ? undefined : (index ?? last) + 1}
          aria-valuetext={empty ? undefined : valueText}
          onPointerEnter={onPointerEnter}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={onLostPointerCapture}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse" && !dragRef.current) {
              plotRect.current = null;
              selectActive(null);
            }
          }}
          onKeyDown={onKeyDown}
          onBlur={() => selectActive(null)}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible") && !empty)
              setActive((current) => current ?? last);
          }}
        >
          <svg
            className={styles.svg}
            width="100%"
            height={height}
            aria-hidden="true"
            focusable="false"
          >
            <defs>
              <clipPath id={`${uid}-draw`} clipPathUnits="userSpaceOnUse">
                <rect
                  ref={clip}
                  x={-8}
                  y={-16}
                  width={0}
                  height={height + 32}
                />
              </clipPath>
            </defs>
            <AnimatePresence initial={false}>
              {steady.ticks.slice(1).map((value) => (
                <Gridline
                  key={value}
                  value={value}
                  scale={scale}
                  height={height}
                  reduced={reduced}
                />
              ))}
            </AnimatePresence>
            <line
              className={styles.baseline}
              x1={0}
              x2="100%"
              y1={height - 0.5}
              y2={height - 0.5}
            />
            <line
              ref={crosshair}
              className={styles.crosshair}
              y1={TOP - 4}
              y2={height}
            />
            <g className={styles.series} clipPath={`url(#${uid}-draw)`}>
              {series.map((line, at) => (
                <g
                  key={line.key}
                  ref={(node) => {
                    if (node) groups.current.set(line.key, node);
                    else groups.current.delete(line.key);
                  }}
                  style={{ "--series": colorOf(line, at) } as CSSProperties}
                >
                  {(line.area ?? at === 0) && (
                    <path
                      ref={(node) => {
                        if (node) areas.current.set(line.key, node);
                        else areas.current.delete(line.key);
                      }}
                      className={styles.area}
                    />
                  )}
                  <path
                    ref={(node) => {
                      if (node) lines.current.set(line.key, node);
                      else lines.current.delete(line.key);
                    }}
                    className={styles.line}
                    data-dashed={line.dashed || undefined}
                  />
                </g>
              ))}
            </g>
            {series.map((line, at) => (
              <circle
                key={line.key}
                ref={(node) => {
                  if (node) dots.current.set(line.key, node);
                  else dots.current.delete(line.key);
                }}
                className={styles.dot}
                r={4}
                data-hidden={hidden.includes(line.key) || undefined}
                style={{ "--series": colorOf(line, at) } as CSSProperties}
              />
            ))}
          </svg>
          <motion.div
            ref={tip}
            className={styles.tooltip}
            style={{ transform: tipTransform }}
            aria-hidden="true"
          >
            <p className={styles.tipTitle}>
              {(reading ?? data[last])?.label ?? ""}
            </p>
            {visible.map((line) => (
              <p
                key={line.key}
                className={styles.tipRow}
                style={
                  {
                    "--series": colorOf(line, series.indexOf(line)),
                  } as CSSProperties
                }
              >
                <span
                  className={styles.tipSwatch}
                  data-dashed={line.dashed || undefined}
                />
                <span className={styles.tipName}>{line.label}</span>
                <span className={styles.tipValue}>
                  {format(
                    finiteOrZero((reading ?? data[last])?.values[line.key]),
                    line,
                  )}
                </span>
              </p>
            ))}
          </motion.div>
          <AnimatePresence initial={false}>
            {(empty || allHidden) && !loading && (
              <motion.p
                key={empty ? "empty" : "hidden"}
                className={styles.message}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{
                  opacity: 0,
                  transition: reduced ? reducedFade : fadeFast,
                }}
                transition={
                  reduced
                    ? reducedFade
                    : {
                        duration: duration.fast,
                        ease: [...ease.enter],
                      }
                }
              >
                {empty ? emptyLabel : "Selecciona una serie para mostrar"}
              </motion.p>
            )}
            {loading && empty && (
              <motion.span
                key="skeleton"
                className={styles.skeleton}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{
                  opacity: 0,
                  transition: reduced ? reducedFade : fadeFast,
                }}
                transition={
                  reduced
                    ? reducedFade
                    : {
                        duration: duration.fast,
                        ease: [...ease.enter],
                      }
                }
                aria-hidden="true"
              />
            )}
          </AnimatePresence>
        </div>
        <div className={styles.gutter} aria-hidden="true">
          <AnimatePresence initial={false}>
            {steady.ticks.map((value) => (
              <TickLabel
                key={value}
                value={value}
                scale={scale}
                height={height}
                format={formatTick}
                reduced={reduced}
              />
            ))}
          </AnimatePresence>
        </div>
        <div className={styles.axis} aria-hidden="true">
          {picks.map((at) => {
            const share = last > 0 ? at / last : 0.5;
            return (
              <span
                key={`${data[at]!.key}:${data[at]!.axisLabel}`}
                className={styles.axisLabel}
                style={{
                  left: `${share * 100}%`,
                  transform: `translateX(${-share * 100}%)`,
                }}
              >
                {data[at]!.axisLabel}
              </span>
            );
          })}
        </div>
      </div>
      <p className={styles.srOnly}>{summary}</p>
      {!empty && (
        <div className={styles.srOnly}>
          <table>
            <caption>{label}</caption>
            <thead>
              <tr>
                <th scope="col">{categoryLabel}</th>
                {series.map((line) => (
                  <th key={line.key} scope="col">
                    {line.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((item) => (
                <tr key={item.key}>
                  <th scope="row">{item.label}</th>
                  {series.map((line) => (
                    <td key={line.key}>
                      {format(finiteOrZero(item.values[line.key]), line)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.srOnly} aria-live="polite" aria-atomic="true">
        {loading ? "Cargando" : ""}
      </p>
    </figure>
  );
}

export default LineChart;
