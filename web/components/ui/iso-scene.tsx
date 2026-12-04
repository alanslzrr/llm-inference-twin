"use client";

import { useLayoutEffect, useState, type RefObject } from "react";
import styles from "./iso-scene.module.css";

export type Point = { x: number; y: number };

/** A cubic Bézier pre-sampled at 48 points so packets move at constant speed along it. */
export function curve(a: Point, b: Point, c: Point, d: Point) {
  const points: Point[] = [];
  const lengths: number[] = [];
  let length = 0;
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const u = 1 - t;
    const p = {
      x:
        u * u * u * a.x +
        3 * u * u * t * b.x +
        3 * u * t * t * c.x +
        t * t * t * d.x,
      y:
        u * u * u * a.y +
        3 * u * u * t * b.y +
        3 * u * t * t * c.y +
        t * t * t * d.y,
    };
    if (i) length += Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y);
    points.push(p);
    lengths.push(length);
  }
  return {
    points,
    lengths,
    length,
    d: `M ${a.x} ${a.y} C ${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`,
  };
}
export type Curve = ReturnType<typeof curve>;

/** An arc between two nodes that lifts towards its middle. */
export function arc(a: Point, d: Point, lift = 40) {
  const dx = (d.x - a.x) / 3;
  return curve(
    a,
    { x: a.x + dx, y: Math.min(a.y, d.y) - lift },
    { x: d.x - dx, y: Math.min(a.y, d.y) - lift },
    d,
  );
}

export function sample(path: Curve, progress: number): Point {
  const distance = Math.max(0, Math.min(1, progress)) * path.length;
  let low = 0;
  let high = path.lengths.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (path.lengths[mid]! < distance) low = mid + 1;
    else high = mid;
  }
  const i = Math.max(1, low);
  const a = path.points[i - 1]!;
  const b = path.points[i]!;
  const t =
    (distance - path.lengths[i - 1]!) /
    Math.max(0.0001, path.lengths[i]! - path.lengths[i - 1]!);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Width of an element, followed as it resizes. */
export function useWidth(root: RefObject<HTMLElement | null>, fallback = 960) {
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(1, el.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [root]);
  return width;
}

/** An isometric slab: a diamond top face over a 10px side. */
export function Plate({
  x,
  y,
  width,
  depth,
  state,
}: Point & { width: number; depth: number; state?: string }) {
  const h = width / 2;
  const v = depth / 2;
  return (
    <g className={styles.plate} data-state={state}>
      <polygon
        className={styles.side}
        points={`${x - h},${y} ${x},${y + v} ${x + h},${y} ${x + h},${y + 10} ${x},${y + v + 10} ${x - h},${y + 10}`}
      />
      <polygon
        className={styles.top}
        points={`${x},${y - v} ${x + h},${y} ${x},${y + v} ${x - h},${y}`}
      />
    </g>
  );
}

/** An isometric block standing on a plate; `height` grows it upward. */
export function Block({
  x,
  y,
  size = 13,
  height = 14,
  state,
}: Point & { size?: number; height?: number; state?: string }) {
  const s = size;
  const k = s / 1.86;
  return (
    <g className={styles.block} data-state={state}>
      <polygon
        className={styles.left}
        points={`${x - s},${y} ${x},${y + k} ${x},${y + k - height} ${x - s},${y - height}`}
      />
      <polygon
        className={styles.right}
        points={`${x},${y + k} ${x + s},${y} ${x + s},${y - height} ${x},${y + k - height}`}
      />
      <polygon
        className={styles.cap}
        points={`${x - s},${y - height} ${x},${y + k - height} ${x + s},${y - height} ${x},${y - k - height}`}
      />
    </g>
  );
}

/** Dashed floor lines under the scene. */
export function Floor({ width, height }: { width: number; height: number }) {
  const lines = [];
  for (let x = -height; x < width; x += 48)
    lines.push(
      <line
        key={x}
        className={styles.floor}
        x1={x}
        y1={height}
        x2={x + height * 1.86}
        y2={0}
      />,
    );
  return <g aria-hidden>{lines}</g>;
}

export const isoStyles = styles;
