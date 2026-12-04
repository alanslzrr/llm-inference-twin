"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ComponentPropsWithoutRef } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { AnimatePresence, motion } from "motion/react";
import type { Variants } from "motion/react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./select.module.css";

const defaultPlaceholder = "Selecciona una opción";

interface SelectProps extends Pick<
  ComponentPropsWithoutRef<typeof SelectPrimitive.Root>,
  "name" | "value" | "defaultValue" | "disabled" | "onValueChange"
> {
  label: string;
  options: { value: string; label: string }[];
  placeholder?: string;
}

/** The shown value rolls in the direction of the list: a later option rises from below, an earlier one drops from above. */
const valueRoll: Variants = {
  enter: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${direction * 0.35}em)`,
    filter: `blur(${motionTokens.blur.soft}px)`,
  }),
  center: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: {
      duration: motionTokens.duration.standard,
      ease: [...motionTokens.ease.enter],
    },
  },
  exit: (direction: number) => ({
    opacity: 0,
    transform: `translateY(${direction * -0.3}em)`,
    filter: `blur(${motionTokens.blur.subtle}px)`,
    transition: {
      duration: motionTokens.duration.exit,
      ease: [...motionTokens.ease.exit],
    },
  }),
};
/** Reduced motion keeps a short crossfade; the resting state matches valueRoll so server and client markup agree. */
const valueFade: Variants = {
  enter: { opacity: 0 },
  center: {
    opacity: 1,
    transform: "translateY(0em)",
    filter: "blur(0px)",
    transitionEnd: { filter: "none", transform: "none" },
    transition: {
      duration: motionTokens.duration.instant,
      ease: [...motionTokens.ease.standard],
    },
  },
  exit: {
    opacity: 0,
    transition: {
      duration: motionTokens.duration.instant,
      ease: [...motionTokens.ease.standard],
    },
  },
};

function isCompositionKey(event: KeyboardEvent) {
  return (
    event.isComposing ||
    event.keyCode === 229 ||
    event.key === "Process" ||
    event.key === "Dead"
  );
}

export function Select({
  label,
  options,
  placeholder = defaultPlaceholder,
  value,
  defaultValue,
  disabled,
  onValueChange,
  ...rootProps
}: SelectProps) {
  const controlId = useId();
  const reduceMotion = useLiveReducedMotion();
  const [uncontrolledValue, setUncontrolledValue] = useState(
    defaultValue ?? "",
  );
  const currentValue = value ?? uncontrolledValue;
  const [open, setOpen] = useState(false);
  // Disabling the field closes an open list.
  if (disabled && open) setOpen(false);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Radix listens for Escape at document capture. Stop that listener from
    // treating an IME-owned Escape as dismissal without canceling the native
    // event's default action for the input method.
    const guard = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        isCompositionKey(event) &&
        event.target instanceof Node &&
        contentRef.current?.contains(event.target)
      ) {
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", guard, true);
    return () => window.removeEventListener("keydown", guard, true);
  }, [open]);
  const index = options.findIndex((option) => option.value === currentValue);
  const shown = currentValue ? (options[index]?.label ?? "") : placeholder;
  const [previousIndex, setPreviousIndex] = useState(index);
  const [direction, setDirection] = useState(1);
  if (previousIndex !== index) {
    setPreviousIndex(index);
    setDirection(index > previousIndex ? 1 : -1);
  }

  return (
    <div className={styles.field}>
      <label htmlFor={controlId}>{label}</label>
      <SelectPrimitive.Root
        {...rootProps}
        value={currentValue}
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
        onValueChange={(next) => {
          if (value === undefined) setUncontrolledValue(next);
          onValueChange?.(next);
        }}
      >
        <SelectPrimitive.Trigger
          id={controlId}
          onKeyDownCapture={(event) => {
            if (isCompositionKey(event.nativeEvent)) event.stopPropagation();
          }}
          className={styles.trigger}
        >
          {/* Radix keeps the real value for assistive tech; the visible copy below animates between values. */}
          <span className={styles.srOnly}>
            <SelectPrimitive.Value placeholder={placeholder} />
          </span>
          <span
            className={styles.valueText}
            title={currentValue ? shown : undefined}
            aria-hidden="true"
          >
            <AnimatePresence
              key={reduceMotion ? "reduced" : "normal"}
              mode="popLayout"
              initial={false}
              custom={direction}
            >
              <motion.span
                key={currentValue ? `value-${currentValue}` : "placeholder"}
                data-placeholder={currentValue ? undefined : ""}
                custom={direction}
                variants={reduceMotion ? valueFade : valueRoll}
                initial="enter"
                animate="center"
                exit="exit"
              >
                {shown}
              </motion.span>
            </AnimatePresence>
          </span>
          <SelectPrimitive.Icon className={styles.chevron}>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
        {!disabled && (
          <SelectPrimitive.Portal>
            <SelectPrimitive.Content
              ref={contentRef}
              data-ui=""
              className={styles.content}
              position="popper"
              sideOffset={4}
              collisionPadding={12}
              onKeyDownCapture={(event) => {
                if (isCompositionKey(event.nativeEvent))
                  event.stopPropagation();
              }}
            >
              <SelectPrimitive.ScrollUpButton className={styles.scrollButton}>
                <ChevronUp size={16} strokeWidth={1.75} aria-hidden="true" />
              </SelectPrimitive.ScrollUpButton>
              <SelectPrimitive.Viewport className={styles.viewport}>
                {options.length > 0 ? (
                  options.map((option) => (
                    <SelectPrimitive.Item
                      key={option.value}
                      value={option.value}
                      className={styles.item}
                    >
                      <SelectPrimitive.ItemText>
                        {option.label}
                      </SelectPrimitive.ItemText>
                      <SelectPrimitive.ItemIndicator
                        className={styles.indicator}
                      >
                        <Check
                          size={16}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </SelectPrimitive.ItemIndicator>
                    </SelectPrimitive.Item>
                  ))
                ) : (
                  <div className={styles.empty}>Sin opciones disponibles</div>
                )}
              </SelectPrimitive.Viewport>
              <SelectPrimitive.ScrollDownButton className={styles.scrollButton}>
                <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
              </SelectPrimitive.ScrollDownButton>
            </SelectPrimitive.Content>
          </SelectPrimitive.Portal>
        )}
      </SelectPrimitive.Root>
    </div>
  );
}
