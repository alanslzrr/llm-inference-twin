"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from "react";
import { LayoutGroup, motion } from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./segmented-control.module.css";

interface SegmentedControlProps {
  options: { value: string; label: string }[];
  /** Disable all options without changing selection. */
  disabled?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  label: string;
}

/** Scroll the track until a button is fully visible, with room to clear the edge fade. */
function revealButton(
  node: HTMLElement,
  button: HTMLElement,
  behavior: ScrollBehavior,
) {
  if (node.scrollWidth <= node.clientWidth) return;
  const container = node.getBoundingClientRect(),
    item = button.getBoundingClientRect();
  const left = item.left - container.left - 20;
  const right = item.right - container.right + 20;
  const delta = left < 0 ? left : right > 0 ? right : 0;
  if (delta) node.scrollBy({ left: delta, behavior });
}

export function SegmentedControl({
  options,
  disabled = false,
  value,
  onValueChange,
  label,
}: SegmentedControlProps) {
  const id = useId();
  const reduced = useLiveReducedMotion();
  const track = useRef<HTMLDivElement>(null);

  // When the options are wider than the container, the track scrolls inside itself. Edges fade only on the side with more to see.
  useLayoutEffect(() => {
    const node = track.current;
    if (!node) return;
    const edges = () => {
      // Animated highlight transforms can temporarily expand scrollWidth without resizing the track.
      // Measure only the actual option layout.
      const css = getComputedStyle(node);
      const buttons = Array.from(node.children) as HTMLElement[];
      const contentWidth =
        buttons.reduce(
          (sum, button) => sum + parseFloat(getComputedStyle(button).width),
          0,
        ) +
        Math.max(0, buttons.length - 1) * (parseFloat(css.columnGap) || 0) +
        (parseFloat(css.paddingLeft) || 0) +
        (parseFloat(css.paddingRight) || 0);
      const max = Math.max(0, contentWidth - node.clientWidth);
      const position = Math.max(0, Math.min(max, node.scrollLeft));
      node.toggleAttribute("data-fade-start", position > 1);
      node.toggleAttribute("data-fade-end", max - position > 1);
    };
    edges();
    node.addEventListener("scroll", edges, { passive: true });
    const observer = new ResizeObserver(edges);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => {
      node.removeEventListener("scroll", edges);
      observer.disconnect();
    };
  }, [options]);

  // The selected option is always scrolled fully into view, with a little room so it clears the fade.
  const first = useRef(true);
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const reveal = (behavior: ScrollBehavior) => {
      const button = node.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (button) revealButton(node, button, behavior);
    };
    if (reduced) node.scrollTo({ left: node.scrollLeft, behavior: "auto" });
    reveal(first.current || reduced ? "auto" : "smooth");
    first.current = false;
    // A host resize or font/label reflow must not hide the controlled selection.
    const dimensions = () =>
      [
        node.clientWidth,
        node.scrollWidth,
        ...Array.from(
          node.children,
          (child) => (child as HTMLElement).offsetWidth,
        ),
      ].join(":");
    let previous = dimensions();
    const observer = new ResizeObserver(() => {
      const next = dimensions();
      if (next !== previous) {
        previous = next;
        reveal("auto");
      }
    });
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [value, reduced, options]);

  // Arrow keys, Home and End move the selection like a tab list; only the selected option is a tab stop.
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const onKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    focusedIndex: number,
  ) => {
    if (
      disabled ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    )
      return;
    const last = options.length - 1;
    const target =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? focusedIndex === last
          ? 0
          : focusedIndex + 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? focusedIndex === 0
            ? last
            : focusedIndex - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    if (target < 0 || !options[target]) return;
    event.preventDefault();
    const requested = options[target].value;
    onValueChange(requested);
    const node = track.current;
    const button = node
      ? (Array.from(node.children).find(
          (child) => (child as HTMLElement).dataset.value === requested,
        ) as HTMLElement | undefined)
      : undefined;
    button?.focus({ preventScroll: true });
    if (node && button) revealButton(node, button, reduced ? "auto" : "smooth");
  };

  return (
    <div className={styles.root} role="group" aria-label={label}>
      <LayoutGroup id={id}>
        <motion.div ref={track} layoutScroll className={styles.track}>
          {options.map((option, index) => (
            <button
              key={option.value}
              className={styles.button}
              type="button"
              disabled={disabled}
              data-value={option.value}
              aria-pressed={value === option.value}
              tabIndex={index === selectedIndex ? 0 : -1}
              onClick={() => {
                if (!disabled) onValueChange(option.value);
              }}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {value === option.value && (
                <motion.span
                  key={reduced ? `reduced-${option.value}` : "full"}
                  className={styles.selection}
                  layoutId={reduced ? undefined : "selection"}
                  layoutDependency={value}
                  initial={reduced ? { opacity: 0 } : false}
                  animate={{ opacity: 1 }}
                  transition={
                    reduced
                      ? {
                          duration: motionTokens.duration.instant,
                          ease: [...motionTokens.ease.standard],
                        }
                      : motionTokens.spring.morph
                  }
                  aria-hidden="true"
                />
              )}
              <span className={styles.label}>{option.label}</span>
            </button>
          ))}
        </motion.div>
      </LayoutGroup>
    </div>
  );
}
