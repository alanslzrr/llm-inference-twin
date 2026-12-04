"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useInView,
  useMotionValue,
  useMotionValueEvent,
  useTransform,
  type Variants,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./sparkline.module.css";

export interface SparklineProps {
  data: number[];
  label: string;
  value?: string;
  change?: string;
  tone?: "accent" | "success" | "warning" | "danger";
  width?: number;
  height?: number;
  /** One label per point, such as a date. It replaces the change while that point is scrubbed. */
  labels?: string[];
  /** Formats a scrubbed point for the headline. Defaults to a grouped number. */
  formatValue?: (value: number, index: number) => string;
  /** Optional fixed bounds for comparing values on a consistent vertical scale. */
  domain?: readonly [min: number, max: number];
  /** A quiet neutral fill under the line. */
  area?: boolean;
  /** Pointer and keyboard scrubbing through the points. */
  interactive?: boolean;
}

/** Copy that holds a number enters from the side it moved toward: a larger value rises from below, a smaller one drops from above. */
const rise: Variants = {
  hidden: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${0.3 * direction}em)`,
    filter: `blur(${motionTokens.blur.soft}px)`,
  }),
  shown: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: {
      duration: motionTokens.duration.standard,
      ease: [...motionTokens.ease.enter],
    },
  },
  gone: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${-0.3 * direction}em)`,
    filter: `blur(${motionTokens.blur.subtle}px)`,
    transition: {
      duration: motionTokens.duration.exit,
      ease: [...motionTokens.ease.exit],
    },
  }),
};
const fade: Variants = {
  hidden: { opacity: 0, transform: "translateY(0em)", filter: "blur(0px)" },
  shown: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: {
      duration: motionTokens.duration.instant,
      ease: [...motionTokens.ease.standard],
    },
  },
  gone: {
    opacity: 0,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transition: {
      duration: motionTokens.duration.instant,
      ease: [...motionTokens.ease.standard],
    },
  },
};
const amountIn = (text: string) =>
  Number(
    text
      .replace(/,/g, "")
      .replace(/−/g, "-")
      .match(/-?\d+(?:\.\d+)?/)?.[0] ?? NaN,
  );
const grouped = new Intl.NumberFormat("es");
/** The first draw: one smooth stroke that responds immediately and settles cleanly. */
const draw = {
  duration: motionTokens.duration.considered * 1.4,
  ease: [...motionTokens.ease.standard],
} as const;
const quick = {
  duration: motionTokens.duration.fast,
  ease: [...motionTokens.ease.enter],
} as const;
const quickOut = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.exit],
} as const;
const reducedFade = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
} as const;
const glide = (() => {
  const { visualDuration, bounce } = motionTokens.spring.snappy;
  const root = (2 * Math.PI) / (visualDuration * 1.2);
  return {
    type: "spring" as const,
    stiffness: root * root,
    damping: 2 * (1 - bounce) * root,
    restDelta: 0.0001,
    restSpeed: 0.0002,
  };
})();

type Chunk = { slot: string; key: string; text: string };
/** A number keeps its unchanged digits still, keyed by place from the right. Words key on everything up to them, so only the first changed word and what follows it roll. */
function chunksOf(text: string, whole: boolean): Chunk[] {
  if (!text) return [];
  if (whole) return [{ slot: "all", key: text, text }];
  if (!/\p{L}/u.test(text))
    return [...text].map((char, index, all) => ({
      slot: `n${all.length - index}`,
      key: char,
      text: char,
    }));
  const words = text.split(/(?<=\s)/);
  return words.map((word, index) => ({
    slot: `w${index}`,
    key: words.slice(0, index + 1).join(""),
    text: word,
  }));
}

/** Text that changes rolls in place without animating layout width. */
function Roll({
  text,
  direction,
  whole = false,
  tone,
}: {
  text: string;
  direction?: number;
  whole?: boolean;
  tone?: string;
}) {
  const reduceMotion = useLiveReducedMotion();
  const [shown, setShown] = useState({ text, direction: 1 });
  if (shown.text !== text)
    setShown({
      text,
      direction: direction ?? (amountIn(text) < amountIn(shown.text) ? -1 : 1),
    });
  const numeric = !whole && !/\p{L}/u.test(text);
  const variants = reduceMotion ? fade : rise;
  const anchor = numeric ? "right" : "left";
  return (
    <span
      className={styles.roll}
      data-end={numeric || undefined}
      data-whole={whole || undefined}
    >
      {/* Expose the current text once while decorative pieces animate in and out. */}
      <span className={styles.srOnly}>{text}</span>
      <span className={styles.track} aria-hidden="true">
        <AnimatePresence
          key={reduceMotion ? "reduced" : "normal"}
          mode="popLayout"
          initial={false}
          custom={shown.direction}
          anchorX={anchor}
        >
          {chunksOf(text, whole).map((chunk) => (
            <motion.span
              key={chunk.slot}
              className={styles.slot}
              custom={shown.direction}
              variants={variants}
              initial="hidden"
              animate="shown"
              exit="gone"
            >
              <AnimatePresence
                mode="popLayout"
                initial={false}
                custom={shown.direction}
                anchorX={anchor}
              >
                <motion.span
                  key={`${tone ?? ""}${chunk.key}`}
                  className={tone ? `${styles.glyph} ${tone}` : styles.glyph}
                  custom={shown.direction}
                  variants={variants}
                  initial="hidden"
                  animate="shown"
                  exit="gone"
                >
                  {chunk.text}
                </motion.span>
              </AnimatePresence>
            </motion.span>
          ))}
        </AnimatePresence>
      </span>
    </span>
  );
}

type Point = [number, number];
/** Space kept above the highest and below the lowest point, and half the line width. */
const inset = 5,
  cap = 1.25;
const grid = Array.from({ length: 161 }, (_, index) => index / 160);

/** A smooth line through every point, sampled densely in unit space (x and y both 0 to 1, y up). Monotone cubic tangents keep it from swinging past the data. */
function curveFor(data: number[], lower?: number, upper?: number): Point[] {
  const fixed =
    lower !== undefined &&
    upper !== undefined &&
    Number.isFinite(lower) &&
    Number.isFinite(upper) &&
    upper > lower;
  const min = fixed ? lower : Math.min(...data);
  const max = fixed ? upper : Math.max(...data);
  const span = max - min;
  const ys = data.map((value) =>
    Number.isFinite(span) && span > 0
      ? Math.min(1, Math.max(0, (value - min) / span))
      : 0.5,
  );
  const last = ys.length - 1,
    step = 1 / last;
  const slopes = ys.slice(1).map((y, index) => (y - ys[index]!) / step);
  const tangents = ys.map((_, index) =>
    index === 0 || index === last
      ? slopes[0]!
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
  }
  const samples = Math.max(1, Math.min(16, Math.round(128 / last)));
  const points: Point[] = [];
  for (let index = 0; index < last; index++)
    for (let sample = 0; sample < samples; sample++) {
      const t = sample / samples,
        t2 = t * t,
        t3 = t2 * t;
      const y =
        (2 * t3 - 3 * t2 + 1) * ys[index]! +
        (t3 - 2 * t2 + t) * step * tangents[index]! +
        (3 * t2 - 2 * t3) * ys[index + 1]! +
        (t3 - t2) * step * tangents[index + 1]!;
      points.push([(index + t) * step, Math.min(1, Math.max(0, y))]);
    }
  points.push([1, ys[last]!]);
  return points;
}

/** Height of the sampled line at x, straight between samples. */
function heightAt(shape: Point[], x: number) {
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
  return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** Shape paths and cumulative arc lengths, computed only when the curve or plot size changes. */
function shapeGeometry(shape: Point[], w: number, h: number) {
  const toY = (y: number) => inset + (1 - y) * (h - inset * 2);
  const points = shape.map(([x, y]): Point => [x * w, toY(y)]);
  const pairs = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`);
  const cumLen = new Float64Array(points.length);
  for (let index = 1; index < points.length; index++) {
    cumLen[index] =
      cumLen[index - 1]! +
      Math.hypot(
        points[index]![0] - points[index - 1]![0],
        points[index]![1] - points[index - 1]![1],
      );
  }
  return {
    points,
    cumLen,
    line: pairs.join(" "),
    trail: `M${pairs.join("L")}`,
    fill: `M${pairs.join("L")}L${w},${h}L0,${h}Z`,
  };
}

/** Cursor coordinates on the current curve without rebuilding path strings. */
function cursorGeometry(shape: Point[], w: number, h: number, at: number) {
  const toY = (y: number) => inset + (1 - y) * (h - inset * 2);
  const cx = at * w,
    cy = toY(heightAt(shape, at));
  return { dot: `${cx},${cy} ${cx},${cy}`, cx };
}

/** Where the pen is along the line once `progress` of its length is drawn, using precomputed arc lengths. */
function tipAt(points: Point[], cumLen: Float64Array, progress: number) {
  const lastIndex = points.length - 1;
  if (lastIndex <= 0) return points[0]?.[0] ?? 0;
  const total = cumLen[lastIndex]!;
  if (total <= 0) return points[lastIndex]![0];
  const target = progress * total;
  let low = 0,
    high = lastIndex;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (cumLen[middle]! < target) low = middle;
    else high = middle;
  }
  const segLen = cumLen[high]! - cumLen[low]!;
  const from = points[low]![0];
  return (
    from +
    (points[high]![0] - from) * (segLen ? (target - cumLen[low]!) / segLen : 1)
  );
}

export function Sparkline({
  data: rawData,
  label,
  value,
  change,
  tone = "accent",
  width = 160,
  height = 52,
  labels: rawLabels,
  formatValue,
  domain,
  area = true,
  interactive = true,
}: SparklineProps) {
  const { data, labels } = useMemo(() => {
    const nextData: number[] = [];
    const nextLabels: string[] | undefined = rawLabels ? [] : undefined;
    rawData.forEach((entry, at) => {
      if (!Number.isFinite(entry)) return;
      nextData.push(entry);
      if (nextLabels) nextLabels.push(rawLabels![at] ?? "");
    });
    return { data: nextData, labels: nextLabels };
  }, [rawData, rawLabels]);
  // A duplicate point is only a drawing fallback, never a public reading.
  const empty = data.length === 0;
  const safeData = data.length > 1 ? data : [data[0] ?? 0, data[0] ?? 0];
  const last = Math.max(0, data.length - 1);
  const key = safeData.join(",");
  const [lower, upper] = domain ?? [];
  const target = useMemo(
    () => curveFor(key.split(",").map(Number), lower, upper),
    [key, lower, upper],
  );
  const description =
    `${label}: ${value ?? (empty ? "Sin datos" : data[last])}. ${change ?? ""}`.trim();
  const uid = `sparkline${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = useRef<HTMLElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const reduceMotion = useLiveReducedMotion();
  const [box, setBox] = useState({ w: width, h: height });
  const [active, setActive] = useState<number | null>(null);
  if ((empty || !interactive) && active !== null) setActive(null);
  const [landed, setLanded] = useState(false);
  const index =
    active === null || empty || !interactive ? null : Math.min(active, last);
  const [moved, setMoved] = useState({ index, direction: 1 });
  if (moved.index !== index)
    setMoved({
      index,
      direction:
        index === null || moved.index === null
          ? 1
          : Math.sign(index - moved.index) || 1,
    });

  const [firstShape] = useState(() => shapeGeometry(target, width, height));
  const [firstCursor] = useState(() =>
    cursorGeometry(target, width, height, 1),
  );
  const shape = useRef(target);
  const size = useRef(box);
  const cachedCurve = useRef({
    points: firstShape.points,
    cumLen: firstShape.cumLen,
  });
  const plotRect = useRef<{ left: number; width: number } | null>(null);
  const activeRef = useRef<number | null>(active);
  const reducedRef = useRef(reduceMotion);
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
    reducedRef.current = reduceMotion;
  });
  const drawn = useMotionValue(0),
    cursor = useMotionValue(1);
  const line = useMotionValue(firstShape.line),
    trail = useMotionValue(firstShape.trail),
    fill = useMotionValue(firstShape.fill),
    dot = useMotionValue(firstCursor.dot);
  const cursorX = useMotionValue(firstCursor.cx),
    lit = useMotionValue(firstCursor.cx + cap + 16),
    dim = useMotionValue(firstCursor.cx + cap),
    reveal = useMotionValue(0);
  const lineOpacity = useTransform(drawn, (progress) =>
    progress > 0.001 ? 1 : 0,
  );

  // Split writers so cursor scrubbing and draw-in never rebuild SVG path strings or arc lengths every frame.
  const paintCursor = useCallback(() => {
    const { w, h } = size.current;
    const next = cursorGeometry(shape.current, w, h, cursor.get());
    dot.set(next.dot);
    cursorX.set(next.cx);
    lit.set(next.cx + cap + 16);
    dim.set(next.cx + cap);
  }, [cursor, cursorX, dim, dot, lit]);

  const paintReveal = useCallback(() => {
    const { w } = size.current;
    const progress = drawn.get();
    const { points, cumLen } = cachedCurve.current;
    reveal.set(progress >= 1 ? w + 32 : tipAt(points, cumLen, progress) + 16);
  }, [drawn, reveal]);

  const paintShape = useCallback(() => {
    const { w, h } = size.current;
    const next = shapeGeometry(shape.current, w, h);
    cachedCurve.current = { points: next.points, cumLen: next.cumLen };
    line.set(next.line);
    trail.set(next.trail);
    fill.set(next.fill);
    paintCursor();
    paintReveal();
  }, [fill, line, paintCursor, paintReveal, trail]);

  useMotionValueEvent(cursor, "change", paintCursor);
  useMotionValueEvent(drawn, "change", paintReveal);

  // The chart draws in its own pixels: measure the width, keep the height in proportion.
  useLayoutEffect(() => {
    const node = plot.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? node.clientWidth;
      plotRect.current = null;
      if (w)
        setBox((current) =>
          Math.abs(current.w - w) < 0.5
            ? current
            : { w, h: (w * height) / width },
        );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [height, width]);
  useLayoutEffect(() => {
    size.current = box;
    paintShape();
  }, [box, paintShape]);

  // The line draws left to right once it is seen, the fill follows the pen, then the end dot lands.
  useEffect(() => {
    // Reduced motion shows the finished line at once; the dot lands a frame later, after hydration has matched the server.
    if (reduceMotion) {
      drawn.jump(1);
      const frame = requestAnimationFrame(() => setLanded(true));
      return () => cancelAnimationFrame(frame);
    }
    if (!inView) return;
    const controls = animate(drawn, 1, {
      ...draw,
      onComplete: () => setLanded(true),
    });
    return () => controls.stop();
  }, [drawn, inView, reduceMotion]);

  // New data morphs the line from the shape on screen, sampled on shared x positions so a series that gains or loses points still flows.
  useEffect(() => {
    const from = shape.current;
    if (from === target) return;
    if (reduceMotion) {
      shape.current = target;
      paintShape();
      return;
    }
    const xs = [...new Set([...grid, ...target.map(([x]) => x)])].sort(
      (a, b) => a - b,
    );
    const start = xs.map((x) => heightAt(from, x)),
      goal = xs.map((x) => heightAt(target, x));
    const controls = animate(0, 1, {
      ...motionTokens.spring.smooth,
      onUpdate: (progress) => {
        shape.current = xs.map((x, at): Point => [
          x,
          start[at]! + (goal[at]! - start[at]!) * progress,
        ]);
        paintShape();
      },
      onComplete: () => {
        shape.current = target;
        paintShape();
      },
    });
    return () => controls.stop();
  }, [paintShape, reduceMotion, target]);

  // Direct drags follow the pointer 1:1 along the line; discrete jumps and release-to-rest glide smoothly.
  const settleCursor = useCallback(
    (targetIndex: number | null) => {
      cursorAnimRef.current?.stop();
      cursorAnimRef.current = null;
      const to = targetIndex === null || last === 0 ? 1 : targetIndex / last;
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
    if (directDragRef.current) return;
    if (empty || !interactive) {
      dragRef.current = null;
      directDragRef.current = false;
    }
    const to = index === null || last === 0 ? 1 : index / last;
    cursorAnimRef.current?.stop();
    cursorAnimRef.current = null;
    if (reduceMotion) {
      cursor.jump(to);
      paintCursor();
      return;
    }
    const controls = animate(cursor, to, glide);
    cursorAnimRef.current = controls;
    return () => {
      controls.stop();
      if (cursorAnimRef.current === controls) cursorAnimRef.current = null;
    };
  }, [cursor, empty, index, interactive, last, paintCursor, reduceMotion]);
  useEffect(
    () => () => {
      cursorAnimRef.current?.stop();
    },
    [],
  );

  const scrubbing = index !== null;
  const format = (at: number) =>
    formatValue ? formatValue(data[at]!, at) : grouped.format(data[at]!);
  const point = empty ? "" : format(index ?? last),
    when = labels?.[index ?? last];
  const headline = value === undefined ? undefined : scrubbing ? point : value;
  const aside =
    index === null
      ? (change ?? "")
      : value === undefined
        ? [point, when].filter(Boolean).join(" · ")
        : (when ?? `${index + 1} de ${last + 1}`);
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
    return rect?.width
      ? Math.max(
          0,
          Math.min(
            last,
            Math.round(((clientX - rect.left) / rect.width) * last),
          ),
        )
      : last;
  };
  const ratioAt = (clientX: number) => {
    const rect = plotRect.current ?? readRect();
    if (!rect?.width) return 1;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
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
  const isSyntheticMouse = (event: PointerEvent<HTMLDivElement>) =>
    event.pointerType === "mouse" &&
    performance.now() - lastTouchAtRef.current < 500;
  const finishToRest = () => {
    const wasNull = activeRef.current === null;
    selectActive(null);
    if (wasNull) settleCursor(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && scrubbing) {
      event.preventDefault();
      selectActive(null);
      return;
    }
    const from = index ?? last,
      page = Math.max(1, Math.round((last + 1) / 6));
    const next = (
      {
        ArrowLeft: from - 1,
        ArrowDown: from - 1,
        ArrowRight: from + 1,
        ArrowUp: from + 1,
        PageDown: from - page,
        PageUp: from + page,
        Home: 0,
        End: last,
      } as Record<string, number>
    )[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectActive(Math.max(0, Math.min(last, next)));
  };
  const scrub =
    interactive && !empty
      ? {
          role: "slider",
          tabIndex: 0,
          "aria-label": `${label}, explorar valores`,
          "aria-valuemin": 1,
          "aria-valuemax": last + 1,
          "aria-valuenow": (index ?? last) + 1,
          "aria-valuetext": `${when ?? (index === null ? "Último" : `Punto ${index + 1} de ${last + 1}`)}: ${point}`,
          onPointerEnter: (event: PointerEvent<HTMLDivElement>) => {
            if (event.pointerType !== "mouse" || isSyntheticMouse(event))
              return;
            readRect();
          },
          onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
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
          },
          onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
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
                  finishToRest();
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
          },
          onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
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
                finishToRest();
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
                finishToRest();
              } else {
                settleCursor(activeRef.current);
              }
              return;
            }
            if (event.pointerType !== "mouse") {
              plotRect.current = null;
              finishToRest();
            }
          },
          onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
            if (event.pointerType === "mouse" && !dragRef.current) {
              plotRect.current = null;
              finishToRest();
            }
          },
          onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
            if (event.pointerType !== "mouse")
              lastTouchAtRef.current = performance.now();
            const shouldRelease =
              dragRef.current !== null &&
              event.pointerId === dragRef.current.pointerId;
            dragRef.current = null;
            directDragRef.current = false;
            plotRect.current = null;
            if (shouldRelease)
              releaseCapture(event.currentTarget, event.pointerId);
            finishToRest();
          },
          onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => {
            if (
              dragRef.current &&
              event.pointerId === dragRef.current.pointerId
            ) {
              dragRef.current = null;
              directDragRef.current = false;
              plotRect.current = null;
              finishToRest();
            }
          },
          onBlur: () => selectActive(null),
          onKeyDown,
        }
      : {};
  return (
    <figure ref={ref} className={styles.figure} aria-label={description}>
      <figcaption className={styles.caption}>
        <span className={styles.label} title={label}>
          <Roll text={label} whole />
        </span>
        {headline !== undefined && (
          <strong>
            <Roll text={headline} />
          </strong>
        )}
        <small className={styles[tone]}>
          <Roll
            text={aside}
            direction={scrubbing ? moved.direction : undefined}
            tone={scrubbing ? styles.point : undefined}
          />
        </small>
      </figcaption>
      <div
        ref={plot}
        className={styles.plot}
        data-interactive={(interactive && !empty) || undefined}
        {...scrub}
      >
        <svg
          className={styles.chart}
          style={{ visibility: empty ? "hidden" : undefined }}
          viewBox={`0 0 ${box.w} ${box.h}`}
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <clipPath id={`${uid}-lit`} clipPathUnits="userSpaceOnUse">
              <motion.rect x={-16} y={-16} width={lit} height={box.h + 32} />
            </clipPath>
            <clipPath id={`${uid}-dim`} clipPathUnits="userSpaceOnUse">
              <motion.rect
                x={dim}
                y={-16}
                width={box.w + 32}
                height={box.h + 32}
              />
            </clipPath>
            <clipPath id={`${uid}-fill`} clipPathUnits="userSpaceOnUse">
              <motion.rect x={-16} y={-16} width={reveal} height={box.h + 32} />
            </clipPath>
          </defs>
          {area && (
            <motion.path
              className={`${styles.area} ${styles[tone]}`}
              d={fill}
              clipPath={`url(#${uid}-fill)`}
            />
          )}
          <line
            className={styles.baseline}
            x1="0"
            y1={box.h - 0.5}
            x2={box.w}
            y2={box.h - 0.5}
          />
          {/* While scrubbing, the stretch after the cursor dims, as if the later points have not happened yet. */}
          <motion.path
            className={styles.trail}
            d={trail}
            clipPath={`url(#${uid}-dim)`}
            initial={false}
            animate={{ opacity: scrubbing && landed ? 1 : 0 }}
            transition={
              reduceMotion ? reducedFade : scrubbing ? quick : quickOut
            }
          />
          <motion.polyline
            className={[styles.line, styles[tone]].join(" ")}
            points={line}
            clipPath={`url(#${uid}-lit)`}
            style={{ pathLength: drawn, opacity: lineOpacity }}
          />
          <motion.line
            className={styles.cursor}
            x1={cursorX}
            x2={cursorX}
            y1={0}
            y2={box.h}
            initial={false}
            animate={{ opacity: scrubbing ? 1 : 0 }}
            transition={
              reduceMotion ? reducedFade : scrubbing ? quick : quickOut
            }
          />
          {/* A zero-length round-capped stroke is a true circle, and it takes the line's colour. It rests on the latest point and becomes the scrub handle. */}
          <motion.polyline
            className={[styles.end, styles[tone]].join(" ")}
            points={dot}
            initial={false}
            animate={{
              opacity: landed ? 1 : 0,
              strokeWidth: landed ? (scrubbing ? 10 : 7) : 6.4,
            }}
            transition={
              reduceMotion
                ? { opacity: reducedFade, strokeWidth: { duration: 0 } }
                : { opacity: quick, strokeWidth: motionTokens.spring.snappy }
            }
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </figure>
  );
}

export default Sparkline;
