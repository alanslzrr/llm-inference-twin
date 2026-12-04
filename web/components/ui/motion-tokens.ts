/** Shared motion presets. */
export const motionTokens = {
  duration: {
    instant: 0.12,
    fast: 0.16,
    exit: 0.15,
    standard: 0.24,
    considered: 0.32,
  },
  ease: {
    enter: [0.16, 1, 0.3, 1],
    exit: [0.23, 1, 0.32, 1],
    standard: [0.22, 1, 0.36, 1],
    inOut: [0.65, 0, 0.35, 1],
  },
  spring: {
    /** Presses, toggles, thumbs, and small indicators. Settles fast with a hint of life. */
    snappy: { type: "spring", visualDuration: 0.16, bounce: 0.08 },
    /** Panels, height changes, and layout shifts. Critically damped, never overshoots. */
    smooth: { type: "spring", visualDuration: 0.28, bounce: 0 },
    /** Shape morphs, shared layout highlights, and width changes that follow new content. */
    morph: { type: "spring", visualDuration: 0.26, bounce: 0.1 },
  },
  /** Base stagger step in seconds. Keep total group stagger under ~0.3s via staggerDelay. */
  stagger: { item: 0.035, maxSpan: 0.24 },
  /** Blur radii in px for text and content crossfades. Keep blur small and brief. */
  blur: { subtle: 2, soft: 4 },
} as const;

/** Total stagger span in seconds, bounded so long groups never drag past ~240ms. */
export function staggerSpan(
  count: number,
  maxSpan: number = motionTokens.stagger.maxSpan,
) {
  if (count <= 1) return 0;
  return Math.min(maxSpan, (count - 1) * motionTokens.stagger.item);
}

/** Non-uniform decelerating stagger delay (decreasing gaps between consecutive items). */
export function staggerDelay(
  index: number,
  count: number,
  maxSpan: number = motionTokens.stagger.maxSpan,
) {
  if (count <= 1 || index <= 0) return 0;
  const t = Math.min(1, index / (count - 1));
  return staggerSpan(count, maxSpan) * (1 - (1 - t) * (1 - t));
}
