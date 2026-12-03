"use client";

import {
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ButtonHTMLAttributes, ReactNode, Ref, RefObject } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
} from "motion/react";
import type { TargetAndTransition, Variants } from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./button.module.css";

// Motion owns these event names, so the button does not accept the native ones.
interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart"
> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

const ButtonReducedMotionContext = createContext(false);

/** Icon buttons press a little deeper, wide buttons a little less, so every size reads as the same push. */
const pressVariants: Variants = {
  pressed: (button: RefObject<HTMLButtonElement | null>) => {
    const width = button.current?.offsetWidth ?? 0;
    return {
      scale: width > 220 ? 0.985 : width && width <= 48 ? 0.96 : 0.97,
      transition: {
        duration: motionTokens.duration.instant,
        ease: [...motionTokens.ease.exit],
      },
    };
  },
};

const rest: TargetAndTransition = {
  opacity: 1,
  y: 0,
  scale: 1,
  filter: "blur(0px)",
};
/** Text rises about .3em out of a soft blur; the outgoing label lifts away a little faster. */
const textIn: TargetAndTransition = {
  opacity: 0,
  y: 4,
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  y: -3,
  filter: `blur(${motionTokens.blur.soft}px)`,
  transition: {
    duration: motionTokens.duration.fast,
    ease: [...motionTokens.ease.exit],
  },
};
const iconIn: TargetAndTransition = {
  opacity: 0,
  scale: 0.92,
  filter: `blur(${motionTokens.blur.subtle}px)`,
};
const iconOut: TargetAndTransition = {
  opacity: 0,
  scale: 0.92,
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: {
    duration: motionTokens.duration.fast,
    ease: [...motionTokens.ease.exit],
  },
};
const fadeIn: TargetAndTransition = { ...rest, opacity: 0 };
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

/** Springs the slot to the natural width of the incoming label when it changes, so a new label never snaps the button's size.
 *  The outgoing label is popped out of flow at once, so it never holds the old width. Other resizes (a late web font, a parent reflow) jump straight to the new width, so nothing wobbles on first paint. */
function useMorphWidth(
  content: RefObject<HTMLElement | null>,
  key: string,
  reduced: boolean,
) {
  const width = useMotionValue<number | "auto">("auto");
  const lastKey = useRef(key),
    armedUntil = useRef(0);
  useLayoutEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    armedUntil.current = performance.now() + 700;
  }, [key]);
  useEffect(() => {
    const node = content.current,
      slot = node?.parentElement;
    if (!node || !slot || typeof ResizeObserver === "undefined") return;
    let measured = false;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width;
      if (
        !next ||
        !measured ||
        reduced ||
        performance.now() > armedUntil.current
      ) {
        measured = next > 0;
        width.jump(next || "auto");
        delete slot.dataset.morphing;
        return;
      }
      slot.dataset.morphing = "";
      animate(width, next, {
        ...motionTokens.spring.morph,
        onComplete: () => {
          delete slot.dataset.morphing;
        },
      });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [content, reduced, width]);
  return width;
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
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  const filter = useMotionValue("blur(0px)");
  const [staticExit, setStaticExit] = useState(false);
  useLayoutEffect(() => {
    if (!present) {
      if (liveReduced) setStaticExit(true);
      return;
    }
    setStaticExit(false);
    if (!liveReduced) return;
    y.jump(0);
    scale.jump(1);
    filter.jump("blur(0px)");
  }, [liveReduced, present, y, scale, filter]);
  return (
    <motion.span
      ref={ref}
      className={styles.labelPhase}
      aria-hidden={present ? undefined : true}
      data-static-exit={staticExit || undefined}
      style={{ y, scale, filter }}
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
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const contentRef = useRef<HTMLSpanElement>(null);
    const key = labelKey(children);
    const width = useMorphWidth(contentRef, key, reduceMotion);
    const setRefs = useCallback(
      (node: HTMLButtonElement | null) => {
        buttonRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );
    // A dialog trigger (Radix passes aria-haspopup) does not scale on press.
    const anchorsLayer = props["aria-haspopup"] !== undefined;
    const inert = disabled || loading;
    const classes = [styles.button, styles[variant], styles[size], className]
      .filter(Boolean)
      .join(" ");

    return (
      <motion.button
        ref={setRefs}
        tabIndex={props.tabIndex ?? 0}
        className={classes}
        disabled={disabled}
        custom={buttonRef}
        variants={pressVariants}
        whileTap={reduceMotion || anchorsLayer || inert ? undefined : "pressed"}
        animate={
          reduceMotion ? { scale: 1, transition: { duration: 0 } } : undefined
        }
        transition={motionTokens.spring.snappy}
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
                reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
              }
              animate={{ opacity: 1, scale: 1 }}
              exit={reduceMotion ? fadeOut : { ...iconOut, scale: 0.92 }}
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
        <motion.span
          className={[styles.labelSlot, loading ? styles.loadingLabel : ""]
            .filter(Boolean)
            .join(" ")}
          style={{ width }}
        >
          <span ref={contentRef} className={styles.labelContent}>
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
        </motion.span>
      </motion.button>
    );
  },
);
