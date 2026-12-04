"use client";

import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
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

const FALLBACK_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function springEasing() {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--ease-spring")
    .trim();
  return value || FALLBACK_EASE;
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
  const reduced = useLiveReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const pillRect = useRef<{ left: number; width: number } | null>(null);
  const pillAnim = useRef<Animation | null>(null);

  // Measure layout dimensions only on resize; scroll events read only scrollLeft against the cached max scroll.
  useLayoutEffect(() => {
    const node = track.current;
    if (!node) return;
    let maxScroll = 0;
    let fadeStart = false;
    let fadeEnd = false;
    let previousSignature = "";

    const applyEdges = () => {
      const position = Math.max(0, Math.min(maxScroll, node.scrollLeft));
      const nextStart = position > 1;
      const nextEnd = maxScroll - position > 1;
      if (nextStart !== fadeStart) {
        fadeStart = nextStart;
        node.toggleAttribute("data-fade-start", nextStart);
      }
      if (nextEnd !== fadeEnd) {
        fadeEnd = nextEnd;
        node.toggleAttribute("data-fade-end", nextEnd);
      }
    };

    const buttonsOf = () =>
      Array.from(node.children).filter(
        (child): child is HTMLButtonElement => child.tagName === "BUTTON",
      );

    const measure = (revealOnResize: boolean) => {
      const css = getComputedStyle(node);
      const buttons = buttonsOf();
      const contentWidth =
        buttons.reduce((sum, button) => sum + button.offsetWidth, 0) +
        Math.max(0, buttons.length - 1) * (parseFloat(css.columnGap) || 0) +
        (parseFloat(css.paddingLeft) || 0) +
        (parseFloat(css.paddingRight) || 0);
      maxScroll = Math.max(0, contentWidth - node.clientWidth);
      applyEdges();

      const active = node.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]',
      );
      const pill = pillRef.current;
      if (active && pill) {
        const next = { left: active.offsetLeft, width: active.offsetWidth };
        const prev = pillRect.current;
        if (
          revealOnResize &&
          prev &&
          (prev.left !== next.left || prev.width !== next.width)
        ) {
          pillAnim.current?.cancel();
          pillAnim.current = null;
          pill.style.width = `${next.width}px`;
          pill.style.transform = `translate3d(${next.left}px, 0, 0)`;
          pillRect.current = next;
        }
      }

      const signature = [
        node.clientWidth,
        Math.round(contentWidth),
        ...buttons.map((button) => button.offsetWidth),
      ].join(":");
      if (
        revealOnResize &&
        previousSignature &&
        signature !== previousSignature
      ) {
        if (active) revealButton(node, active, "auto");
      }
      previousSignature = signature;
    };

    measure(false);
    const onScroll = () => applyEdges();
    node.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(node);
    for (const button of buttonsOf()) observer.observe(button);
    return () => {
      node.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [options]);

  // Glide the selection pill on the compositor via WAAPI transform, avoiding main-thread layout projections during tab switches.
  useLayoutEffect(() => {
    const node = track.current;
    const pill = pillRef.current;
    if (!node || !pill) return;
    const active = node.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    );
    if (!active) {
      pillAnim.current?.cancel();
      pillAnim.current = null;
      pill.style.opacity = "0";
      pillRect.current = null;
      return;
    }

    const next = { left: active.offsetLeft, width: active.offsetWidth };
    const previous = pillRect.current;
    let from = previous;
    if (pillAnim.current && pillAnim.current.playState === "running") {
      const trackBox = node.getBoundingClientRect();
      const pillBox = pill.getBoundingClientRect();
      from = {
        left: pillBox.left - trackBox.left + node.scrollLeft - node.clientLeft,
        width: pillBox.width,
      };
    }

    pillAnim.current?.cancel();
    pillAnim.current = null;
    pill.style.width = `${next.width}px`;
    pill.style.transform = `translate3d(${next.left}px, 0, 0)`;
    pill.style.opacity = "1";
    node.dataset.ready = "";
    pillRect.current = next;

    if (!from || typeof pill.animate !== "function") return;
    if (from.left === next.left && from.width === next.width) return;

    if (reduced) {
      pillAnim.current = pill.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 120,
        easing: FALLBACK_EASE,
      });
      return;
    }

    const scaleX = next.width > 0 ? from.width / next.width : 1;
    const keyframes = [
      { transform: `translate3d(${from.left}px, 0, 0) scaleX(${scaleX})` },
      { transform: `translate3d(${next.left}px, 0, 0) scaleX(1)` },
    ];
    try {
      pillAnim.current = pill.animate(keyframes, {
        duration: 260,
        easing: springEasing(),
      });
    } catch {
      pillAnim.current = pill.animate(keyframes, {
        duration: 260,
        easing: FALLBACK_EASE,
      });
    }
  }, [value, options, reduced]);

  useEffect(() => {
    return () => {
      pillAnim.current?.cancel();
    };
  }, []);

  // The selected option is always scrolled fully into view, with a little room so it clears the fade.
  const first = useRef(true);
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    if (reduced) node.scrollTo({ left: node.scrollLeft, behavior: "auto" });
    const button = node.querySelector<HTMLElement>(
      'button[aria-pressed="true"]',
    );
    if (button)
      revealButton(node, button, first.current || reduced ? "auto" : "smooth");
    first.current = false;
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
      <div ref={track} className={styles.track}>
        <span ref={pillRef} className={styles.selection} aria-hidden="true" />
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
            <span className={styles.label}>{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
