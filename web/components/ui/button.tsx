"use client";

import {
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { TargetAndTransition } from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./button.module.css";

// Keep the public button prop surface unchanged for callers.
interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart"
> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

const ButtonReducedMotionContext = createContext(false);

const rest: TargetAndTransition = {
  opacity: 1,
  transform: "translateY(0px) scale(1)",
  filter: "blur(0px)",
  transitionEnd: { filter: "none", transform: "none" },
};
/** Text rises about .3em out of a soft blur; the outgoing label lifts away a little faster. */
const textIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(4px) scale(1)",
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(-3px) scale(1)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: {
    duration: motionTokens.duration.exit,
    ease: [...motionTokens.ease.exit],
  },
};
const iconIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0px) scale(0.92)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
};
const iconOut: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0px) scale(0.92)",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.exit],
  },
};
const loaderOut: TargetAndTransition = {
  opacity: 0,
  transform: "scale(0.92)",
  transition: {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.exit],
  },
};
const fadeIn: TargetAndTransition = {
  opacity: 0,
  transform: "translateY(0px) scale(1)",
  filter: "blur(0px)",
};
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.standard],
  },
};
/** Scale rides the spring; opacity and blur tween so blur never overshoots below zero. */
const iconEnter = {
  ...motionTokens.spring.snappy,
  opacity: {
    duration: motionTokens.duration.fast,
    ease: [...motionTokens.ease.enter],
  },
  filter: {
    duration: motionTokens.duration.fast,
    ease: [...motionTokens.ease.enter],
  },
} as const;

/** A key for the label content: text plus element names, so a new label or icon crossfades while prop-only updates stay in place. */
function labelKey(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(labelKey).join("");
  if (!isValidElement(node)) return "";
  const type = node.type as string | { displayName?: string; name?: string };
  return `<${typeof type === "string" ? type : (type?.displayName ?? type?.name ?? "")}>${labelKey((node.props as { children?: ReactNode }).children)}`;
}

function LabelPhase({
  children,
  icon,
  reduced,
  ref,
}: {
  children: ReactNode;
  icon: boolean;
  reduced: boolean;
  ref?: Ref<HTMLSpanElement>;
}) {
  const present = useIsPresent();
  const liveReduced = useContext(ButtonReducedMotionContext);
  const [staticExit, setStaticExit] = useState(false);
  useLayoutEffect(() => {
    if (!present) {
      if (liveReduced) setStaticExit(true);
      return;
    }
    setStaticExit(false);
  }, [liveReduced, present]);
  return (
    <motion.span
      ref={ref}
      className={styles.labelPhase}
      aria-hidden={present ? undefined : true}
      data-static-exit={staticExit || undefined}
      initial={reduced ? fadeIn : icon ? iconIn : textIn}
      animate={rest}
      exit={reduced ? fadeOut : icon ? iconOut : textOut}
      transition={
        reduced
          ? {
              duration: motionTokens.duration.instant,
              ease: [...motionTokens.ease.standard],
            }
          : icon
            ? iconEnter
            : {
                duration: motionTokens.duration.standard,
                ease: [...motionTokens.ease.enter],
              }
      }
    >
      {children}
    </motion.span>
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      className,
      variant = "primary",
      size = "md",
      loading = false,
      disabled,
      children,
      onClick,
      ...props
    },
    ref,
  ) {
    const reduceMotion = useLiveReducedMotion();
    const key = labelKey(children);
    const inert = disabled || loading;
    const classes = [styles.button, styles[variant], styles[size], className]
      .filter(Boolean)
      .join(" ");

    return (
      <button
        ref={ref}
        tabIndex={props.tabIndex ?? 0}
        className={classes}
        disabled={disabled}
        {...props}
        aria-busy={loading || undefined}
        // Loading keeps focus but blocks activation and native form defaults.
        aria-disabled={loading || undefined}
        onClick={inert ? (event) => event.preventDefault() : onClick}
      >
        <AnimatePresence initial={false}>
          {loading ? (
            <motion.span
              key="loader"
              className={styles.loader}
              aria-hidden="true"
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, transform: "scale(0.92)" }
              }
              animate={{
                opacity: 1,
                transform: "scale(1)",
                transitionEnd: { transform: "none" },
              }}
              exit={reduceMotion ? fadeOut : loaderOut}
              transition={
                reduceMotion
                  ? {
                      duration: motionTokens.duration.instant,
                      ease: [...motionTokens.ease.standard],
                    }
                  : iconEnter
              }
            >
              <span className={styles.spinner} />
            </motion.span>
          ) : null}
        </AnimatePresence>
        <span
          className={[styles.labelSlot, loading ? styles.loadingLabel : ""]
            .filter(Boolean)
            .join(" ")}
        >
          <span className={styles.labelContent}>
            <ButtonReducedMotionContext.Provider value={reduceMotion}>
              <AnimatePresence mode="popLayout" initial={false}>
                <LabelPhase
                  key={key}
                  icon={!/\S/.test(key.replace(/<[^>]*>/g, ""))}
                  reduced={reduceMotion}
                >
                  {children}
                </LabelPhase>
              </AnimatePresence>
            </ButtonReducedMotionContext.Provider>
          </span>
        </span>
      </button>
    );
  },
);
