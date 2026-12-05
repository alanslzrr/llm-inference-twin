"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MessageCircleQuestion, X } from "lucide-react";
import { useRead, type Observation } from "../lib/observation";
import { Bubble, ChatInput, ChatScroller } from "./ui/chat";
import styles from "./assistant.module.css";

type Page =
  | "resumen"
  | "servicio"
  | "flujo"
  | "experimentos"
  | "gemelo"
  | "actividad";

type Turn = {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  status?: string;
  failed?: boolean;
};

const suggestions: Record<Page, string[]> = {
  resumen: [
    "Resume lo que pasó hoy",
    "¿Qué ventanas no se pudieron evaluar y por qué?",
  ],
  servicio: [
    "¿Qué perfil recomiendas y por qué?",
    "¿Cuánto tarda un cambio de perfil?",
    "¿Hay copias de seguridad automáticas?",
  ],
  flujo: ["¿Por qué crece la cola con serial?", "Resume el último ensayo"],
  experimentos: ["¿Qué ensayos fallaron hoy y por qué?", "Resume el último ensayo"],
  gemelo: [
    "¿Qué pasa si se duplica la carga?",
    "¿Cuándo responde el gemelo «no evaluable»?",
  ],
  actividad: ["Resume lo que pasó hoy", "¿Cuál fue el último cambio de perfil?"],
};

function pageOf(pathname: string): Page {
  const name = pathname.split("/")[1];
  return name in suggestions ? (name as Page) : "resumen";
}

/** The small model sometimes marks emphasis with **; show it as bold, nothing else. */
function Rich({ text }: { text: string }) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, index) =>
    index % 2 ? <strong key={index}>{part}</strong> : <Fragment key={index}>{part}</Fragment>,
  );
}

/**
 * Floating island to ask the twin about its own records. It is mounted once in the shell, so
 * the conversation survives navigation, and the current section picks the suggestions. While an
 * experiment runs the input is disabled; the API refuses as well, this only says so earlier.
 */
export function Assistant() {
  const pathname = usePathname();
  const page = pageOf(pathname);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Polls only while the island is open.
  const live = useRead<Observation>(open ? "/api/observation" : null, 5000);
  const running = Boolean(live.data?.active_experiment_id);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  /** Applies a stream event to the assistant turn being written, always the last one. */
  function update(change: (turn: Turn) => Turn) {
    setTurns((all) => [...all.slice(0, -1), change(all[all.length - 1])]);
  }

  async function ask(question: string) {
    // The API accepts six turns at most; failed answers would only confuse the model.
    const history = turns
      .filter((t) => !t.failed && t.content)
      .slice(-6)
      .map(({ role, content }) => ({ role, content }));
    setTurns((all) => [
      ...all,
      { role: "user", content: question },
      { role: "assistant", content: "", status: "Consultando los datos del gemelo" },
    ]);
    setDraft("");
    setBusy(true);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, page, history }),
      });
      if (!response.ok || !response.body) {
        const error = await response.json().catch(() => null);
        update((t) => ({
          ...t,
          status: undefined,
          failed: true,
          content: error?.message ?? "No se pudo consultar al asistente.",
        }));
        return;
      }
      // NDJSON: one event per line; a chunk may end in the middle of a line.
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.type === "delta")
            update((t) => ({ ...t, status: undefined, content: t.content + event.text }));
          else if (event.type === "status") update((t) => ({ ...t, status: event.text }));
          else if (event.type === "done")
            update((t) => ({ ...t, status: undefined, sources: event.sources }));
          else if (event.type === "error")
            update((t) => ({ ...t, status: undefined, failed: true, content: event.message }));
        }
      }
    } catch {
      update((t) => ({
        ...t,
        status: undefined,
        failed: true,
        content: "Se perdió la conexión con el asistente.",
      }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.anchor}>
      {open && (
        <section
          className={styles.island}
          role="dialog"
          aria-label="Pregunta al gemelo"
          onKeyDown={(event) => event.key === "Escape" && close()}
        >
          <header className={styles.header}>
            <div>
              <h2 className={styles.title}>Pregunta al gemelo</h2>
              <p className={styles.subtitle}>Responde con los datos registrados</p>
            </div>
            <button type="button" className={styles.close} aria-label="Cerrar" onClick={close}>
              <X size={16} strokeWidth={1.75} aria-hidden />
            </button>
          </header>
          <ChatScroller label="Conversación con el asistente" busy={busy}>
            {turns.length === 0 && !running && (
              <div className={styles.suggestions}>
                {suggestions[page].map((text) => (
                  <button
                    key={text}
                    type="button"
                    className={styles.suggestion}
                    disabled={busy}
                    onClick={() => void ask(text)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
            {turns.map((turn, index) => (
              <Bubble
                key={index}
                from={turn.role}
                tone={turn.failed || (turn.status && !turn.content) ? "muted" : "default"}
                footer={
                  turn.sources?.length ? `Datos: ${turn.sources.join(" · ")}` : undefined
                }
              >
                {turn.status && !turn.content ? (
                  <span className={styles.status}>{turn.status}…</span>
                ) : (
                  <Rich text={turn.content} />
                )}
              </Bubble>
            ))}
          </ChatScroller>
          {running && (
            <p className={styles.notice} role="status">
              Disponible cuando no haya un ensayo en curso.
            </p>
          )}
          <ChatInput
            ref={input}
            label="Pregunta"
            placeholder={running ? "Ensayo en curso" : "Escribe una pregunta"}
            value={draft}
            onChange={setDraft}
            onSubmit={() => void ask(draft.trim())}
            disabled={running}
            busy={busy}
            maxLength={500}
          />
          <p className={styles.disclaimer}>Modelo local en CPU · puede equivocarse</p>
        </section>
      )}
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        aria-label={open ? "Cerrar el asistente" : "Pregunta al gemelo"}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {open ? (
          <X size={20} strokeWidth={1.75} aria-hidden />
        ) : (
          <MessageCircleQuestion size={22} strokeWidth={1.75} aria-hidden />
        )}
      </button>
    </div>
  );
}
