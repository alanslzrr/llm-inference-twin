"use client";

import { useId } from "react";
import type { ComponentPropsWithoutRef } from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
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
  return (
    <div className={styles.field}>
      <CheckboxPrimitive.Root
        {...props}
        id={controlId}
        checked={checked}
        className={styles.box}
      >
        <span className={styles.visual} aria-hidden="true">
          <span className={styles.fill} />
          <svg
            className={styles.mark}
            viewBox="0 0 18 18"
            fill="none"
            focusable="false"
          >
            <path
              className={styles.markPath}
              d={checkPath}
              pathLength={1}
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
