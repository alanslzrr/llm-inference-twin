"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { Transition } from "motion/react";
import { Check, LoaderCircle, Square, X } from "lucide-react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./timeline.module.css";

interface TimelineEvent {
  id: string;
  /** When it happened, as an ISO string or epoch milliseconds. */
  at: string | number;
  title: string;
  /** Outcome of the step. The title must say it too, so it never rests on the icon or color. */
  status?: TimelineStatus;
}

export type TimelineStatus = "done" | "active" | "failed" | "stopped";

const statusIcon = {
  done: Check,
  active: LoaderCircle,
  failed: X,
  stopped: Square,
} as const;

/**
 * A vertical feed grouped by day. Day labels stay pinned while their entries scroll, the connecting line draws itself
 * as rows come into view, and new entries slide in at the top while the rest glide down.
 */
interface TimelineProps {
  /** Entries in any order; the newest shows first. */
  events: TimelineEvent[];
  /** Reference time for relative labels and day groups, in epoch milliseconds. */
  now: number;
  /** Accessible name for the feed. */
  label: string;
  /** Height of the scrolling area in pixels. Without it the feed grows with the page. */
  maxHeight?: number;
}

type Row = TimelineEvent & { time: number; day: string };
type Group = { day: string; label: string; rows: Row[] };

const LOCALE = "es-ES";
const HOUR = 3_600_000;
const enter = [...motionTokens.ease.enter] as [number, number, number, number];
const exitEase = [...motionTokens.ease.exit] as [
  number,
  number,
  number,
  number,
];
const standard = [...motionTokens.ease.standard] as [
  number,
  number,
  number,
  number,
];
const reducedFade: Transition = {
  duration: motionTokens.duration.instant,
  ease: standard,
};
/** Decelerating reveal pacing: initial gap and hard ceiling under 300ms. */
const REVEAL_STEP = 0.045;
const REVEAL_CAP = 0.22;

/** Rows reveal against the viewport, which already clips by the scroll area, so they wait until they are visible in both. */
type Clock = { schedule: () => number; reduced: boolean; fresh: Set<string> };
const RevealClock = createContext<Clock | null>(null);

/** Text that changes in place: the new value rises in from a soft blur while the old one lifts away a little faster. */
function RiseText({
  text,
  reduced,
  direction = 1,
}: {
  text: string;
  reduced: boolean;
  direction?: number;
}) {
  return (
    <span className={styles.rise} aria-hidden="true">
      <AnimatePresence
        key={reduced ? "reduced" : "normal"}
        mode="popLayout"
        initial={false}
        custom={direction}
      >
        <motion.span
          key={text}
          className={styles.riseLine}
          custom={direction}
          variants={{
            from: (dir: number) =>
              reduced
                ? { opacity: 0 }
                : {
                    opacity: 0,
                    transform: `translateY(${0.3 * dir}em)`,
                    filter: `blur(${motionTokens.blur.soft}px)`,
                  },
            to: {
              opacity: 1,
              transform: "translateY(0em)",
              filter: "blur(0px)",
              transitionEnd: { filter: "none", transform: "none" },
            },
            gone: (dir: number) =>
              reduced
                ? { opacity: 0, transition: reducedFade }
                : {
                    opacity: 0,
                    transform: `translateY(${-0.3 * dir}em)`,
                    filter: `blur(${motionTokens.blur.subtle}px)`,
                    transition: {
                      duration: motionTokens.duration.exit,
                      ease: exitEase,
                    },
                  },
          }}
          initial="from"
          animate="to"
          exit="gone"
          transition={
            reduced
              ? reducedFade
              : {
                  duration: motionTokens.duration.standard,
                  ease: enter,
                }
          }
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** The day's entry count rolls digit by digit in the direction it moved. */
function RollingCount({ value, reduced }: { value: number; reduced: boolean }) {
  const [state, setState] = useState({ value, direction: 1 });
  if (state.value !== value)
    setState({ value, direction: value > state.value ? 1 : -1 });
  const chars = [...String(value)];
  return (
    <span className={styles.rolling} aria-hidden="true">
      {chars.map((char, index) => (
        <span key={chars.length - index} className={styles.place}>
          <RiseText text={char} reduced={reduced} direction={state.direction} />
        </span>
      ))}
    </span>
  );
}

const UNKNOWN_DAY = "unknown";

function dayKey(time: number, timeZone: string) {
  if (!Number.isFinite(time)) return UNKNOWN_DAY;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Previous local calendar date, not a fixed 24-hour jump across daylight-saving transitions. */
function previousDayKey(key: string) {
  if (key === UNKNOWN_DAY) return UNKNOWN_DAY;
  const [year, month, day] = key.split("-").map(Number);
  const previous = new Date(0);
  previous.setUTCFullYear(year!, month! - 1, day! - 1);
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}-${String(previous.getUTCDate()).padStart(2, "0")}`;
}

function relative(time: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return { short: "Ahora", long: "ahora mismo" };
  if (minutes < 60)
    return {
      short: `${minutes} min`,
      long: `hace ${minutes} ${minutes === 1 ? "minuto" : "minutos"}`,
    };
  const hours = Math.floor(minutes / 60);
  return {
    short: `${hours} h`,
    long: `hace ${hours} ${hours === 1 ? "hora" : "horas"}`,
  };
}

/** A day's section. A new day opens from nothing and pushes the older days down; it clips only while it grows. */
function DaySection({
  id,
  fresh,
  reduced,
  children,
}: {
  id: string;
  fresh: boolean;
  reduced: boolean;
  children: ReactNode;
}) {
  const [entering, setEntering] = useState(fresh);
  const present = useIsPresent();
  return (
    <motion.section
      inert={!present}
      aria-hidden={present ? undefined : true}
      className={styles.group}
      aria-labelledby={id}
      data-entering={entering || undefined}
      initial={
        fresh ? (reduced ? { opacity: 0 } : { height: 0, opacity: 0 }) : false
      }
      animate={{ height: "auto", opacity: 1 }}
      exit={
        reduced
          ? { opacity: 0, transition: reducedFade }
          : {
              height: 0,
              opacity: 0,
              transition: {
                duration: motionTokens.duration.exit,
                ease: exitEase,
              },
            }
      }
      transition={
        reduced
          ? { height: { duration: 0 }, opacity: reducedFade }
          : {
              height: motionTokens.spring.smooth,
              opacity: {
                duration: motionTokens.duration.standard,
                ease: enter,
              },
            }
      }
      onAnimationComplete={() => setEntering(false)}
    >
      {children}
    </motion.section>
  );
}

function StatusIcon({ status }: { status: TimelineStatus }) {
  const Icon = statusIcon[status];
  return <Icon size={14} strokeWidth={2} />;
}

function TimelineRow({
  row,
  last,
  inFreshDay,
  timeLabel,
  timeFull,
}: {
  row: Row;
  last: boolean;
  inFreshDay: boolean;
  timeLabel: string;
  timeFull: string;
}) {
  const clock = useContext(RevealClock)!;
  const { reduced } = clock;
  const present = useIsPresent();
  // Rows inside a newly entering DaySection ride its single container entrance instead of double-animating.
  const [revealDelay, setRevealDelay] = useState<number | null>(
    inFreshDay ? 0 : null,
  );
  const freshRow = clock.fresh.has(row.id) && !inFreshDay;
  const [entering, setEntering] = useState(freshRow);
  const shown = inFreshDay || revealDelay !== null;
  const delay =
    reduced || inFreshDay ? 0 : (revealDelay ?? 0) + (freshRow ? 0.04 : 0);
  const skipSubEntrance = inFreshDay || (reduced && freshRow);
  const pop: Transition = reduced
    ? { transform: { duration: 0 }, opacity: reducedFade }
    : {
        ...motionTokens.spring.morph,
        delay,
        opacity: { duration: motionTokens.duration.fast, ease: enter, delay },
      };
  const draw: Transition = reduced
    ? { transform: { duration: 0 }, opacity: reducedFade }
    : {
        ...motionTokens.spring.smooth,
        delay: delay + 0.04,
      };

  return (
    <motion.li
      inert={!present}
      aria-hidden={present ? undefined : true}
      className={styles.item}
      data-entering={entering || undefined}
      initial={freshRow ? (reduced ? { opacity: 0 } : { height: 0 }) : false}
      animate={{ height: "auto", opacity: 1 }}
      exit={
        reduced
          ? { opacity: 0, transition: reducedFade }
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
          ? { height: { duration: 0 }, opacity: reducedFade }
          : motionTokens.spring.smooth
      }
      onAnimationComplete={() => setEntering(false)}
      onViewportEnter={() =>
        setRevealDelay((current) => current ?? clock.schedule())
      }
      viewport={{ once: true, amount: 0.2 }}
    >
      <motion.span
        className={styles.marker}
        data-status={row.status}
        aria-hidden="true"
        initial={
          skipSubEntrance
            ? false
            : reduced
              ? { opacity: 0 }
              : { transform: "scale(0.92)", opacity: 0 }
        }
        animate={
          shown
            ? {
                transform: "scale(1)",
                opacity: 1,
                transitionEnd: { transform: "none" },
              }
            : undefined
        }
        transition={pop}
      >
        {row.status && <StatusIcon status={row.status} />}
      </motion.span>
      {!last && (
        <motion.span
          className={styles.segment}
          aria-hidden="true"
          initial={
            skipSubEntrance
              ? false
              : reduced
                ? { opacity: 0 }
                : { transform: "scaleY(0)" }
          }
          animate={
            shown
              ? {
                  transform: "scaleY(1)",
                  opacity: 1,
                  transitionEnd: { transform: "none" },
                }
              : undefined
          }
          transition={draw}
        />
      )}
      <motion.div
        className={styles.row}
        initial={
          freshRow && !reduced
            ? {
                opacity: 0,
                transform: "translateY(-10px)",
                filter: `blur(${motionTokens.blur.soft}px)`,
              }
            : false
        }
        animate={
          freshRow
            ? {
                opacity: 1,
                transform: "translateY(0px)",
                filter: "blur(0px)",
                transitionEnd: { filter: "none", transform: "none" },
              }
            : undefined
        }
        transition={
          reduced
            ? {
                transform: { duration: 0 },
                filter: { duration: 0 },
                opacity: reducedFade,
              }
            : {
                transform: motionTokens.spring.smooth,
                opacity: {
                  duration: motionTokens.duration.standard,
                  ease: enter,
                },
                filter: {
                  duration: motionTokens.duration.standard,
                  ease: enter,
                },
              }
        }
      >
        <span className={styles.title}>{row.title}</span>
        <time
          className={styles.time}
          dateTime={
            Number.isFinite(row.time)
              ? new Date(row.time).toISOString()
              : undefined
          }
          title={timeFull || undefined}
        >
          <RiseText text={timeLabel} reduced={reduced} />
          {timeFull && <span className={styles.srOnly}>{timeFull}</span>}
        </time>
      </motion.div>
    </motion.li>
  );
}

export function Timeline({ events, now, label, maxHeight }: TimelineProps) {
  const reduced = useLiveReducedMotion();
  const id = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Rows added after the first render are fresh: they slide in and the rest glide down. Their titles are announced.
  const ids = JSON.stringify(events.map((event) => event.id));
  const [known, setKnown] = useState(() => ({
    ids,
    set: new Set(events.map((event) => event.id)),
    fresh: new Set<string>(),
    announcement: "",
  }));
  if (known.ids !== ids) {
    const added = events.filter((event) => !known.set.has(event.id));
    setKnown({
      ids,
      set: new Set(events.map((event) => event.id)),
      fresh: new Set([...known.fresh, ...added.map((event) => event.id)]),
      announcement: added.length
        ? `${added.length === 1 ? "Nueva entrada" : `${added.length} nuevas entradas`}: ${added.map((event) => event.title).join(". ")}`
        : known.announcement,
    });
  }
  // The bottom edge feathers while more entries wait below, and clears once the end is in view.
  const trackRef = useRef<HTMLDivElement>(null);
  const scrolls = maxHeight !== undefined;
  useEffect(() => {
    const scroller = scrollerRef.current,
      track = trackRef.current;
    if (!scrolls || !scroller || !track) return;
    let hasMore = false;
    let frameId = 0;
    const update = () => {
      frameId = 0;
      const more =
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 2;
      if (more !== hasMore) {
        hasMore = more;
        if (more) scroller.dataset.more = "";
        else delete scroller.dataset.more;
      }
    };
    const scheduleUpdate = () => {
      if (!frameId) frameId = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", scheduleUpdate, { passive: true });
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(scroller);
    observer.observe(track);
    // Exit nodes can stop affecting the observed box before their painted overflow is removed.
    const mutations = new MutationObserver(scheduleUpdate);
    mutations.observe(track, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      scroller.removeEventListener("scroll", scheduleUpdate);
      observer.disconnect();
      mutations.disconnect();
      delete scroller.dataset.more;
    };
  }, [scrolls]);

  // A new entry scrolls the feed back to the top.
  const previousIds = useRef(new Set(events.map((event) => event.id)));
  useEffect(() => {
    const added = events.some((event) => !previousIds.current.has(event.id));
    previousIds.current = new Set(events.map((event) => event.id));
    const scroller = scrollerRef.current;
    if (!added || !scroller || scroller.scrollTop < 1) return;
    scroller.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  }, [ids, reduced]);

  const [initialDays] = useState(
    () =>
      new Set(
        events.map((event) => dayKey(new Date(event.at).getTime(), timeZone)),
      ),
  );
  const groups = useMemo<Group[]>(() => {
    const safeNow = Number.isFinite(now) ? now : Date.now();
    const today = dayKey(safeNow, timeZone),
      yesterday = previousDayKey(today);
    const heading = new Intl.DateTimeFormat(LOCALE, {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone,
    });
    const byDay = new Map<string, Row[]>();
    [...events]
      .map((event) => ({ ...event, time: new Date(event.at).getTime() }))
      .sort((a, b) => {
        const aOk = Number.isFinite(a.time);
        const bOk = Number.isFinite(b.time);
        if (!aOk && !bOk) return 0;
        if (!aOk) return 1;
        if (!bOk) return -1;
        return b.time - a.time;
      })
      .forEach((event) => {
        const day = dayKey(event.time, timeZone);
        byDay.set(day, [...(byDay.get(day) ?? []), { ...event, day }]);
      });
    return [...byDay].map(([day, rows]) => ({
      day,
      rows,
      label:
        day === UNKNOWN_DAY
          ? "Sin fecha"
          : day === today
            ? "Hoy"
            : day === yesterday
              ? "Ayer"
              : heading.format(new Date(rows[0]!.time)),
    }));
  }, [events, now, timeZone]);
  const formats = useMemo(
    () => ({
      clock: new Intl.DateTimeFormat(LOCALE, {
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      }),
      full: new Intl.DateTimeFormat(LOCALE, {
        weekday: "long",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      }),
    }),
    [timeZone],
  );

  // Rows entering view together follow decreasing gaps capped below 220ms so long feeds never feel metronomic.
  const revealBatch = useRef({ at: -Infinity, count: 0 });
  const schedule = useCallback(() => {
    if (reduced) return 0;
    const current = performance.now() / 1000;
    if (current - revealBatch.current.at > 0.12) {
      revealBatch.current = { at: current, count: 0 };
    }
    const rank = revealBatch.current.count++;
    return REVEAL_CAP * (1 - Math.exp((-rank * REVEAL_STEP) / REVEAL_CAP));
  }, [reduced]);
  const clock = useMemo<Clock>(
    () => ({ schedule, reduced, fresh: known.fresh }),
    [schedule, reduced, known.fresh],
  );

  return (
    <RevealClock.Provider value={clock}>
      <div
        data-ui=""
        className={styles.root}
        role="region"
        aria-label={label}
        tabIndex={-1}
      >
        <div
          ref={scrollerRef}
          className={styles.scroller}
          data-scrolls={scrolls || undefined}
          // A scrolling feed must be reachable by keyboard.
          tabIndex={scrolls ? 0 : undefined}
          style={
            scrolls
              ? ({ "--timeline-height": `${maxHeight}px` } as CSSProperties)
              : undefined
          }
        >
          {/* Presence starts enabled so markers keep their hidden first frame; rows and days present at mount opt out of entering themselves. */}
          <div ref={trackRef}>
            <AnimatePresence>
              {groups.map((group) => (
                <DaySection
                  key={group.day}
                  id={`${id}-${group.day}`}
                  fresh={!initialDays.has(group.day)}
                  reduced={reduced}
                >
                  <div
                    className={styles.day}
                    role="heading"
                    aria-level={3}
                    id={`${id}-${group.day}`}
                  >
                    <span>{group.label}</span>
                    <span className={styles.count} aria-hidden="true">
                      <RollingCount
                        value={group.rows.length}
                        reduced={reduced}
                      />{" "}
                      {group.rows.length === 1 ? "entrada" : "entradas"}
                    </span>
                    <span
                      className={styles.srOnly}
                    >{`, ${group.rows.length} ${group.rows.length === 1 ? "entrada" : "entradas"}`}</span>
                  </div>
                  <ol className={styles.list}>
                    <AnimatePresence>
                      {group.rows.map((row, index) => {
                        const validTime = Number.isFinite(row.time);
                        const safeNow = Number.isFinite(now) ? now : Date.now();
                        const today =
                          validTime &&
                          group.label === "Hoy" &&
                          safeNow - row.time < 12 * HOUR;
                        const time = !validTime
                          ? { short: "—", long: "" }
                          : today
                            ? relative(row.time, safeNow)
                            : {
                                short: formats.clock.format(new Date(row.time)),
                                long: "",
                              };
                        return (
                          <TimelineRow
                            key={row.id}
                            row={row}
                            last={index === group.rows.length - 1}
                            inFreshDay={!initialDays.has(group.day)}
                            timeLabel={time.short}
                            timeFull={
                              !validTime
                                ? ""
                                : today
                                  ? `${time.long}, ${formats.full.format(new Date(row.time))}`
                                  : formats.full.format(new Date(row.time))
                            }
                          />
                        );
                      })}
                    </AnimatePresence>
                  </ol>
                </DaySection>
              ))}
            </AnimatePresence>
          </div>
        </div>
        <span className={styles.srOnly} role="status">
          {known.announcement}
        </span>
      </div>
    </RevealClock.Provider>
  );
}
