"use client";
import { useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { PasswordField } from "./ui/password-field";

export function LoginForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
            ? "Demasiados intentos. Espera un minuto."
            : "Correo o contraseña incorrectos.",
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
      setError("No se pudo conectar con la aplicación.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="login-form" aria-busy={busy}>
      <Input
        label="Correo electrónico"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        required
        disabled={busy}
      />
      <PasswordField
        label="Contraseña"
        name="password"
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        required
        disabled={busy}
      />
      <div className="form-feedback">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <Button type="submit" size="lg" loading={busy} className="wide">
        Entrar
      </Button>
    </form>
  );
}
