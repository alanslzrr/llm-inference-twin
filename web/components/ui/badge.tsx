"use client";

import type { HTMLAttributes } from "react";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  type HTMLMotionProps,
  type TargetAndTransition,
  type Transition,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./badge.module.css";

interface BadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  tone?: "neutral" | "success" | "info" | "warning" | "danger";
  dot?: boolean;
  children: string;
}

const exitFast: Transition = {
  duration: motionTokens.duration.exit,
  ease: [...motionTokens.ease.exit],
};
const textIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0.3em)",
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(-0.3em)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: exitFast,
};
const shown: TargetAndTransition = {
  opacity: 1,
  transform: "translateY(0em)",
  filter: "blur(0px)",
  transitionEnd: { filter: "none", transform: "none" },
};
const fadeOnly: TargetAndTransition = {
  opacity: 0,
  transition: {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.standard],
  },
};

/** Outgoing copies are hidden from assistive tech while they fade, so only the current text is read. */
function Swap(props: HTMLMotionProps<"span">) {
  const present = useIsPresent();
  return (
    <motion.span
      {...props}
      aria-hidden={present ? props["aria-hidden"] : true}
    />
  );
}

export function Badge({
  tone = "neutral",
  dot = false,
  className,
  children: text,
  ...props
}: BadgeProps) {
  const reduce = useLiveReducedMotion();
  const enter: Transition = reduce
    ? {
        duration: motionTokens.duration.instant,
        ease: [...motionTokens.ease.standard],
      }
    : {
        duration: motionTokens.duration.standard,
        ease: [...motionTokens.ease.enter],
      };
  const classes = [styles.badge, styles[tone], dot && styles.withDot, className]
    .filter(Boolean)
    .join(" ");
  return (
    <span {...props} title={props.title ?? text} className={classes}>
      <span className={styles.body}>
        <span className={styles.content}>
          {dot && <span className={styles.dot} aria-hidden="true" />}
          <span className={styles.label}>
            <AnimatePresence
              key={reduce ? "reduced" : "normal"}
              mode="popLayout"
              initial={false}
            >
              <Swap
                key={text}
                className={styles.text}
                initial={reduce ? { opacity: 0 } : textIn}
                animate={shown}
                exit={reduce ? fadeOnly : textOut}
                transition={enter}
              >
                {text}
              </Swap>
            </AnimatePresence>
          </span>
        </span>
      </span>
    </span>
  );
}
