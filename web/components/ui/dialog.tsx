"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { HTMLMotionProps, Transition } from "motion/react";
import { X } from "lucide-react";
import { motionTokens } from "./motion-tokens";
import { useLiveReducedMotion } from "./use-live-reduced-motion";
import styles from "./dialog.module.css";

/** Mirrors the open state so the content can stay mounted while it animates out, and retarget mid-flight if it is reopened or closed early. */
const OpenContext = createContext(false);

export function Dialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <OpenContext.Provider value={open}>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        {children}
      </DialogPrimitive.Root>
    </OpenContext.Provider>
  );
}

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

type DialogContentProps = Omit<
  ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
  "title" | "className" | "onPointerDownOutside" | "onEscapeKeyDown"
> & { title: string; children: ReactNode };

const fade: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
};
const leave: Transition = {
  duration: motionTokens.duration.exit,
  ease: [...motionTokens.ease.exit],
};

/** The exit remains painted briefly but is no longer an interactive modal. */
const PresencePanel = forwardRef<
  HTMLDivElement,
  Omit<HTMLMotionProps<"div">, "children"> & { children?: ReactNode }
>(function PresencePanel(props, ref) {
  const present = useIsPresent();
  return (
    <motion.div
      {...props}
      ref={ref}
      inert={!present || props.inert}
      aria-hidden={present ? props["aria-hidden"] : true}
    >
      {props.children}
    </motion.div>
  );
});

export function DialogContent({
  title,
  children,
  ...props
}: DialogContentProps) {
  const open = useContext(OpenContext);
  const reduced = useLiveReducedMotion();
  // Record the state at pointerdown, before a trigger can reopen a dialog that is leaving.
  // Pointer-event timestamps are not guaranteed to use performance.now()'s time origin.
  const openRef = useRef(open);
  const pointerOpen = useRef(new WeakMap<Event, boolean>());
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);
  useEffect(() => {
    const remember = (event: PointerEvent) => {
      pointerOpen.current.set(event, openRef.current);
    };
    document.addEventListener("pointerdown", remember, true);
    return () => document.removeEventListener("pointerdown", remember, true);
  }, []);
  const pressOutside: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  >["onPointerDownOutside"] = (event) => {
    if (
      !openRef.current ||
      pointerOpen.current.get(event.detail.originalEvent) === false
    )
      event.preventDefault();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) event.preventDefault();
  };
  const inner = (
    <>
      <div className={styles.header}>
        <DialogPrimitive.Title className={styles.title}>
          {title}
        </DialogPrimitive.Title>
        <DialogPrimitive.Close className={styles.close} aria-label="Cerrar">
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </DialogPrimitive.Close>
      </div>
      <div className={styles.body}>{children}</div>
    </>
  );
  // The overlay fades while the dialog rises 8px and scales up on a spring. Closing is shorter and quieter, and starts from wherever the entrance is.
  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Portal key="dialog" forceMount>
          <DialogPrimitive.Overlay asChild forceMount>
            <motion.div
              className={styles.overlay}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: reduced ? fade : leave }}
              transition={
                reduced
                  ? fade
                  : {
                      duration: motionTokens.duration.standard,
                      ease: [...motionTokens.ease.enter],
                    }
              }
            />
          </DialogPrimitive.Overlay>
          <DialogPrimitive.Content
            {...props}
            aria-modal
            onEscapeKeyDown={escape}
            onPointerDownOutside={pressOutside}
            asChild
            forceMount
          >
            <PresencePanel
              data-ui=""
              className={styles.content}
              initial={
                reduced
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      transform: "translate3d(0, 8px, 0) scale(0.96)",
                    }
              }
              animate={
                reduced
                  ? { opacity: 1 }
                  : {
                      opacity: 1,
                      transform: "translate3d(0, 0px, 0) scale(1)",
                      transitionEnd: { transform: "none" },
                    }
              }
              exit={
                reduced
                  ? { opacity: 0, transition: fade }
                  : {
                      opacity: 0,
                      transform: "translate3d(0, 4px, 0) scale(0.97)",
                      transition: leave,
                    }
              }
              transition={
                reduced
                  ? fade
                  : {
                      default: motionTokens.spring.smooth,
                      opacity: {
                        duration: motionTokens.duration.fast,
                        ease: [...motionTokens.ease.enter],
                      },
                    }
              }
            >
              {inner}
            </PresencePanel>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      )}
    </AnimatePresence>
  );
}
