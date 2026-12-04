"use client";

import { forwardRef, useRef, type ReactNode } from "react";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  type Transition,
  type Variants,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";

const enterEase = [...motionTokens.ease.enter] as [
  number,
  number,
  number,
  number,
];
const exitEase = [...motionTokens.ease.exit] as [
  number,
  number,
  number,
  number,
];
const standardEase = [...motionTokens.ease.standard] as [
  number,
  number,
  number,
  number,
];

const reducedTransition: Transition = {
  duration: motionTokens.duration.instant,
  ease: standardEase,
};

const swapVariants: Record<"x" | "y" | "none" | "reduced", Variants> = {
  x: {
    enter: (direction: number) => ({
      opacity: 0,
      transform: `translate3d(${direction * 16}px, 0, 0)`,
    }),
    center: {
      opacity: 1,
      transform: "translate3d(0px, 0, 0)",
      transitionEnd: { transform: "none" },
      transition: {
        duration: motionTokens.duration.standard,
        ease: enterEase,
      },
    },
    exit: (direction: number) => ({
      opacity: 0,
      transform: `translate3d(${direction * -16}px, 0, 0)`,
      transition: {
        duration: motionTokens.duration.exit,
        ease: exitEase,
      },
    }),
  },
  y: {
    enter: (direction: number) => ({
      opacity: 0,
      transform: `translate3d(0, ${direction * 8}px, 0)`,
    }),
    center: {
      opacity: 1,
      transform: "translate3d(0, 0px, 0)",
      transitionEnd: { transform: "none" },
      transition: {
        duration: motionTokens.duration.standard,
        ease: enterEase,
      },
    },
    exit: (direction: number) => ({
      opacity: 0,
      transform: `translate3d(0, ${direction * -8}px, 0)`,
      transition: {
        duration: motionTokens.duration.exit,
        ease: exitEase,
      },
    }),
  },
  none: {
    enter: { opacity: 0 },
    center: {
      opacity: 1,
      transition: {
        duration: motionTokens.duration.standard,
        ease: enterEase,
      },
    },
    exit: {
      opacity: 0,
      transition: {
        duration: motionTokens.duration.exit,
        ease: exitEase,
      },
    },
  },
  reduced: {
    enter: { opacity: 0 },
    center: { opacity: 1, transition: reducedTransition },
    exit: { opacity: 0, transition: reducedTransition },
  },
};

const PresenceSwapItem = forwardRef<
  HTMLDivElement,
  {
    direction: number;
    axis: "x" | "y" | "none";
    reduced: boolean;
    children: ReactNode;
  }
>(function PresenceSwapItem({ direction, axis, reduced, children }, ref) {
  const present = useIsPresent();
  return (
    <motion.div
      ref={ref}
      custom={direction}
      variants={reduced ? swapVariants.reduced : swapVariants[axis]}
      initial="enter"
      animate="center"
      exit="exit"
      aria-hidden={!present || undefined}
      inert={!present}
      style={{
        width: "100%",
        minWidth: 0,
        pointerEvents: present ? undefined : "none",
      }}
    >
      {children}
    </motion.div>
  );
});

/** Simultaneous popLayout crossfade between views occupying the same space. */
export function PresenceSwap({
  viewKey,
  direction = 1,
  axis = "y",
  className,
  children,
}: {
  viewKey: string;
  direction?: number;
  axis?: "x" | "y" | "none";
  className?: string;
  children: ReactNode;
}) {
  const reduced = useLiveReducedMotion();
  return (
    <div
      className={className}
      style={{
        position: "relative",
        minWidth: 0,
        overflowX: axis === "x" ? "clip" : undefined,
      }}
    >
      <AnimatePresence
        key={reduced ? "reduced" : "normal"}
        mode="popLayout"
        initial={false}
        custom={direction}
      >
        <PresenceSwapItem
          key={viewKey}
          direction={direction}
          axis={axis}
          reduced={reduced}
        >
          {children}
        </PresenceSwapItem>
      </AnimatePresence>
    </div>
  );
}

function CollapseItem({
  reduced,
  className,
  children,
}: {
  reduced: boolean;
  className?: string;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const shell = useRef<HTMLDivElement>(null);
  return (
    <motion.div
      ref={shell}
      className={className}
      aria-hidden={!present || undefined}
      inert={!present}
      style={{
        minWidth: 0,
        pointerEvents: present ? undefined : "none",
      }}
      initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={
        reduced
          ? { opacity: 0, transition: reducedTransition }
          : {
              height: 0,
              opacity: 0,
              transition: {
                height: {
                  duration: motionTokens.duration.exit,
                  ease: exitEase,
                },
                opacity: {
                  duration: motionTokens.duration.instant,
                  ease: exitEase,
                },
              },
            }
      }
      transition={
        reduced
          ? { height: { duration: 0 }, opacity: reducedTransition }
          : {
              height: motionTokens.spring.smooth,
              opacity: {
                duration: motionTokens.duration.standard,
                ease: enterEase,
              },
            }
      }
      onAnimationStart={() => {
        if (!shell.current) return;
        shell.current.style.overflow = reduced ? "" : "hidden";
      }}
      onAnimationComplete={() => {
        if (present && shell.current) shell.current.style.overflow = "";
      }}
    >
      {children}
    </motion.div>
  );
}

/** Single-container collapsible presence that smoothly opens/closes space for siblings. */
export function CollapsePresence({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useLiveReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <CollapseItem key="panel" reduced={reduced} className={className}>
          {children}
        </CollapseItem>
      ) : null}
    </AnimatePresence>
  );
}
