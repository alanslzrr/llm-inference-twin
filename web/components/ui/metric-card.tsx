"use client";

import { forwardRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  type HTMLMotionProps,
  type Variants,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import { AnimatedCounter } from "./animated-counter";
import styles from "./metric-card.module.css";
interface MetricCardProps {
  label: string;
  value: number | null;
  suffix?: string;
  context: string;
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

// Retained exit frames must not duplicate the current accessible copy.
const OutgoingText = forwardRef<HTMLSpanElement, HTMLMotionProps<"span">>(
  function OutgoingText(props, ref) {
    const present = useIsPresent();
    return (
      <motion.span {...props} ref={ref} aria-hidden={!present || undefined} />
    );
  },
);

/** New copy rises in while the old copy leaves. */
function Swap({
  text,
  direction,
  reduceMotion,
}: {
  text: string;
  direction: number;
  reduceMotion: boolean;
}) {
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

/** Preserve the fractional digits encoded by a finite number, including exponent notation. */
function fractionDigits(value: number) {
  if (!Number.isFinite(value)) return 0;
  const [mantissa, exponent = "0"] = Math.abs(value)
    .toString()
    .toLowerCase()
    .split("e");
  const fraction = mantissa?.split(".")[1]?.length ?? 0;
  return Math.min(100, Math.max(0, fraction - Number(exponent)));
}

export function MetricCard({ label, value, suffix, context }: MetricCardProps) {
  const reduceMotion = useLiveReducedMotion();
  const safeValue =
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const [trend, setTrend] = useState({ value: safeValue, direction: 1 });
  if (!Object.is(safeValue, trend.value))
    setTrend({
      value: safeValue,
      direction:
        safeValue === null || trend.value === null
          ? trend.direction
          : safeValue < trend.value
            ? -1
            : safeValue > trend.value
              ? 1
              : trend.direction,
    });
  return (
    <article data-ui="" className={styles.card}>
      <span className={styles.label} title={label}>
        {label}
      </span>
      {safeValue === null ? (
        <span className={styles.missing}>—</span>
      ) : (
        <AnimatedCounter
          value={safeValue}
          suffix={suffix}
          decimals={Math.min(4, fractionDigits(safeValue))}
        />
      )}
      <p>
        <Swap
          text={context}
          direction={trend.direction}
          reduceMotion={reduceMotion}
        />
      </p>
    </article>
  );
}
