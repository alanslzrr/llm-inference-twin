"use client";

import { useId } from "react";
import type { ComponentPropsWithoutRef } from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { motion } from "motion/react";
import type { Transition } from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./checkbox.module.css";

interface CheckboxProps extends Pick<
  ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>,
  "disabled" | "onCheckedChange"
> {
  label: string;
  checked: boolean;
}

const checkPath = "M4.25 9.25 L7.25 12.25 L13.75 5.75";

export function Checkbox({ label, checked, ...props }: CheckboxProps) {
  const controlId = useId();
  const reduced = useLiveReducedMotion();
  const fade: Transition = {
    duration: checked
      ? motionTokens.duration.instant
      : motionTokens.duration.fast,
    ease: [...(checked ? motionTokens.ease.enter : motionTokens.ease.exit)],
  };
  const reducedFade: Transition = {
    duration: motionTokens.duration.instant,
    ease: [...motionTokens.ease.standard],
  };
  return (
    <div className={styles.field}>
      <CheckboxPrimitive.Root
        {...props}
        id={controlId}
        checked={checked}
        className={styles.box}
      >
        <span className={styles.visual} aria-hidden="true">
          <motion.span
            key={reduced ? "reduced" : "full"}
            className={styles.fill}
            initial={false}
            animate={{
              opacity: checked ? 1 : 0,
              scale: reduced ? 1 : checked ? 1 : 0.92,
            }}
            transition={
              reduced
                ? { scale: { duration: 0 }, opacity: reducedFade }
                : { scale: motionTokens.spring.snappy, opacity: fade }
            }
          />
          <svg
            className={styles.mark}
            viewBox="0 0 18 18"
            fill="none"
            focusable="false"
          >
            <motion.path
              key={reduced ? "reduced" : "full"}
              d={checkPath}
              initial={false}
              animate={{
                pathLength: reduced ? 1 : checked ? 1 : 0,
                opacity: checked ? 1 : 0,
              }}
              transition={
                reduced
                  ? { pathLength: { duration: 0 }, opacity: reducedFade }
                  : { pathLength: motionTokens.spring.snappy, opacity: fade }
              }
              stroke="currentColor"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </CheckboxPrimitive.Root>
      <div className={styles.copy}>
        <label htmlFor={controlId}>{label}</label>
      </div>
    </div>
  );
}
