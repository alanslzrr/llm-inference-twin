"use client";
import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeSlash } from "@phosphor-icons/react";
import { authClient } from "../lib/auth-client";

export function LoginForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const result = await authClient.signIn.email({
        email: String(data.get("email")),
        password: String(data.get("password")),
      });
      if (result.error) {
        setError(
          result.error.status === 429
            ? "Demasiados intentos. Espera un minuto antes de volver a entrar."
            : "No hemos podido iniciar sesión. Comprueba el correo y la contraseña.",
        );
        return;
      }
      const response = await fetch("/api/session", { cache: "no-store" });
      if (response.status === 403) {
        window.location.assign("/sin-permiso");
        return;
      }
      if (!response.ok) throw new Error("session");
      window.location.assign("/resumen");
    } catch {
      setError(
        "No se pudo conectar. Comprueba la conexión e inténtalo de nuevo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="login-form" aria-busy={busy}>
      <div className="field">
        <label htmlFor="email">Correo electrónico</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          placeholder="tu@correo.com"
          disabled={busy}
        />
      </div>
      <div className="field">
        <label htmlFor="password">Contraseña</label>
        <div className="password-field">
          <input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            required
            disabled={busy}
            aria-describedby={error ? "login-error" : undefined}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeSlash size={19} /> : <Eye size={19} />}
          </button>
        </div>
      </div>
      {error && (
        <p className="form-error" role="alert" id="login-error">
          {error}
        </p>
      )}
      <button type="submit" className="button primary wide" disabled={busy}>
        {busy ? "Iniciando sesión…" : "Entrar al panel"}
        <ArrowRight size={18} aria-hidden />
      </button>
      <p className="form-help">
        Acceso reservado a operadores autorizados.
        <br />
        Si necesitas acceso, contacta con quien administra este equipo.
      </p>
    </form>
  );
}
