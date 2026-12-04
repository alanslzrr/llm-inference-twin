"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useInView,
  useIsPresent,
  useMotionValue,
  useMotionValueEvent,
  useTransform,
  type HTMLMotionProps,
  type Variants,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./gauge.module.css";

type GaugeTone = "accent" | "success" | "warning" | "danger";
/** A band that starts at `from`: the highest band the value reaches sets the tone and names the state, so it never rests on color alone. */
export interface GaugeThreshold {
  from: number;
  tone: GaugeTone;
  label: string;
}
export interface GaugeProps {
  value: number;
  min?: number;
  max?: number;
  label: string;
  detail?: string;
  tone?: GaugeTone;
  thresholds?: GaugeThreshold[];
}

/** Copy enters from the side the value moved toward: a rise comes up from below, a fall drops from above. */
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
// Same keys as `rise` so the settled style is identical whichever branch renders on the server.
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
/** The first fill is slower and never overshoots, like a ring closing when the view opens. */
const reveal = {
  ...motionTokens.spring.smooth,
  visualDuration: motionTokens.duration.considered * 1.35,
};

const OutgoingText = forwardRef<HTMLSpanElement, HTMLMotionProps<"span">>(
  function OutgoingText(props, ref) {
    const present = useIsPresent();
    return (
      <motion.span {...props} ref={ref} aria-hidden={!present || undefined} />
    );
  },
);

/** New copy rises in while the old copy leaves, popped out of flow so the line never holds both. */
function Swap({ text, direction = 1 }: { text: string; direction?: number }) {
  const reduceMotion = useLiveReducedMotion();
  return (
    <span className={styles.swap}>
      <AnimatePresence
        key={reduceMotion ? "reduced" : "normal"}
        mode="popLayout"
        initial={false}
        custom={direction}
      >
        <OutgoingText
          key={text}
          className={styles.text}
          custom={direction}
          variants={reduceMotion ? fade : rise}
          initial="hidden"
          animate="shown"
          exit="gone"
        >
          {text}
        </OutgoingText>
      </AnimatePresence>
    </span>
  );
}

/** A 270 degree ring open at the bottom, drawn clockwise from its lower left end. Redrawn from the sweep every frame so the round cap stays exact. */
const radius = 42,
  start = -135,
  span = 270;
function ringPath(sweep: number) {
  const end = start + span * Math.min(1, Math.max(0, sweep));
  const at = (angle: number) =>
    `${(50 + radius * Math.sin((angle * Math.PI) / 180)).toFixed(3)} ${(50 - radius * Math.cos((angle * Math.PI) / 180)).toFixed(3)}`;
  return `M ${at(start)} A ${radius} ${radius} 0 ${end - start > 180 ? 1 : 0} 1 ${at(end)}`;
}
const track = ringPath(1);

export function Gauge({
  value,
  min = 0,
  max = 100,
  label,
  detail,
  tone = "accent",
  thresholds,
}: GaugeProps) {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) && max > safeMin ? max : safeMin + 1;
  const safeInput = Number.isFinite(value) ? value : safeMin;
  const representedValue = Math.min(safeMax, Math.max(safeMin, safeInput));
  const percentage = (representedValue - safeMin) / (safeMax - safeMin);
  const displayValue = Math.round(percentage * 100);
  const bands = useMemo(
    () => [...(thresholds ?? [])].sort((a, b) => a.from - b.from),
    [thresholds],
  );
  const bandAt = useCallback(
    (at: number, reconstructed = false) => {
      let matched: GaugeThreshold | undefined;
      for (const threshold of bands) {
        // Only reconstructed animated values need tolerance for floating-point
        // roundoff; the host value itself must not cross a threshold early.
        const tolerance =
          reconstructed &&
          Number.isFinite(at) &&
          Number.isFinite(threshold.from)
            ? 4 *
              Number.EPSILON *
              Math.max(1, Math.abs(at), Math.abs(threshold.from))
            : 0;
        if (at >= threshold.from || threshold.from - at <= tolerance)
          matched = threshold;
      }
      return matched;
    },
    [bands],
  );
  const band = bandAt(representedValue);
  const ref = useRef<HTMLElement>(null);
  const numberRef = useRef<HTMLSpanElement>(null);
  const sizer = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const reduceMotion = useLiveReducedMotion();
  const sweep = useMotionValue(0);
  const count = useMotionValue(0);
  const digitsWidth = useMotionValue<number | "auto">("auto");
  const [filled, setFilled] = useState(false);
  const revealedRef = useRef(false);
  const [live, setLive] = useState(band);
  const path = useTransform(sweep, ringPath);
  // The cap fades in over the first sliver instead of popping in as a dot.
  const ringOpacity = useTransform(sweep, (current) =>
    Math.min(1, Math.max(0, current / 0.02)),
  );
  const digits = useTransform(count, (current) =>
    String(Math.round(Math.min(100, Math.max(0, current)))),
  );
  const [moved, setMoved] = useState({ value: displayValue, direction: 1 });
  if (moved.value !== displayValue)
    setMoved({
      value: displayValue,
      direction: displayValue < moved.value ? -1 : 1,
    });

  // The ring fills once it is seen, then springs to each new value with a little life; the count follows without overshooting.
  useEffect(() => {
    // Reduced motion lands on the value at once; the state appears a frame later, after hydration has matched the server.
    if (reduceMotion) {
      sweep.jump(percentage);
      count.jump(percentage * 100);
      revealedRef.current = true;
      const frame = requestAnimationFrame(() => setFilled(true));
      return () => cancelAnimationFrame(frame);
    }
    if (!inView) return;
    const settled = revealedRef.current;
    const ui = animate(
      sweep,
      percentage,
      settled ? motionTokens.spring.morph : reveal,
    );
    const number = animate(count, percentage * 100, {
      ...(settled ? motionTokens.spring.smooth : reveal),
      onComplete: () => {
        revealedRef.current = true;
        setFilled(true);
      },
    });
    return () => {
      ui.stop();
      number.stop();
    };
  }, [count, inView, percentage, reduceMotion, sweep]);

  // The state arrives as the first fill lands. After that it follows the number on screen, so the color and label change exactly as the count crosses a threshold.
  useMotionValueEvent(count, "change", (current) => {
    const next = bandAt(safeMin + (current / 100) * (safeMax - safeMin), true);
    const changed =
      next?.from !== live?.from ||
      next?.label !== live?.label ||
      next?.tone !== live?.tone;
    if (filled) {
      if (changed) setLive(next);
    } else if (inView && Math.abs(current - percentage * 100) < 1) {
      if (changed) setLive(next);
      revealedRef.current = true;
      setFilled(true);
    }
  });
  // Threshold metadata can change while the animated count remains still.
  // Resolve against the current readout, not the destination, to retain value transitions.
  useEffect(() => {
    const next = bandAt(
      safeMin + (count.get() / 100) * (safeMax - safeMin),
      true,
    );
    setLive((previous) =>
      previous?.from === next?.from &&
      previous?.label === next?.label &&
      previous?.tone === next?.tone
        ? previous
        : next,
    );
  }, [bandAt, safeMin, safeMax, count]);
  const shown = reduceMotion || !filled ? band : live;
  const activeTone = shown?.tone ?? tone;

  // Digits reserve the target width immediately (no per-frame width animation); the centered group recenters via compositor translate3d.
  useEffect(() => {
    const node = sizer.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let measuredText: string | null = null;
    let measuredWidth: number | null = null;
    let recenterAnim: Animation | null = null;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth;
      digitsWidth.jump(next);
      const group = numberRef.current;
      if (
        measuredText !== null &&
        measuredText !== node.textContent &&
        measuredWidth !== null &&
        measuredWidth !== next &&
        !reduceMotion &&
        group &&
        typeof group.animate === "function"
      ) {
        const delta = (measuredWidth - next) / 2;
        recenterAnim?.cancel();
        recenterAnim = group.animate(
          [
            { transform: `translate3d(${delta}px, 0, 0)` },
            { transform: "translate3d(0, 0, 0)" },
          ],
          { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
      measuredText = node.textContent;
      measuredWidth = next;
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      recenterAnim?.cancel();
    };
  }, [digitsWidth, reduceMotion]);

  return (
    <figure
      ref={ref}
      className={[styles.figure, styles[activeTone]].join(" ")}
      aria-label={`${label}: ${representedValue} de ${safeMax}${band ? `, ${band.label}` : ""}`}
    >
      <div
        className={styles.visual}
        role="meter"
        aria-label={label}
        aria-valuemin={safeMin}
        aria-valuemax={safeMax}
        aria-valuenow={representedValue}
        aria-valuetext={`${displayValue}%${band ? `, ${band.label}` : ""}`}
      >
        <svg viewBox="0 0 100 90" aria-hidden="true" focusable="false">
          <path className={styles.track} d={track} />
          <motion.path
            className={styles.ui}
            d={path}
            style={{ opacity: ringOpacity }}
          />
        </svg>
        <div className={styles.readout} aria-hidden="true">
          <span ref={numberRef} className={styles.number}>
            <motion.span
              className={styles.digits}
              style={{ width: digitsWidth }}
            >
              {digits}
            </motion.span>
            <span className={styles.unit}>%</span>
            <span ref={sizer} className={styles.sizer}>
              {displayValue}
            </span>
          </span>
          {thresholds && (
            <span className={styles.status}>
              <Swap
                text={filled ? (shown?.label ?? "") : ""}
                direction={moved.direction}
              />
            </span>
          )}
        </div>
      </div>
      <figcaption>
        <strong>
          <Swap text={label} />
        </strong>
        {detail && (
          <span className={styles.detail}>
            <Swap text={detail} direction={moved.direction} />
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export default Gauge;
