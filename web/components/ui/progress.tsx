"use client";

import { createContext, useContext, useEffect, useLayoutEffect } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useAnimationControls,
  useMotionValue,
  usePresence,
  useTransform,
  type HTMLMotionProps,
  type TargetAndTransition,
  type Transition,
} from "motion/react";
import { Check } from "lucide-react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./progress.module.css";

export interface ProgressProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "children"
> {
  value?: number;
  max?: number;
  label?: string;
  showValue?: boolean;
  tone?: "default" | "danger" | "warning";
}

const exitFast: Transition = {
  duration: motionTokens.duration.fast,
  ease: [...motionTokens.ease.exit],
};
const textIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0.3em) scale(1)",
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(-0.3em) scale(1)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: exitFast,
};
const iconIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0em) scale(0.92)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
};
const shown: TargetAndTransition = {
  opacity: 1,
  transform: "translateY(0em) scale(1)",
  filter: "blur(0px)",
  transitionEnd: { filter: "none", transform: "none" },
};
const fadeInstant: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
};
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: fadeInstant,
};
const MotionPreference = createContext(false);

/** Outgoing copies are hidden from assistive tech while they fade. */
function Swap({
  animate: _animate,
  exit: _exit,
  ...props
}: HTMLMotionProps<"span">) {
  const [present, safeToRemove] = usePresence();
  const reduce = useContext(MotionPreference);
  const controls = useAnimationControls();
  useLayoutEffect(() => {
    let cancelled = false;
    if (reduce) {
      controls.stop();
      controls.set({ transform: "none", filter: "none" });
      controls
        .start({
          opacity: present ? 1 : 0,
          transition: fadeInstant,
        })
        .then(() => {
          if (!present && !cancelled) safeToRemove?.();
        });
    } else {
      controls.start(present ? shown : textOut).then(() => {
        if (!present && !cancelled) safeToRemove?.();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [controls, present, reduce, safeToRemove]);
  return (
    <motion.span
      {...props}
      animate={controls}
      onAnimationComplete={() => {
        if (!present) safeToRemove?.();
      }}
      aria-hidden={present ? props["aria-hidden"] : true}
    />
  );
}

function CompletionMark({ reduce }: { reduce: boolean }) {
  const [present, safeToRemove] = usePresence();
  const liveReduced = useContext(MotionPreference);
  const controls = useAnimationControls();
  useLayoutEffect(() => {
    let cancelled = false;
    if (liveReduced) {
      controls.stop();
      controls.set({ transform: "none", filter: "none" });
      controls
        .start({
          opacity: present ? 1 : 0,
          transition: fadeInstant,
        })
        .then(() => {
          if (!present && !cancelled) safeToRemove?.();
        });
    } else {
      controls
        .start(present ? shown : { ...iconIn, transition: exitFast })
        .then(() => {
          if (!present && !cancelled) safeToRemove?.();
        });
    }
    return () => {
      cancelled = true;
    };
  }, [controls, liveReduced, present, safeToRemove]);
  return (
    <motion.span
      className={styles.done}
      initial={reduce ? { opacity: 0 } : iconIn}
      animate={controls}
      transition={
        reduce ? fadeInstant : { ...motionTokens.spring.snappy, delay: 0.14 }
      }
      onAnimationComplete={() => {
        if (!present) safeToRemove?.();
      }}
    >
      <Check size={14} strokeWidth={1.75} aria-hidden="true" />
    </motion.span>
  );
}

export function Progress({
  value = 0,
  max = 100,
  label,
  showValue = false,
  tone = "default",
  className,
  ...props
}: ProgressProps) {
  const reduce = useLiveReducedMotion();
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const safeValue = Math.min(
    Math.max(Number.isFinite(value) ? value : 0, 0),
    safeMax,
  );
  const percentage = Math.round((safeValue / safeMax) * 100);
  const complete = percentage >= 100 && tone === "default";
  // One spring drives both the fill and the counted label, so the number always matches the bar.
  const progress = useMotionValue(percentage);
  // The fill slides in from the left instead of scaling, so its rounded end keeps its shape at every value.
  const transform = useTransform(
    progress,
    (latest) =>
      `translate3d(${Math.min(Math.max(latest, 0), 100) - 100}%, 0, 0)`,
  );
  const counted = useTransform(
    progress,
    (latest) => `${Math.round(Math.min(Math.max(latest, 0), 100))}%`,
  );
  useEffect(() => {
    if (reduce) {
      progress.jump(percentage);
      return;
    }
    const controls = animate(progress, percentage, motionTokens.spring.smooth);
    return () => controls.stop();
  }, [percentage, progress, reduce]);
  const enter: Transition = reduce
    ? fadeInstant
    : {
        duration: motionTokens.duration.standard,
        ease: [...motionTokens.ease.enter],
      };
  const classes = [styles.progress, className].filter(Boolean).join(" ");
  return (
    <MotionPreference.Provider value={reduce}>
      <div
        {...props}
        data-ui=""
        className={classes}
        data-complete={complete ? "" : undefined}
        data-tone={tone !== "default" ? tone : undefined}
        role="progressbar"
        aria-label={label ?? "Progreso"}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={safeValue}
        aria-valuetext={`${percentage}%`}
      >
        {label || showValue ? (
          <div className={styles.meta}>
            {label ? (
              <span className={styles.label}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <Swap
                    key={label}
                    className={styles.line}
                    initial={reduce ? { opacity: 0 } : textIn}
                    animate={shown}
                    exit={reduce ? fadeOut : textOut}
                    transition={enter}
                  >
                    {label}
                  </Swap>
                </AnimatePresence>
              </span>
            ) : (
              <span />
            )}
            {showValue ? (
              <span className={styles.value}>
                {/* Completion lands as the fill arrives: a check settles in beside the final count. */}
                <AnimatePresence initial={false}>
                  {complete && <CompletionMark key="done" reduce={reduce} />}
                </AnimatePresence>
                <motion.span className={styles.count}>{counted}</motion.span>
              </span>
            ) : null}
          </div>
        ) : null}
        <div className={styles.track}>
          <motion.span className={styles.fill} style={{ transform }} />
        </div>
      </div>
    </MotionPreference.Provider>
  );
}

export default Progress;
