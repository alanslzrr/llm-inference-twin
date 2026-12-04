"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
  type Transition,
} from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./data-table.module.css";

type SortState = { key: string; direction: "asc" | "desc" };

type DataColumn<T> = {
  key: string;
  label: string;
  sortable?: boolean;
  render?: (value: unknown, row: T) => ReactNode;
  /** Right-aligns the column with tabular numerals. Detected when every value is a number. */
  numeric?: boolean;
};

type DataTableProps<T extends Record<string, unknown>> = {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: keyof T;
  /** Accessible name of the scrolling region and the table. */
  label: string;
  emptyMessage?: string;
  /** Optional vertical scroll cap on desktop (in CSS pixels) with sticky column headers. */
  maxHeight?: number;
};

const collator = new Intl.Collator("es", {
  numeric: true,
  sensitivity: "base",
});
const isEmpty = (value: unknown) =>
  value == null ||
  value === "" ||
  (typeof value === "number" && !Number.isFinite(value));
const comparable = (value: unknown) =>
  value instanceof Date ? value.getTime() : value;
const formatCell = (value: unknown) => {
  if (value == null || value === "") return "—";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    const normalized = Object.is(value, -0) ? 0 : value;
    return Math.abs(normalized) >= 1e15
      ? normalized.toLocaleString("es", {
          notation: "scientific",
          maximumFractionDigits: 2,
        })
      : normalized.toLocaleString("es");
  }
  return String(value);
};
const blur = (px: number) => `blur(${px}px)`;
const enter: Transition = {
  duration: motionTokens.duration.standard,
  ease: [...motionTokens.ease.enter],
};
const instant: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
};
/** The arrow fades in where a column becomes sorted and flips on a spring when the direction changes. */
function SortGlyph({
  active,
  descending,
  reduced,
}: {
  active: boolean;
  descending: boolean;
  reduced: boolean;
}) {
  const rotate = useMotionValue(descending ? 180 : 0);
  const rotateTransform = useTransform(rotate, (deg) => `rotate(${deg}deg)`);
  const seen = useRef({ active, hiddenAt: -Infinity });
  useLayoutEffect(() => {
    const state = seen.current;
    let controls: { stop: () => void } | undefined;
    if (active) {
      // Turn only while the arrow is visible; a freshly shown arrow starts pointing the right way.
      const visible = state.active || performance.now() - state.hiddenAt < 160;
      if (visible && !reduced)
        controls = animate(
          rotate,
          descending ? 180 : 0,
          motionTokens.spring.snappy,
        );
      else rotate.jump(descending ? 180 : 0);
    } else if (state.active) state.hiddenAt = performance.now();
    state.active = active;
    return () => controls?.stop();
  }, [active, descending, reduced, rotate]);
  const transition: Transition = reduced
    ? instant
    : active
      ? {
          opacity: enter,
          filter: enter,
          transform: motionTokens.spring.snappy,
        }
      : {
          duration: motionTokens.duration.instant,
          ease: [...motionTokens.ease.exit],
        };
  return (
    <span className={styles.sortIcon} aria-hidden="true">
      <ArrowUp className={styles.sortHint} size={16} strokeWidth={1.75} />
      <motion.span
        className={styles.sortArrow}
        initial={false}
        animate={
          active
            ? {
                opacity: 1,
                transform: "scale(1)",
                filter: blur(0),
                transitionEnd: { filter: "none", transform: "none" },
              }
            : reduced
              ? {
                  opacity: 0,
                  transform: "scale(1)",
                  filter: blur(0),
                  transitionEnd: { filter: "none", transform: "none" },
                }
              : {
                  opacity: 0,
                  transform: "scale(0.92)",
                  filter: blur(motionTokens.blur.subtle),
                  transitionEnd: { filter: "none" },
                }
        }
        transition={transition}
      >
        <motion.span
          style={{
            display: "grid",
            placeItems: "center",
            transform: rotateTransform,
          }}
        >
          <ArrowUp size={16} strokeWidth={1.75} />
        </motion.span>
      </motion.span>
    </span>
  );
}

export function DataTable<T extends Record<string, unknown>>({
  rows,
  columns,
  rowKey,
  label,
  emptyMessage = "Sin filas",
  maxHeight,
}: DataTableProps<T>) {
  const reduced = useLiveReducedMotion();
  const tableRef = useRef<HTMLTableElement>(null);
  const [sort, setSort] = useState<SortState | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    return rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const left = comparable(a.row[sort.key]);
        const right = comparable(b.row[sort.key]);
        // Empty values stay at the bottom in both directions.
        if (isEmpty(left) || isEmpty(right))
          return isEmpty(left) === isEmpty(right)
            ? a.index - b.index
            : isEmpty(left)
              ? 1
              : -1;
        const result =
          typeof left === "number" && typeof right === "number"
            ? left - right
            : collator.compare(String(left), String(right));
        return (
          (sort.direction === "asc" ? result : -result) || a.index - b.index
        );
      })
      .map((entry) => entry.row);
  }, [rows, sort]);

  const numeric = useMemo(
    () =>
      new Set(
        columns
          .filter(
            (column) =>
              column.numeric ??
              (rows.some((row) => typeof row[column.key] === "number") &&
                rows.every(
                  (row) =>
                    typeof row[column.key] === "number" ||
                    isEmpty(row[column.key]),
                )),
          )
          .map((column) => column.key),
      ),
    [columns, rows],
  );
  const keys = sortedRows.map((row) => String(row[rowKey]));
  const order = keys.join("\u0000");
  const hasSortable = columns.some((column) => column.sortable !== false);

  // A still tint under the sorted column fills the gaps that open while rows pass each other.
  const [band, setBand] = useState<{ left: number; width: number } | null>(
    null,
  );
  const seenSort = useRef(false);
  useLayoutEffect(() => {
    const table = tableRef.current;
    const key = sort?.key;
    const update = () => {
      const cell = key
        ? table?.querySelector<HTMLElement>(
            `thead th[data-key="${CSS.escape(key)}"]`,
          )
        : null;
      setBand((current) =>
        !cell
          ? null
          : current?.left === cell.offsetLeft &&
              current.width === cell.offsetWidth
            ? current
            : { left: cell.offsetLeft, width: cell.offsetWidth },
      );
    };
    update();
    if (!table || !key) return;
    // On a phone the header is a scrolling strip of sort controls; keep the active one in view.
    const cell = table.querySelector<HTMLElement>(
      `thead th[data-key="${CSS.escape(key)}"]`,
    );
    const strip = cell?.parentElement;
    if (
      cell &&
      strip &&
      strip.scrollWidth > strip.clientWidth &&
      getComputedStyle(table).display !== "table"
    ) {
      const bounds = strip.getBoundingClientRect(),
        target = cell.getBoundingClientRect(),
        inset = 8;
      const shift =
        target.right > bounds.right - inset
          ? target.right - bounds.right + inset
          : target.left < bounds.left + inset
            ? target.left - bounds.left - inset
            : 0;
      if (shift)
        strip.scrollTo({
          left: strip.scrollLeft + shift,
          behavior: reduced || !seenSort.current ? "auto" : "smooth",
        });
    }
    seenSort.current = true;
    const observer = new ResizeObserver(update);
    observer.observe(table);
    return () => observer.disconnect();
  }, [reduced, sort?.key]);

  function sortBy(column: DataColumn<T>) {
    const next: SortState = {
      key: column.key,
      direction:
        sort?.key === column.key && sort.direction === "asc" ? "desc" : "asc",
    };
    setSort(next);
    setAnnouncement(
      `Ordenado por ${column.label}, ${next.direction === "asc" ? "ascendente" : "descendente"}`,
    );
  }

  return (
    <div data-ui="" className={styles.wrapper}>
      <div
        className={styles.scroller}
        role="region"
        aria-label={label}
        tabIndex={0}
        data-bounded={maxHeight ? "" : undefined}
        style={
          maxHeight
            ? ({
                "--table-max-height": `${maxHeight}px`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {band ? (
          <span
            className={styles.band}
            style={{ left: band.left, width: band.width }}
            aria-hidden="true"
          />
        ) : null}
        <table
          ref={tableRef}
          role="table"
          className={styles.table}
          data-has-sort={hasSortable || undefined}
        >
          <caption>{label}</caption>
          <thead role="rowgroup">
            <tr role="row">
              {columns.map((column) => {
                const active = sort?.key === column.key;
                const sortable = column.sortable !== false;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    role="columnheader"
                    data-key={column.key}
                    data-sorted={active || undefined}
                    data-numeric={numeric.has(column.key) || undefined}
                    data-sortable={sortable || undefined}
                    aria-sort={
                      !sortable
                        ? undefined
                        : active
                          ? sort.direction === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                    }
                  >
                    {sortable ? (
                      <button
                        className={styles.sortButton}
                        type="button"
                        onClick={() => sortBy(column)}
                      >
                        <span className={styles.sortInner}>
                          <span>{column.label}</span>
                          <SortGlyph
                            active={active}
                            descending={active && sort.direction === "desc"}
                            reduced={reduced}
                          />
                        </span>
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {sortedRows.length ? (
              sortedRows.map((row, index) => {
                const cells = columns.map((column, columnIndex) => (
                  <td
                    key={column.key}
                    role="cell"
                    data-label={column.label}
                    data-primary={columnIndex === 0 || undefined}
                    data-sorted={sort?.key === column.key || undefined}
                    data-numeric={numeric.has(column.key) || undefined}
                  >
                    {column.render
                      ? column.render(row[column.key], row)
                      : formatCell(row[column.key])}
                  </td>
                ));
                if (!hasSortable) {
                  return (
                    <tr key={keys[index]} role="row">
                      {cells}
                    </tr>
                  );
                }
                return (
                  <motion.tr
                    key={keys[index]}
                    role="row"
                    layout={
                      reduced || sortedRows.length > 40 ? false : "position"
                    }
                    layoutDependency={
                      sort
                        ? `${sort.key}:${sort.direction}:${order}`
                        : "unsorted"
                    }
                    transition={motionTokens.spring.smooth}
                  >
                    {cells}
                  </motion.tr>
                );
              })
            ) : (
              <tr role="row">
                <td
                  role="cell"
                  className={styles.empty}
                  colSpan={columns.length}
                >
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className={styles.srOnly} role="status">
        {announcement}
      </p>
    </div>
  );
}
