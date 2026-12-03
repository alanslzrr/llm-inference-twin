"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { HTMLAttributes } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
  type AnimationPlaybackControls,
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
  duration: motionTokens.duration.fast,
  ease: [...motionTokens.ease.exit],
};
const textIn: TargetAndTransition = {
  opacity: 0,
  y: "0.3em",
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  y: "-0.3em",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: exitFast,
};
const shown: TargetAndTransition = {
  opacity: 1,
  y: "0em",
  scale: 1,
  filter: "blur(0px)",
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
  const body = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  // Width stays auto at rest. Only a new label springs it from the old size to the new one; passive reflows (a font swap, a hidden parent) follow instantly.
  const width = useMotionValue<number | "auto">("auto");
  useLayoutEffect(() => {
    if (!reduce) return;
    width.jump("auto");
    if (body.current) body.current.style.width = "auto";
  }, [reduce, width]);
  const changePending = useRef(false);
  useLayoutEffect(() => {
    changePending.current = true;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        changePending.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [text, dot]);
  useEffect(() => {
    const node = content.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let last: number | undefined;
    let controls: AnimationPlaybackControls | undefined;
    const settle = () => {
      width.jump("auto");
      if (body.current) body.current.style.width = "auto";
    };
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth;
      const current = width.get();
      const from = typeof current === "number" ? current : last;
      last = next;
      controls?.stop();
      const changed = changePending.current;
      changePending.current = false;
      if (reduce || from === undefined || from === next || !changed)
        return settle();
      // Pin the old width before this frame paints, then spring to the new one.
      if (body.current) body.current.style.width = `${from}px`;
      controls = animate(width, [from, next], {
        ...motionTokens.spring.morph,
        onComplete: settle,
      });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      controls?.stop();
    };
  }, [width, reduce]);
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
  // The badge follows its content: text swaps in place while the width springs to the new size.
  return (
    <span {...props} className={classes}>
      <motion.span ref={body} className={styles.body} style={{ width }}>
        <span ref={content} className={styles.content}>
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
      </motion.span>
    </span>
  );
}
