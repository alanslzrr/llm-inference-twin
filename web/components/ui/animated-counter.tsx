"use client";

import { useEffect, useRef, useState, type Ref } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useInView,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "motion/react";
import { motionTokens, staggerDelay } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./animated-counter.module.css";

type Part =
  { key: string; digit: number; order: number } | { key: string; text: string };

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const reveal = {
  ...motionTokens.spring.smooth,
  visualDuration: motionTokens.duration.considered,
};

/** Split a formatted number into columns keyed by place value, so 999 → 1,000 keeps the ones column the ones column. */
function partsFor(value: number, decimals: number): Part[] {
  const parts = new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    numberingSystem: "latn",
  }).formatToParts(value);
  let place = parts.reduce(
    (count, part) => count + (part.type === "integer" ? part.value.length : 0),
    0,
  );
  let fraction = 0;
  let order = 0;
  return parts.flatMap((part, index): Part[] => {
    if (part.type === "integer")
      return [...part.value].map((char) => ({
        key: `i${--place}`,
        digit: Number(char),
        order: order++,
      }));
    if (part.type === "fraction")
      return [...part.value].map((char) => ({
        key: `f${fraction++}`,
        digit: Number(char),
        order: order++,
      }));
    return [
      {
        key:
          part.type === "group"
            ? `g${place}`
            : part.type === "decimal"
              ? "d"
              : `${part.type}${index}`,
        text: part.value,
      },
    ];
  });
}

/** One digit on the wheel. Its offset from the wheel position decides where it sits and how visible it is. */
function Glyph({
  position,
  digit,
}: {
  position: MotionValue<number>;
  digit: number;
}) {
  const offset = useTransform(
    position,
    (current) => ((((digit - current) % 10) + 15) % 10) - 5,
  );
  const transform = useTransform(
    offset,
    (current) => `translate3d(0, ${current}em, 0)`,
  );
  const opacity = useTransform(offset, (current) =>
    Math.max(0, 1 - Math.abs(current)),
  );
  const visibility = useTransform(offset, (current) =>
    Math.abs(current) >= 1 ? "hidden" : "visible",
  );
  const filter = useTransform(offset, (current) =>
    Math.abs(current) < 0.02 || Math.abs(current) >= 1
      ? "none"
      : `blur(${(Math.abs(current) * motionTokens.blur.subtle).toFixed(2)}px)`,
  );
  return (
    <motion.span
      className={styles.glyph}
      style={{ transform, opacity, filter, visibility }}
    >
      {digit}
    </motion.span>
  );
}

const presence = {
  initial: { opacity: 0, transform: "scale(0.92)" },
  animate: {
    opacity: 1,
    transform: "scale(1)",
    transitionEnd: { transform: "none" },
  },
  exit: {
    opacity: 0,
    transform: "scale(0.92)",
    transition: {
      duration: motionTokens.duration.exit,
      ease: [...motionTokens.ease.exit],
    },
  },
};
const reducedPresence = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};
const reducedTransition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
} as const;

/** A digit wheel. It always turns in the direction the whole number moved, wrapping 9 → 0 like an odometer. */
function Column({
  digit,
  direction,
  armed,
  delay,
  reduceMotion,
  ref,
}: {
  digit: number;
  direction: number;
  armed: boolean;
  delay: number;
  reduceMotion: boolean;
  ref?: Ref<HTMLSpanElement>;
}) {
  const position = useMotionValue(armed ? 0 : digit);
  const wheel = useRef({
    digit: armed ? 0 : digit,
    target: armed ? 0 : digit,
    revealed: !armed,
  });
  useEffect(() => {
    const state = wheel.current;
    if (armed || state.digit === digit) {
      if (!armed && reduceMotion) position.jump(state.target);
      if (!armed) state.revealed = true;
      return;
    }
    state.target +=
      direction < 0 && state.revealed
        ? -((state.digit - digit + 10) % 10)
        : (digit - state.digit + 10) % 10;
    state.digit = digit;
    if (reduceMotion) {
      position.jump(state.target);
      state.revealed = true;
      return;
    }
    const controls = animate(
      position,
      state.target,
      state.revealed ? motionTokens.spring.smooth : { ...reveal, delay },
    );
    state.revealed = true;
    return () => controls.stop();
  }, [armed, delay, digit, direction, position, reduceMotion]);
  return (
    <motion.span
      ref={ref}
      className={styles.column}
      {...(reduceMotion ? reducedPresence : presence)}
      transition={reduceMotion ? reducedTransition : motionTokens.spring.morph}
    >
      <span className={styles.sizer}>0</span>
      {DIGITS.map((item) => (
        <Glyph key={item} position={position} digit={item} />
      ))}
    </motion.span>
  );
}

/** Number that rolls its digits like an odometer; it first rolls up from zero when it scrolls into view. */
export function AnimatedCounter({
  value,
  suffix = "",
  decimals,
}: {
  value: number;
  suffix?: string;
  decimals: number;
}) {
  const finite = Number.isFinite(value);
  const safeValue = finite ? (Object.is(value, -0) ? 0 : value) : 0;
  const safeDecimals = Math.min(6, Math.max(0, Math.trunc(decimals)));
  const compact = finite && Math.abs(safeValue) >= 1e15;
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.6 });
  const reduceMotion = useLiveReducedMotion();
  const [previous, setPrevious] = useState(safeValue);
  const [direction, setDirection] = useState(1);
  if (safeValue !== previous) {
    setPrevious(safeValue);
    setDirection(safeValue > previous ? 1 : -1);
  }
  if (!finite || compact) {
    const formatted = finite
      ? `${safeValue.toLocaleString("es-ES", {
          notation: "scientific",
          maximumFractionDigits: Math.min(safeDecimals, 2),
        })}${suffix}`
      : "—";
    return (
      <span data-ui="" ref={ref} className={styles.counter}>
        <span className={styles.value}>{formatted}</span>
      </span>
    );
  }
  const parts = partsFor(safeValue, safeDecimals);
  const digitCount = parts.reduce(
    (total, part) => total + ("digit" in part ? 1 : 0),
    0,
  );
  const text = `${parts.map((part) => ("text" in part ? part.text : part.digit)).join("")}${suffix}`;
  return (
    <span data-ui="" ref={ref} className={styles.counter}>
      <span className={styles.srOnly}>{text}</span>
      <span className={styles.value} aria-hidden="true">
        <AnimatePresence mode="popLayout" initial={false}>
          {parts.map((part) =>
            "digit" in part ? (
              <Column
                key={part.key}
                digit={part.digit}
                direction={direction}
                armed={!inView}
                delay={
                  reduceMotion ? 0 : staggerDelay(part.order, digitCount, 0.18)
                }
                reduceMotion={reduceMotion}
              />
            ) : (
              <motion.span
                key={part.key}
                className={styles.symbol}
                {...(reduceMotion ? reducedPresence : presence)}
                transition={
                  reduceMotion ? reducedTransition : motionTokens.spring.morph
                }
              >
                {part.text}
              </motion.span>
            ),
          )}
        </AnimatePresence>
        {suffix && <span className={styles.symbol}>{suffix}</span>}
      </span>
    </span>
  );
}
