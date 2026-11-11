"use client";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { SignOut } from "@phosphor-icons/react";
import { useState } from "react";
import { authClient } from "../lib/auth-client";

export function Logout({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    setBusy(true);
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error("logout");
      window.location.assign("/acceso");
    } catch {
      setError("No se pudo cerrar la sesión. Inténtalo de nuevo.");
      setBusy(false);
    }
  }
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger asChild>
        <button
          className={compact ? "icon-button" : "button secondary"}
          aria-label="Cerrar sesión"
        >
          <SignOut size={20} aria-hidden />
          {!compact && "Cerrar sesión"}
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          className="dialog-content"
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <span className="dialog-icon">
            <SignOut size={26} aria-hidden />
          </span>
          <AlertDialog.Title>¿Cerrar la sesión?</AlertDialog.Title>
          <AlertDialog.Description>
            Saldrás del panel de control. Necesitarás tus credenciales para
            volver a entrar.
          </AlertDialog.Description>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel asChild>
              <button className="button secondary" disabled={busy}>
                Seguir en el panel
              </button>
            </AlertDialog.Cancel>
            <button className="button primary" onClick={logout} disabled={busy}>
              {busy ? "Cerrando…" : "Confirmar salida"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
