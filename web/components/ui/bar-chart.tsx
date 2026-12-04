"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  AnimatePresence,
  animate,
  cancelFrame,
  frame,
  motion,
  useInView,
  useMotionValue,
  usePresence,
  useTransform,
  type MotionValue,
  type Variants,
} from "motion/react";
import { motionTokens, staggerDelay, staggerSpan } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./bar-chart.module.css";

export interface BarChartDatum {
  /** Stable identity, such as an ISO date. A bar whose key survives a data change keeps its place, so switching ranges morphs instead of redrawing. */
  key: string;
  /** Full label for the headline and screen readers, such as "Tue, Sep 15". */
  label: string;
  /** Short label under the bar, such as "T" or "Sep 14". Leave it out to keep the axis quiet. */
  axisLabel?: string;
  value: number;
}

/** Use a bar chart for one measure across a run of days, weeks, or months, when people compare each period against the rest and against the average. */
export interface BarChartProps {
  data: BarChartDatum[];
  /** What is measured, such as "Active minutes". Names the chart for assistive technology. */
  label: string;
  /** The range on show, such as "Sep 15–21, 2026". It rests under the headline. */
  period: string;
  /** Unit after each value, such as "min". */
  unit?: string;
  /** Headline label at rest, above the average. */
  averageLabel?: string;
  /** Headline label while a bar is scrubbed. */
  valueLabel?: string;
  /** Header of the first column in the data table read by screen readers. */
  categoryLabel?: string;
  /** Draws the average as a reference line that springs to each new range. */
  showAverage?: boolean;
  /** Optional headline value at rest; defaults to the arithmetic mean of data. */
  summaryValue?: number;
  /** Plot height in pixels. */
  height?: number;
  formatValue?: (value: number) => string;
}

const { spring, duration, ease, blur } = motionTokens;
/** Motion drops inherited velocity on time-defined springs, so values that retarget mid-flight run the same springs written as stiffness and damping. */
const physical = (
  { visualDuration, bounce }: { visualDuration: number; bounce: number },
  restDelta = 0.01,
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
const grow = physical(spring.morph);
const glide = physical(spring.snappy);
/** The zoom runs in fractions of the plot, so it rests far below a pixel. */
const zoom = physical(spring.smooth, 0.00001);
const collapse = physical({ visualDuration: duration.exit, bounce: 0 });
const fadeFast = {
  duration: duration.instant,
  ease: [...ease.exit],
} as const;
const reducedFade = {
  duration: duration.instant,
  ease: [...ease.standard],
} as const;
/** Starts animations on the next frame, so the render that caused them never swallows a spring's first frames. Returns a cleanup. */
function soon(start: () => { stop: () => void }) {
  let controls: { stop: () => void } | null = null;
  const run = () => {
    controls = start();
  };
  frame.update(run);
  return () => {
    cancelFrame(run);
    controls?.stop();
  };
}

/** Keep springs numerically bounded when finite values approach the floating-point limit. */
function animateAmount(
  value: MotionValue<number>,
  target: number,
  options: ReturnType<typeof physical> & {
    delay?: number;
    onComplete?: () => void;
  },
) {
  const start = value.get();
  if (Math.max(Math.abs(start), Math.abs(target)) < 1e300)
    return animate(value, target, options);
  return animate(0, 1, {
    ...options,
    onUpdate(progress) {
      const t = clamp(progress, 0, 1);
      value.set(start * (1 - t) + target * t);
    },
    onComplete() {
      value.set(target);
      options.onComplete?.();
    },
  });
}

/** Average finite values without overflowing an intermediate sum. */
function averageOf(data: BarChartDatum[]) {
  if (!data.length) return 0;
  const total = data.reduce((sum, item) => sum + item.value, 0);
  if (Number.isFinite(total)) return total / data.length;
  const magnitude = data.reduce(
    (max, item) => Math.max(max, Math.abs(item.value)),
    0,
  );
  if (!Number.isFinite(magnitude) || magnitude === 0)
    return total / data.length;
  return (
    (data.reduce((sum, item) => sum + item.value / magnitude, 0) /
      data.length) *
    magnitude
  );
}

/** Room above the top gridline, the share of each slot a bar fills, its widest size, and the radius of its data end. */
const TOP = 12,
  FILL = 0.58,
  MAX_BAR = 28,
  RADIUS = 4;
const grouped = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** Clean gridlines: the smallest step of 1, 2, 3, or 5 that covers the data in four rows or fewer, so shared steps survive a range change. */
function scaleFor(max: number) {
  const safe = Math.max(max, 1);
  const magnitude = 10 ** Math.floor(Math.log10(safe / 4));
  for (const factor of [1, 2, 3, 5, 10]) {
    const step = factor * magnitude,
      rows = Math.ceil(safe / step);
    if (rows <= 4 && Number.isFinite(rows * step))
      return {
        top: rows * step,
        ticks: Array.from({ length: rows + 1 }, (_, row) => row * step),
      };
  }
  return { top: safe, ticks: [0, safe] };
}

/** A column that grows from a square baseline to a softly rounded data end. */
function barPath(x: number, w: number, h: number, base: number) {
  if (w <= 0 || h <= 0.01)
    return `M${x.toFixed(2)} ${base}H${(x + Math.max(w, 0)).toFixed(2)}Z`;
  const r = Math.min(RADIUS, w / 2, h),
    top = base - h,
    f = (value: number) => value.toFixed(2);
  return `M${f(x)} ${base}V${f(top + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(top)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(top + r)}V${base}Z`;
}

/** Slots count back from the latest bar, so the newest day stays pinned right while a longer range zooms out to the left. */
function usePlace(place: number, reduced: boolean) {
  const value = useMotionValue(place);
  useEffect(() => {
    if (value.get() === place) return;
    if (reduced) {
      value.jump(place);
      return;
    }
    return soon(() => animate(value, place, settle));
  }, [place, reduced, value]);
  return value;
}

type Frame = { width: MotionValue<number>; unit: MotionValue<number> };
const centerOf = ({ width, unit }: Frame, place: number) =>
  width.get() - (place + 0.5) * width.get() * unit.get();

const BarMotionContext = createContext(false);

function Bar({
  id,
  place,
  value,
  delay,
  shown,
  active,
  frame,
  scale,
  height,
  reduced,
}: {
  id: string;
  place: number;
  value: number;
  delay: number;
  shown: boolean;
  active: boolean;
  frame: Frame;
  scale: MotionValue<number>;
  height: number;
  reduced: boolean;
}) {
  const liveReduced = useContext(BarMotionContext);
  const reduceMotion = reduced || liveReduced;
  const [isPresent, safeToRemove] = usePresence();
  const amount = useMotionValue(0);
  const slot = usePlace(place, reduceMotion);
  const [firstDelay] = useState(delay);
  const grown = useRef(false);
  const remove = useRef(safeToRemove);
  useEffect(() => {
    remove.current = safeToRemove;
  }, [safeToRemove]);

  // A bar grows once it is seen, each a beat after its neighbour; later values settle without a delay.
  useEffect(() => {
    if (!isPresent) return;
    if (reduceMotion) {
      amount.jump(value);
      grown.current = true;
      return;
    }
    if (!shown) return;
    const first = !grown.current;
    grown.current = true;
    return soon(() =>
      animateAmount(
        amount,
        value,
        first ? { ...grow, delay: firstDelay } : settle,
      ),
    );
  }, [amount, firstDelay, isPresent, reduceMotion, shown, value]);

  // A leaving bar sinks into the baseline, faster than a bar grows, while the zoom carries it out of the plot.
  useEffect(() => {
    if (isPresent) return;
    if (reduceMotion) {
      remove.current?.();
      return;
    }
    return soon(() =>
      animateAmount(amount, 0, {
        ...collapse,
        onComplete: () => remove.current?.(),
      }),
    );
  }, [amount, isPresent, reduceMotion]);

  const d = useTransform(() => {
    const w = frame.width.get() * frame.unit.get(),
      size = Math.min(w * FILL, MAX_BAR),
      center = centerOf(frame, slot.get());
    return barPath(
      center - size / 2,
      size,
      (amount.get() / scale.get()) * (height - TOP),
      height,
    );
  });
  return (
    <motion.path
      className={styles.bar}
      data-key={id}
      data-active={active || undefined}
      d={d}
    />
  );
}

/** A value on the axis: its gridline and label ride the scale, so a taller range slides them down while new rows fade in above. */
function useRowY(value: number, scale: MotionValue<number>, height: number) {
  return useTransform(
    () => Math.round(height - (value / scale.get()) * (height - TOP)) + 0.5,
  );
}

function Gridline({
  value,
  scale,
  height,
  reduced,
}: {
  value: number;
  scale: MotionValue<number>;
  height: number;
  reduced: boolean;
}) {
  const y = useRowY(value, scale, height);
  if (value === 0) return null;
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
  avoid,
  format,
  reduced,
}: {
  value: number;
  scale: MotionValue<number>;
  height: number;
  avoid: MotionValue<number> | null;
  format: (value: number) => string;
  reduced: boolean;
}) {
  const y = useRowY(value, scale, height);
  const transform = useTransform(() => `translate3d(0, ${y.get()}px, 0)`);
  // A tick label makes way where the average label sits beside it.
  const opacity = useTransform(() =>
    avoid ? clamp((Math.abs(y.get() - avoid.get()) - 10) / 6, 0, 1) : 1,
  );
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
      <motion.span className={styles.tickText} style={{ opacity }}>
        {format(value)}
      </motion.span>
    </motion.span>
  );
}

function AxisLabel({
  text,
  size,
  shift,
  place,
  frame,
  reduced,
}: {
  text: string;
  size: number;
  shift: number;
  place: number;
  frame: Frame;
  reduced: boolean;
}) {
  const slot = usePlace(place, reduced);
  // Centred under its bar and carried by the zoom. A label at either end keeps the nudge that holds it inside the settled plot.
  const transform = useTransform(
    () =>
      `translate3d(${centerOf(frame, slot.get()) - size / 2 + shift}px, 0, 0)`,
  );
  return (
    <motion.span
      className={styles.axisLabel}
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
      {text}
    </motion.span>
  );
}

/** Axis labels that fit once the range has settled: every label, else every second, third, and so on, counted back from the latest so the newest date always shows and spacing stays even. */
function fittingLabels(
  data: BarChartDatum[],
  width: number,
  sizes: Record<string, number>,
) {
  const fitting = new Map<string, number>();
  if (!width) return fitting;
  const count = Math.max(1, data.length);
  const labels = data
    .flatMap((item, index) => {
      const size = item.axisLabel ? sizes[item.axisLabel] : undefined;
      if (size === undefined) return [];
      const natural =
        width - (data.length - 1 - index + 0.5) * (width / count) - size / 2;
      return [
        {
          key: item.key,
          size,
          natural,
          left: clamp(natural, 0, Math.max(0, width - size)),
        },
      ];
    })
    .reverse();
  for (let stride = 1; stride <= labels.length; stride++) {
    const picked = labels.filter((_, rank) => rank % stride === 0);
    if (
      stride === labels.length ||
      picked.every(
        (label, rank) =>
          rank === 0 || label.left + label.size + 10 <= picked[rank - 1]!.left,
      )
    ) {
      picked.forEach((label) =>
        fitting.set(label.key, label.left - label.natural),
      );
      break;
    }
  }
  return fitting;
}

/** Changed text rises from a soft blur in the direction it moved, and leaves a little faster than it arrives. */
const rise: Variants = {
  hidden: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${0.3 * direction}em)`,
    filter: `blur(${blur.soft}px)`,
  }),
  shown: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: { duration: duration.standard, ease: [...ease.enter] },
  },
  gone: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${-0.3 * direction}em)`,
    filter: `blur(${blur.subtle}px)`,
    transition: { duration: duration.instant, ease: [...ease.exit] },
  }),
};
const fade: Variants = {
  hidden: { opacity: 0, transform: "translateY(0em)", filter: "blur(0px)" },
  shown: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: { duration: duration.instant, ease: [...ease.standard] },
  },
  gone: {
    opacity: 0,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transition: { duration: duration.instant, ease: [...ease.standard] },
  },
};

function Swap({
  text,
  direction,
  reduced,
}: {
  text: string;
  direction: number;
  reduced: boolean;
}) {
  return (
    <span className={styles.swap}>
      <AnimatePresence
        key={reduced ? "reduced" : "normal"}
        mode="popLayout"
        initial={false}
        custom={direction}
      >
        <motion.span
          key={text}
          className={styles.swapText}
          title={text}
          custom={direction}
          variants={reduced ? fade : rise}
          initial="hidden"
          animate="shown"
          exit="gone"
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

const FALLBACK_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** A number rolls digit by digit, keyed by place from the right, so unchanged digits hold still. The unit glides via compositor translate3d without animating width. */
function Roll({
  text,
  unit,
  direction,
  reduced,
}: {
  text: string;
  unit?: string;
  direction: number;
  reduced: boolean;
}) {
  const digitsRef = useRef<HTMLSpanElement>(null);
  const unitRef = useRef<HTMLSpanElement>(null);
  const prevWidthRef = useRef<number | null>(null);
  const unitAnimRef = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const digits = digitsRef.current;
    if (!digits) return;
    const nextWidth = digits.offsetWidth;
    const prevWidth = prevWidthRef.current;
    prevWidthRef.current = nextWidth;
    const unitNode = unitRef.current;
    if (
      !unitNode ||
      reduced ||
      prevWidth === null ||
      prevWidth === nextWidth ||
      typeof unitNode.animate !== "function"
    )
      return;
    const delta = prevWidth - nextWidth;
    unitAnimRef.current?.cancel();
    const keyframes = [
      { transform: `translate3d(${delta}px, 0, 0)` },
      { transform: "translate3d(0, 0, 0)" },
    ];
    try {
      const easing =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--ease-spring")
          .trim() || FALLBACK_EASE;
      unitAnimRef.current = unitNode.animate(keyframes, {
        duration: 260,
        easing,
      });
    } catch {
      unitAnimRef.current = unitNode.animate(keyframes, {
        duration: 260,
        easing: FALLBACK_EASE,
      });
    }
  }, [text, reduced]);
  useEffect(() => () => unitAnimRef.current?.cancel(), []);
  const chars = [...text];
  const variants = reduced ? fade : rise;
  return (
    <>
      <span className={styles.roll}>
        <span ref={digitsRef} className={styles.digits}>
          <AnimatePresence
            key={reduced ? "reduced" : "normal"}
            mode="popLayout"
            initial={false}
            custom={direction}
            anchorX="right"
          >
            {chars.map((char, index) => (
              <motion.span
                key={`p${chars.length - index}`}
                className={styles.digit}
                custom={direction}
                variants={variants}
                initial="hidden"
                animate="shown"
                exit="gone"
              >
                <AnimatePresence
                  mode="popLayout"
                  initial={false}
                  custom={direction}
                  anchorX="right"
                >
                  <motion.span
                    key={char}
                    className={styles.digit}
                    custom={direction}
                    variants={variants}
                    initial="hidden"
                    animate="shown"
                    exit="gone"
                  >
                    {char}
                  </motion.span>
                </AnimatePresence>
              </motion.span>
            ))}
          </AnimatePresence>
        </span>
      </span>
      {unit && (
        <span ref={unitRef} className={styles.unit}>
          {unit}
        </span>
      )}
    </>
  );
}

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

export function BarChart({
  data: rawData,
  label,
  period,
  unit = "",
  averageLabel = "Media",
  valueLabel = "Valor",
  categoryLabel = "Categoría",
  showAverage = true,
  summaryValue,
  height = 176,
  formatValue = (value) => grouped.format(value),
}: BarChartProps) {
  const data = useMemo(
    () =>
      rawData.map((item) => ({
        ...item,
        value: Number.isFinite(item.value) ? Math.max(0, item.value) : 0,
      })),
    [rawData],
  );
  const empty = data.length === 0;
  const reduced = useReducedMotionSafe();
  const figure = useRef<HTMLElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const inView = useInView(figure, { once: true, amount: 0.35 });
  const titleId = useId();
  const count = Math.max(data.length, 1),
    last = data.length - 1;
  const average = averageOf(data);
  const peak = data.reduce((max, item) => Math.max(max, item.value), 0);
  const { top, ticks } = useMemo(() => scaleFor(peak), [peak]);
  const signature = JSON.stringify(data.map((item) => item.key));
  const suffix = unit ? ` ${unit}` : "";

  // Bars that join an existing chart grow outward from the ones that stayed; the first reveal runs left to right.
  const [known, setKnown] = useState(() => ({
    signature,
    keys: new Set(data.map((item) => item.key)),
    fresh: new Map<string, number>(),
    changes: 0,
  }));
  const [active, setActive] = useState<number | null>(null);
  // A new period is a range change even if the caller retains the same keys.
  const [periodHistory, setPeriodHistory] = useState({
    period,
    changed: false,
  });
  if (periodHistory.period !== period)
    setPeriodHistory({ period, changed: true });
  if (known.signature !== signature) {
    const incoming = data
      .map((item, index) => ({ key: item.key, place: last - index }))
      .filter((item) => !known.keys.has(item.key))
      .sort((a, b) => a.place - b.place);
    setKnown({
      signature,
      keys: new Set(data.map((item) => item.key)),
      fresh: new Map(
        incoming.map((item, rank) => [
          item.key,
          staggerDelay(rank, incoming.length, 0.2),
        ]),
      ),
      changes: known.changes + 1,
    });
    setActive(null);
  }
  const revealSpan = reduced ? 0 : staggerSpan(count, 0.24);
  const meanRevealDelay = revealSpan * 0.5;
  const index = active === null ? null : Math.min(active, last);
  const scrubbing = index !== null && last >= 0;
  const restValue =
    summaryValue !== undefined && Number.isFinite(summaryValue)
      ? summaryValue
      : average;
  const shownValue = scrubbing ? data[index]!.value : restValue;
  // Headline copy moves the way the data did: a larger value rises from below, a later day arrives from below too.
  const [trend, setTrend] = useState({
    value: shownValue,
    index,
    valueWay: 1,
    indexWay: 1,
  });
  if (trend.value !== shownValue || trend.index !== index)
    setTrend({
      value: shownValue,
      index,
      valueWay:
        shownValue === trend.value
          ? trend.valueWay
          : shownValue > trend.value
            ? 1
            : -1,
      indexWay:
        index === null || trend.index === null
          ? 1
          : Math.sign(index - trend.index) || 1,
    });

  const width = useMotionValue(0);
  const unitShare = useMotionValue(1 / count);
  const scale = useMotionValue(top);
  const mean = useMotionValue(0);
  const cursor = useMotionValue(0);
  const frame = useMemo(() => ({ width, unit: unitShare }), [width, unitShare]);

  // The chart draws in its own pixels; the width is read before paint and followed on resize. Axis labels wait for it, then thin out where they would collide.
  const [plotWidth, setPlotWidth] = useState(0);
  const [labelSizes, setLabelSizes] = useState<Record<string, number>>({});
  const measure = useRef<HTMLSpanElement>(null);
  const plotRect = useRef<{
    left: number;
    right: number;
    width: number;
  } | null>(null);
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
  const labelTexts = [
    ...new Set(
      data
        .map((item) => item.axisLabel)
        .filter((text): text is string => !!text),
    ),
  ].join("\n");
  useLayoutEffect(() => {
    const node = plot.current,
      ruler = measure.current;
    if (!node || !ruler) return;
    const readWidth = () => {
      const nextWidth = node.clientWidth;
      plotRect.current = null;
      if (width.get() !== nextWidth) width.set(nextWidth);
      setPlotWidth((current) => (current === nextWidth ? current : nextWidth));
    };
    const readLabels = () => {
      const sizes: Record<string, number> = {};
      ruler.querySelectorAll<HTMLElement>("[data-text]").forEach((item) => {
        sizes[item.dataset.text ?? ""] = item.offsetWidth;
      });
      setLabelSizes((current) =>
        Object.keys(sizes).length === Object.keys(current).length &&
        Object.keys(sizes).every((text) => current[text] === sizes[text])
          ? current
          : sizes,
      );
    };
    readWidth();
    readLabels();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      let plotResized = false;
      let rulerResized = false;
      for (const entry of entries) {
        if (entry.target === node) plotResized = true;
        else if (entry.target === ruler) rulerResized = true;
      }
      if (plotResized) readWidth();
      if (rulerResized) readLabels();
    });
    observer.observe(node);
    observer.observe(ruler);
    return () => observer.disconnect();
  }, [labelTexts, width]);
  const shownLabels = useMemo(
    () => fittingLabels(data, plotWidth, labelSizes),
    [data, plotWidth, labelSizes],
  );

  // A new range zooms the time axis around the latest bar, rescales the gridlines, and moves the average, all on springs that can be retargeted mid-flight.
  useEffect(() => {
    if (reduced) {
      unitShare.jump(1 / count);
      scale.jump(top);
      return;
    }
    return soon(() => {
      const controls = [
        animate(unitShare, 1 / count, zoom),
        animateAmount(scale, top, settle),
      ];
      return { stop: () => controls.forEach((control) => control.stop()) };
    });
  }, [count, reduced, scale, top, unitShare]);
  // The average rises in step with the bar reveal midpoint, then springs immediately to each new range.
  const meanStarted = useRef(false);
  useEffect(() => {
    if (reduced) {
      mean.jump(average);
      return;
    }
    if (!inView) return;
    const first = !meanStarted.current;
    meanStarted.current = true;
    return soon(() =>
      animateAmount(
        mean,
        average,
        first ? { ...settle, delay: meanRevealDelay } : settle,
      ),
    );
  }, [average, inView, mean, meanRevealDelay, reduced]);

  // Direct drags move the cursor 1:1 with the pointer; discrete hover/keyboard jumps glide between bar centers.
  const wasScrubbing = useRef(false);
  const settleCursor = useCallback(
    (targetIndex: number | null) => {
      cursorAnimRef.current?.stop();
      cursorAnimRef.current = null;
      if (targetIndex === null || last < 0) return;
      const place = last - targetIndex;
      if (reducedRef.current) {
        cursor.jump(place);
        return;
      }
      const controls = animate(cursor, place, glide);
      cursorAnimRef.current = controls;
    },
    [cursor, last],
  );
  useEffect(() => {
    if (index === null) {
      wasScrubbing.current = false;
      cursorAnimRef.current?.stop();
      cursorAnimRef.current = null;
      if (last < 0) {
        dragRef.current = null;
        directDragRef.current = false;
      }
      return;
    }
    if (directDragRef.current) {
      wasScrubbing.current = true;
      return;
    }
    const place = last - index;
    cursorAnimRef.current?.stop();
    cursorAnimRef.current = null;
    if (reduced || !wasScrubbing.current) cursor.jump(place);
    wasScrubbing.current = true;
    if (reduced) return;
    const controls = animate(cursor, place, glide);
    cursorAnimRef.current = controls;
    return () => {
      controls.stop();
      if (cursorAnimRef.current === controls) cursorAnimRef.current = null;
    };
  }, [cursor, index, last, reduced]);
  useEffect(
    () => () => {
      cursorAnimRef.current?.stop();
    },
    [],
  );

  const cursorX = useTransform(
    () => Math.round(centerOf(frame, cursor.get())) + 0.5,
  );
  const meanY = useTransform(
    () =>
      Math.round(height - (mean.get() / scale.get()) * (height - TOP)) + 0.5,
  );
  const meanTransform = useTransform(
    () => `translate3d(0, ${meanY.get()}px, 0)`,
  );
  const meanText = useTransform(() => `Media ${formatValue(mean.get())}`);

  const readRect = () => {
    const rect = plot.current?.getBoundingClientRect();
    plotRect.current = rect?.width
      ? { left: rect.left, right: rect.right, width: rect.width }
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
    if (!rect?.width) return last;
    const place = Math.floor(((rect.right - clientX) / rect.width) * count);
    return clamp(last - place, 0, last);
  };
  const placeAt = (clientX: number) => {
    const rect = plotRect.current ?? readRect();
    if (!rect?.width) return 0;
    const x = clamp(clientX - rect.left, 1, Math.max(1, rect.width - 1));
    return ((rect.width - x) / rect.width) * count - 0.5;
  };
  const trackDirectly = (clientX: number) => {
    cursorAnimRef.current?.stop();
    cursorAnimRef.current = null;
    cursor.jump(placeAt(clientX));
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
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && scrubbing) {
      event.preventDefault();
      selectActive(null);
      return;
    }
    const from = index ?? last + 1,
      page = Math.min(7, count);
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
    if (next === undefined || last < 0) return;
    event.preventDefault();
    selectActive(clamp(next, 0, last));
  };
  const onPointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    if (last < 0 || event.pointerType !== "mouse" || isSyntheticMouse(event))
      return;
    readRect();
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (last < 0) return;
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
    if (last < 0) return;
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
  const release = (event: PointerEvent<HTMLDivElement>) => {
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
      const rect = event.currentTarget.getBoundingClientRect();
      const inside =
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
  const onLostPointerCapture = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && event.pointerId === dragRef.current.pointerId) {
      dragRef.current = null;
      directDragRef.current = false;
      plotRect.current = null;
      selectActive(null);
    }
  };

  const scrubbed = scrubbing ? data[index] : null;
  const reading = scrubbed ?? data[last];
  const valueText = reading
    ? `${reading.label}: ${formatValue(reading.value)}${suffix}`
    : "Sin datos";
  const highest = data.reduce<BarChartDatum | null>(
    (best, item) => (!best || item.value > best.value ? item : best),
    null,
  );
  const lowest = data.reduce<BarChartDatum | null>(
    (best, item) => (!best || item.value < best.value ? item : best),
    null,
  );
  const summary = empty
    ? `${label}, ${period}. Sin datos.`
    : `${label}, ${period}. ${averageLabel} ${formatValue(restValue)}${suffix}.${highest ? ` Máximo ${highest.label}, ${formatValue(highest.value)}${suffix}.` : ""}${lowest && lowest !== highest ? ` Mínimo ${lowest.label}, ${formatValue(lowest.value)}${suffix}.` : ""}`;
  const shown = inView || reduced;
  const avoid = showAverage && !empty ? meanY : null;

  return (
    <figure ref={figure} className={styles.figure} aria-labelledby={titleId}>
      <figcaption id={titleId} className={styles.srOnly}>
        {label}, {period}
      </figcaption>
      <div className={styles.header} aria-hidden="true">
        <span className={styles.kind}>
          <Swap
            text={scrubbing ? valueLabel : averageLabel}
            direction={1}
            reduced={reduced}
          />
        </span>
        <span className={styles.value}>
          {empty ? (
            <span className={styles.roll}>—</span>
          ) : (
            <Roll
              text={formatValue(shownValue)}
              unit={unit}
              direction={trend.valueWay}
              reduced={reduced}
            />
          )}
        </span>
        <span className={styles.when}>
          <Swap
            text={scrubbed ? scrubbed.label : period}
            direction={scrubbing ? trend.indexWay : 1}
            reduced={reduced}
          />
        </span>
      </div>
      <div className={styles.chart} data-scrubbing={scrubbing || undefined}>
        <div ref={plot} className={styles.plot} style={{ height }}>
          <svg
            className={styles.svg}
            width="100%"
            height={height}
            role="img"
            aria-label={summary}
          >
            <AnimatePresence initial={false}>
              {ticks.map((value) => (
                <Gridline
                  key={value}
                  value={value}
                  scale={scale}
                  height={height}
                  reduced={reduced}
                />
              ))}
            </AnimatePresence>
            <motion.line
              className={styles.cursor}
              x1={cursorX}
              x2={cursorX}
              y1={TOP}
              y2={height}
              initial={false}
              animate={{ opacity: scrubbing ? 1 : 0 }}
              transition={reduced ? reducedFade : fadeFast}
            />
            <BarMotionContext.Provider value={reduced}>
              <AnimatePresence initial={false}>
                {data.map((item, at) => (
                  <Bar
                    key={item.key}
                    id={item.key}
                    place={last - at}
                    value={item.value}
                    delay={
                      reduced
                        ? 0
                        : (known.fresh.get(item.key) ??
                          staggerDelay(at, count, 0.24))
                    }
                    shown={shown}
                    active={index === at}
                    frame={frame}
                    scale={scale}
                    height={height}
                    reduced={reduced}
                  />
                ))}
              </AnimatePresence>
            </BarMotionContext.Provider>
            <line
              className={styles.baseline}
              x1={0}
              x2="100%"
              y1={height - 0.5}
              y2={height - 0.5}
            />
            {showAverage && !empty && (
              <motion.line
                className={styles.mean}
                x1={0}
                x2="100%"
                y1={meanY}
                y2={meanY}
                initial={false}
                animate={{ opacity: shown ? 1 : 0 }}
                transition={
                  reduced
                    ? reducedFade
                    : {
                        duration: duration.standard,
                        ease: [...ease.enter],
                        delay: shown ? meanRevealDelay : 0,
                      }
                }
              />
            )}
          </svg>
          {empty && <p className={styles.emptyMessage}>Sin datos</p>}
        </div>
        <div className={styles.gutter} aria-hidden="true">
          <AnimatePresence initial={false}>
            {ticks.map((value) => (
              <TickLabel
                key={value}
                value={value}
                scale={scale}
                height={height}
                avoid={avoid}
                format={formatValue}
                reduced={reduced}
              />
            ))}
          </AnimatePresence>
          {showAverage && !empty && (
            <motion.span
              className={styles.meanLabel}
              style={{ transform: meanTransform }}
              initial={false}
              animate={{ opacity: shown ? 1 : 0 }}
              transition={
                reduced
                  ? reducedFade
                  : {
                      duration: duration.standard,
                      ease: [...ease.enter],
                      delay: shown ? meanRevealDelay : 0,
                    }
              }
            >
              <motion.span className={styles.tickText}>{meanText}</motion.span>
            </motion.span>
          )}
        </div>
        <div className={styles.axis} aria-hidden="true">
          <AnimatePresence initial={false}>
            {data.map((item, at) =>
              item.axisLabel && shownLabels.has(item.key) ? (
                <AxisLabel
                  key={`${item.key}:${item.axisLabel}`}
                  text={item.axisLabel}
                  size={labelSizes[item.axisLabel] ?? 0}
                  shift={shownLabels.get(item.key) ?? 0}
                  place={last - at}
                  frame={frame}
                  reduced={reduced}
                />
              ) : null,
            )}
          </AnimatePresence>
          <span ref={measure} className={styles.measure}>
            {labelTexts
              .split("\n")
              .filter(Boolean)
              .map((text) => (
                <span key={text} data-text={text}>
                  {text}
                </span>
              ))}
          </span>
        </div>
        {/* The scrubber lies over the plot: hover or drag across it, or focus it and use the arrow keys. Vertical swipes still scroll the page. */}
        <div
          className={styles.scrubber}
          role={data.length === 0 ? undefined : "slider"}
          tabIndex={data.length === 0 ? -1 : 0}
          aria-label={`${label}, explorar por ${categoryLabel.toLowerCase()}`}
          aria-orientation={data.length === 0 ? undefined : "horizontal"}
          aria-valuemin={data.length === 0 ? undefined : 1}
          aria-valuemax={data.length === 0 ? undefined : data.length}
          aria-valuenow={data.length === 0 ? undefined : (index ?? last) + 1}
          aria-valuetext={data.length === 0 ? undefined : valueText}
          onPointerEnter={onPointerEnter}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={release}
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
            if (event.currentTarget.matches(":focus-visible") && last >= 0)
              setActive((current) => current ?? last);
          }}
        />
      </div>
      <div className={styles.srOnly}>
        <table>
          <caption>
            {label}, {period}
          </caption>
          <thead>
            <tr>
              <th scope="col">{categoryLabel}</th>
              <th scope="col">{label}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((item) => (
              <tr key={item.key}>
                <th scope="row">{item.label}</th>
                <td>
                  {formatValue(item.value)}
                  {suffix}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.srOnly} aria-live="polite" aria-atomic="true">
        {known.changes || periodHistory.changed
          ? `${period}. ${averageLabel} ${formatValue(restValue)}${suffix}.`
          : ""}
      </p>
    </figure>
  );
}

export default BarChart;
