"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { ReactNode } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useAnimationControls,
  useIsPresent,
  useMotionValue,
  usePresence,
  type AnimationPlaybackControls,
  type HTMLMotionProps,
  type MotionProps,
  type TargetAndTransition,
  type Transition,
} from "motion/react";
import { TriangleAlert, CircleX } from "lucide-react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./alert.module.css";

type AlertTone = "warning" | "danger";
interface AlertProps {
  tone: AlertTone;
  title: string;
  children?: string | null;
  /** Hiding the alert collapses its height and fades it out. */
  open: boolean;
}

const icons = { warning: TriangleAlert, danger: CircleX };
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
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.standard],
  },
};
const fadeIn: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
};
const MotionPreference = createContext(false);

/** Outgoing copies are hidden from assistive tech while they fade, so the live region reads only the current text. */
function Swap(props: HTMLMotionProps<"span">) {
  const [present, safeToRemove] = usePresence();
  const reduce = useContext(MotionPreference);
  const controls = useAnimationControls();
  const wasReduced = useRef(reduce);
  const reduceStarted = reduce && !wasReduced.current;
  useLayoutEffect(() => {
    if (!present && reduceStarted) safeToRemove?.();
    else if (present && reduce) {
      controls.stop();
      controls.set({ transform: "none", filter: "none" });
      controls.start({
        opacity: 1,
        transition: fadeIn,
      });
    } else if (present) controls.start(shown);
    wasReduced.current = reduce;
  }, [present, reduce, reduceStarted, controls, safeToRemove]);
  if (!present && reduceStarted) return null;
  return (
    <motion.span
      {...props}
      animate={controls}
      exit={reduce ? fadeOut : props.exit}
      onAnimationComplete={() => {
        if (!present) safeToRemove?.();
      }}
      aria-hidden={present ? props["aria-hidden"] : true}
    />
  );
}

/** Settle a live reduced-motion change without remounting the alert. */
function PresenceShell(props: HTMLMotionProps<"div">) {
  const [present, safeToRemove] = usePresence();
  const reduce = useContext(MotionPreference);
  const controls = useAnimationControls();
  const shell = useRef<HTMLDivElement>(null);
  const wasReduced = useRef(reduce);
  const reduceStarted = reduce && !wasReduced.current;
  useLayoutEffect(() => {
    let cancelled = false;
    if (!present && reduceStarted) safeToRemove?.();
    else if (!present && reduce) {
      controls.stop();
      controls.set({ height: "auto" });
      if (shell.current) shell.current.style.overflow = "";
      controls.start({ opacity: 0, transition: fadeIn }).then(() => {
        if (!cancelled) safeToRemove?.();
      });
    } else if (present && reduce) {
      controls.stop();
      controls.set({ height: "auto" });
      if (shell.current) shell.current.style.overflow = "";
      controls.start({ opacity: 1, transition: fadeIn });
    } else if (present) controls.start({ height: "auto", opacity: 1 });
    wasReduced.current = reduce;
    return () => {
      cancelled = true;
    };
  }, [present, reduce, reduceStarted, controls, safeToRemove]);
  if (!present && reduceStarted) return null;
  return (
    <motion.div
      {...props}
      ref={shell}
      animate={controls}
      onAnimationStart={() => {
        if (!reduce && shell.current) shell.current.style.overflow = "hidden";
      }}
      onAnimationComplete={() => {
        if (!present) safeToRemove?.();
        else if (shell.current) shell.current.style.overflow = "";
      }}
    />
  );
}

/** Follows its content height. After `morphKey` changes, the height springs from the old size to the new one and then returns to auto, so passive reflows follow instantly. It clips only while moving. */
function HeightFrame({
  className,
  reduce,
  morphKey,
  children,
}: {
  className?: string;
  reduce: boolean;
  morphKey: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const height = useMotionValue<number | "auto">("auto");
  const changedAt = useRef(0);
  useLayoutEffect(() => {
    changedAt.current = performance.now();
  }, [morphKey]);
  useEffect(() => {
    const node = content.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let last: number | undefined;
    let controls: AnimationPlaybackControls | undefined;
    const settle = () => {
      height.jump("auto");
      if (frame.current)
        Object.assign(frame.current.style, { overflow: "", height: "auto" });
    };
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.borderBoxSize?.[0]?.blockSize ?? node.offsetHeight;
      const current = height.get();
      const from = typeof current === "number" ? current : last;
      last = next;
      controls?.stop();
      if (
        reduce ||
        from === undefined ||
        from === next ||
        performance.now() - changedAt.current > 120
      )
        return settle();
      // Pin the old height before this frame paints, then spring to the new one.
      if (frame.current)
        Object.assign(frame.current.style, {
          overflow: "hidden",
          height: `${from}px`,
        });
      controls = animate(height, [from, next], {
        ...motionTokens.spring.smooth,
        onComplete: settle,
      });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      controls?.stop();
    };
  }, [height, reduce]);
  return (
    <motion.div ref={frame} className={className} style={{ height }}>
      <div ref={content} className={styles.content}>
        {children}
      </div>
    </motion.div>
  );
}

function AlertBox({
  tone,
  title,
  children,
  reduce,
}: Omit<AlertProps, "open"> & { reduce: boolean }) {
  const present = useIsPresent();
  const iconControls = useAnimationControls();
  useLayoutEffect(() => {
    if (reduce) {
      iconControls.stop();
      iconControls.set(shown);
    } else iconControls.start(shown);
  }, [reduce, iconControls]);
  const Icon = icons[tone];
  const enter: Transition = reduce
    ? fadeIn
    : {
        duration: motionTokens.duration.standard,
        ease: [...motionTokens.ease.enter],
      };
  const swap: MotionProps = {
    initial: reduce ? { opacity: 0 } : textIn,
    animate: shown,
    exit: reduce ? fadeOut : textOut,
    transition: enter,
  };
  return (
    <div
      data-ui=""
      className={`${styles.alert} ${styles[tone]}`}
      role={tone === "danger" ? "alert" : "status"}
      inert={!present}
      aria-hidden={!present || undefined}
    >
      {/* A new tone morphs its icon in place; a newly shown alert gives the icon a small settle. */}
      <motion.span
        className={styles.icon}
        initial={reduce ? false : iconIn}
        animate={iconControls}
        transition={motionTokens.spring.snappy}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <Swap
            key={tone}
            className={styles.glyph}
            initial={reduce ? { opacity: 0 } : iconIn}
            animate={shown}
            exit={reduce ? fadeOut : { ...iconIn, transition: exitFast }}
            transition={reduce ? enter : motionTokens.spring.snappy}
          >
            <Icon width={18} height={18} aria-hidden="true" />
          </Swap>
        </AnimatePresence>
      </motion.span>
      {/* The copy column follows its content height, so a new message never snaps the alert. */}
      <HeightFrame
        className={styles.copy}
        reduce={reduce}
        morphKey={`${title}\n${children ?? ""}`}
      >
        <strong className={styles.title}>
          <AnimatePresence mode="popLayout" initial={false}>
            <Swap key={title} className={styles.line} {...swap}>
              {title}
            </Swap>
          </AnimatePresence>
        </strong>
        {children && (
          <div className={styles.description}>
            <AnimatePresence mode="popLayout" initial={false}>
              <Swap key={children} className={styles.line} {...swap}>
                {children}
              </Swap>
            </AnimatePresence>
          </div>
        )}
      </HeightFrame>
    </div>
  );
}

export function Alert({ open, ...props }: AlertProps) {
  const reduce = useLiveReducedMotion();
  const presence: Transition = reduce
    ? fadeIn
    : {
        height: motionTokens.spring.smooth,
        opacity: {
          duration: motionTokens.duration.standard,
          ease: [...motionTokens.ease.enter],
        },
      };
  const exit: TargetAndTransition = reduce
    ? { opacity: 0, transition: fadeIn }
    : {
        height: 0,
        opacity: 0,
        transition: { height: motionTokens.spring.smooth, opacity: exitFast },
      };
  // Presence collapses the height with the fade, so the content below closes the gap instead of jumping.
  return (
    <MotionPreference.Provider value={reduce}>
      <AnimatePresence initial={false}>
        {open && (
          <PresenceShell
            key="alert"
            className={styles.presence}
            initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            exit={exit}
            transition={presence}
          >
            <AlertBox {...props} reduce={reduce} />
          </PresenceShell>
        )}
      </AnimatePresence>
    </MotionPreference.Provider>
  );
}
