"use client";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { InputHTMLAttributes } from "react";
import { motion, type Transition } from "motion/react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./password-field.module.css";

function focusedInRoot(node: HTMLInputElement) {
  const root = node.getRootNode();
  return "activeElement" in root
    ? (root as Document | ShadowRoot).activeElement
    : node.ownerDocument.activeElement;
}
interface PasswordFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  label: string;
}
/** One eye that a slash draws across, cutting the outline beneath it, instead of swapping two icons. */
function EyeMorph({ slashed }: { slashed: boolean }) {
  const reduced = useLiveReducedMotion();
  const maskId = `eye-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const slash = reduced
    ? { pathLength: 1, opacity: slashed ? 1 : 0 }
    : { pathLength: slashed ? 1 : 0, opacity: slashed ? 1 : 0 };
  const transition: Transition = reduced
    ? {
        pathLength: { duration: 0 },
        opacity: {
          duration: motionTokens.duration.instant,
          ease: [...motionTokens.ease.standard],
        },
      }
    : {
        pathLength: {
          duration: slashed
            ? motionTokens.duration.fast
            : motionTokens.duration.instant,
          ease: [
            ...(slashed ? motionTokens.ease.enter : motionTokens.ease.exit),
          ],
        },
        opacity: {
          duration: motionTokens.duration.instant,
          ease: [...motionTokens.ease.standard],
        },
      };
  return (
    <svg
      key={reduced ? "reduced" : "animated"}
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <mask
        id={maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="24"
        height="24"
      >
        <rect width="24" height="24" fill="white" stroke="none" />
        <motion.path
          d="M2 2l20 20"
          stroke="black"
          strokeWidth={5}
          initial={false}
          animate={slash}
          transition={transition}
        />
      </mask>
      <g mask={`url(#${maskId})`}>
        <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <circle cx="12" cy="12" r="3" />
      </g>
      <motion.path
        d="M2 2l20 20"
        initial={false}
        animate={slash}
        transition={transition}
      />
    </svg>
  );
}
export function PasswordField({ label, ...props }: PasswordFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [toggled, setToggled] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selection = useRef<{
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
    value: string;
    root: Node;
    active: Element | null;
  } | null>(null);
  useLayoutEffect(() => {
    const range = selection.current;
    selection.current = null;
    if (range) {
      const node = inputRef.current;
      // React may restore the input type after this commit; defer the range until that event completes.
      const timer = window.setTimeout(() => {
        if (
          node &&
          inputRef.current === node &&
          node.type === (visible ? "text" : "password") &&
          node.value === range.value &&
          node.getRootNode() === range.root &&
          focusedInRoot(node) === range.active
        )
          node.setSelectionRange(range.start, range.end, range.direction);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [visible]);
  // data-reveal only appears after the first toggle, so the value resolves on each change but never on mount.
  return (
    <div data-ui="" className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <div className={styles.shell}>
        <input
          data-ui-border-focus=""
          data-ui-reset-input=""
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...props}
          ref={inputRef}
          id={id}
          type={visible ? "text" : "password"}
          data-reveal={toggled ? (visible ? "shown" : "hidden") : undefined}
          className={styles.input}
        />
        <button
          type="button"
          disabled={props.disabled}
          onClick={() => {
            const input = inputRef.current;
            if (input?.selectionStart != null && input.selectionEnd != null)
              selection.current = {
                start: input.selectionStart,
                end: input.selectionEnd,
                direction: input.selectionDirection ?? "none",
                value: input.value,
                root: input.getRootNode(),
                active: focusedInRoot(input),
              };
            setVisible((current) => !current);
            setToggled(true);
          }}
          aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
          aria-pressed={visible}
        >
          <EyeMorph slashed={visible} />
        </button>
      </div>
    </div>
  );
}
