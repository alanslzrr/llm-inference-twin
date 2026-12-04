"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Moon, Sun } from "lucide-react";
import {
  changeTheme,
  currentTheme,
  subscribeTheme,
  type Theme,
} from "../../lib/theme";
import { Button } from "./button";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./theme-switch.module.css";

/** Rotation and scale ride the spring; opacity and blur tween so the blur never overshoots below zero. */
const iconSpring = {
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
const iconExit = {
  duration: motionTokens.duration.fast,
  ease: [...motionTokens.ease.standard],
} as const;
const blur = `blur(${motionTokens.blur.subtle}px)`;

/** The stored theme reaches React just after hydration; only later changes animate the icon. */
function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  return settled;
}

export function ThemeSwitch() {
  const theme = useSyncExternalStore<Theme>(
    subscribeTheme,
    currentTheme,
    () => "light",
  );
  const reduced = useLiveReducedMotion();
  const settled = useSettled();
  const next: Theme = theme === "light" ? "dark" : "light";
  const Icon = theme === "light" ? Sun : Moon;
  const angle = theme === "light" ? 30 : -30;
  const still = !settled || reduced;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="icon-button"
      aria-label={next === "dark" ? "Modo oscuro" : "Modo claro"}
      aria-pressed={theme === "dark"}
      onClick={() => changeTheme(next, reduced)}
    >
      <span className={styles.iconWrap}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={theme}
            className={styles.icon}
            initial={
              still
                ? false
                : { opacity: 0, scale: 0.7, rotate: angle, filter: blur }
            }
            animate={{ opacity: 1, scale: 1, rotate: 0, filter: "blur(0px)" }}
            exit={
              still
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    scale: 0.7,
                    rotate: angle,
                    filter: blur,
                    transition: iconExit,
                  }
            }
            transition={reduced ? { duration: 0 } : iconSpring}
            aria-hidden
          >
            <Icon size={16} strokeWidth={1.75} />
          </motion.span>
        </AnimatePresence>
      </span>
    </Button>
  );
}
