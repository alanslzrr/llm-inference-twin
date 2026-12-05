"use client";

import { forwardRef, useEffect, useRef } from "react";
import type { FormEvent, HTMLAttributes, KeyboardEvent, ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import styles from "./chat.module.css";

/** Conversation log that follows new content unless the reader scrolled up. */
export function ChatScroller({
  children,
  label,
  busy = false,
}: {
  children: ReactNode;
  label: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const node = ref.current;
    if (node && pinned.current) node.scrollTop = node.scrollHeight;
  });
  return (
    <div
      ref={ref}
      className={styles.scroller}
      role="log"
      aria-label={label}
      aria-live="polite"
      aria-busy={busy}
      onScroll={(event) => {
        const node = event.currentTarget;
        pinned.current =
          node.scrollHeight - node.scrollTop - node.clientHeight < 24;
      }}
    >
      {children}
    </div>
  );
}

/** One turn: the operator's on the right, the assistant's on the left. */
export function Bubble({
  from,
  tone = "default",
  children,
  footer,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  from: "user" | "assistant";
  tone?: "default" | "muted";
  footer?: ReactNode;
}) {
  return (
    <div {...props} className={styles.message} data-from={from}>
      <div className={styles.bubble} data-from={from} data-tone={tone}>
        {children}
      </div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}

/** Text area with its send button inside one bordered group. */
export const ChatInput = forwardRef<
  HTMLTextAreaElement,
  {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    disabled?: boolean;
    busy?: boolean;
    label: string;
    placeholder?: string;
    maxLength?: number;
  }
>(function ChatInput(
  { value, onChange, onSubmit, disabled, busy, label, placeholder, maxLength },
  ref,
) {
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!disabled && !busy && value.trim()) onSubmit();
  }
  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing)
      submit(event);
  }
  return (
    <form className={styles.group} onSubmit={submit} data-disabled={disabled}>
      <textarea
        ref={ref}
        className={styles.textarea}
        data-ui-border-focus
        aria-label={label}
        placeholder={placeholder}
        value={value}
        rows={1}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keys}
      />
      <button
        type="submit"
        className={styles.send}
        aria-label="Enviar"
        disabled={disabled || busy || !value.trim()}
      >
        <ArrowUp size={16} strokeWidth={2} aria-hidden />
      </button>
    </form>
  );
});
