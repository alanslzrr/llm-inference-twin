"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MessageCircleQuestion, Plus, X } from "lucide-react";
import { useRead, type Observation } from "../lib/observation";
import { Bubble, ChatInput, ChatScroller } from "./ui/chat";
import { SegmentedControl } from "./ui/segmented-control";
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

type Conversation = { id: string; updated: number; turns: Turn[] };

/** Conversations kept per browser and operator; the oldest beyond this limit are dropped. */
const KEEP = 20;

function load(key: string): Conversation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function save(key: string, conversations: Conversation[]) {
  try {
    localStorage.setItem(key, JSON.stringify(conversations.slice(0, KEEP)));
  } catch {
    // Without storage the conversation still works; it just is not kept.
  }
}

function newConversation(): Conversation {
  return { id: crypto.randomUUID(), updated: Date.now(), turns: [] };
}

const when = new Intl.DateTimeFormat("es-ES", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The run open on screen: Resumen, Flujo and Experimentos keep it in `?id=`. */
function openRun(page: string): string | null {
  if (!["resumen", "flujo", "experimentos"].includes(page)) return null;
  const id = new URLSearchParams(window.location.search).get("id");
  return id && UUID.test(id) ? id : null;
}

/**
 * Floating island to ask the twin about its own records. It is mounted once in the shell, so
 * the conversation survives navigation, and the current section picks the suggestions. While an
 * experiment runs the input is disabled; the API refuses as well, this only says so earlier.
 * Conversations are kept in the browser per operator, so a reload brings back the last one and
 * Historial lists the earlier ones.
 */
export function Assistant({ owner }: { owner: string }) {
  const pathname = usePathname();
  const page = pageOf(pathname);
  const key = `twin-assistant:${owner}`;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [saved, setSaved] = useState<Conversation[]>([]);
  const [current, setCurrent] = useState<Conversation>(newConversation);
  const turns = current.turns;
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Polls only while the island is open.
  const live = useRead<Observation>(open ? "/api/observation" : null, 5000);
  const running = Boolean(live.data?.active_experiment_id);

  // Storage is read after mounting so the server render and the first client render match.
  useEffect(() => {
    const stored = load(key);
    setSaved(stored);
    if (stored[0]) setCurrent(stored[0]);
  }, [key]);

  // Saved once each answer ends; failed answers stay out, as they do from the model's history.
  useEffect(() => {
    if (busy) return;
    const kept = current.turns.filter((t) => !t.failed && t.content);
    if (!kept.length) return;
    setSaved((all) => {
      const next = [
        { ...current, turns: kept.map(({ status: _, ...turn }) => turn) },
        ...all.filter((c) => c.id !== current.id),
      ];
      save(key, next);
      return next;
    });
  }, [busy, current, key]);

  useEffect(() => {
    if (open && view === "chat") input.current?.focus();
  }, [open, view]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function setTurns(change: (all: Turn[]) => Turn[]) {
    setCurrent((c) => ({ ...c, updated: Date.now(), turns: change(c.turns) }));
  }

  /** Applies a stream event to the assistant turn being written, always the last one. */
  function update(change: (turn: Turn) => Turn) {
    setTurns((all) => [...all.slice(0, -1), change(all[all.length - 1])]);
  }

  function startNew() {
    setCurrent(newConversation());
    setDraft("");
    setView("chat");
  }

  function reopen(conversation: Conversation) {
    setCurrent(conversation);
    setView("chat");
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
        body: JSON.stringify({ question, page, history, experiment_id: openRun(page) }),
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
          <div className={styles.toolbar}>
            <SegmentedControl
              label="Vista del asistente"
              options={[
                { value: "chat", label: "Conversación" },
                { value: "history", label: "Historial" },
              ]}
              value={view}
              onValueChange={(value) => setView(value as "chat" | "history")}
              disabled={busy}
            />
            <button
              type="button"
              className={styles.close}
              aria-label="Nueva conversación"
              title="Nueva conversación"
              onClick={startNew}
              disabled={busy}
            >
              <Plus size={16} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
          {view === "history" ? (
            <ul className={styles.history} aria-label="Conversaciones guardadas">
              {saved.length === 0 && (
                <li className={styles.empty}>Aún no hay conversaciones guardadas.</li>
              )}
              {saved.map((conversation) => {
                const asked = conversation.turns.filter((t) => t.role === "user");
                return (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      className={styles.entry}
                      aria-current={conversation.id === current.id || undefined}
                      onClick={() => reopen(conversation)}
                    >
                      <span className={styles.entryTitle}>{asked[0]?.content}</span>
                      <span className={styles.entryMeta}>
                        {when.format(conversation.updated)} · {asked.length}{" "}
                        {asked.length === 1 ? "pregunta" : "preguntas"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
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
          )}
          {view === "chat" && running && (
            <p className={styles.notice} role="status">
              Disponible cuando no haya un ensayo en curso.
            </p>
          )}
          {view === "chat" && (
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
          )}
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
