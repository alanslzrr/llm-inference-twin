"use client";
import { useRef, useState } from "react";
import { LogOut } from "lucide-react";
import { authClient } from "../lib/auth-client";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "./ui/dialog";

export function Logout({ labelled = false }: { labelled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  async function logout() {
    setBusy(true);
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error("logout");
      window.location.assign("/acceso");
    } catch {
      setError("No se pudo cerrar la sesión.");
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogTrigger asChild>
        <Button
          variant={labelled ? "secondary" : "ghost"}
          size="sm"
          aria-label="Cerrar sesión"
          className={labelled ? undefined : "icon-button"}
        >
          <LogOut size={16} strokeWidth={1.75} aria-hidden />
          {labelled && "Cerrar sesión"}
        </Button>
      </DialogTrigger>
      <DialogContent
        role="alertdialog"
        title="¿Cerrar la sesión?"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <div className="dialog-actions">
          <DialogClose asChild>
            <Button ref={cancel} variant="secondary" disabled={busy}>
              Cancelar
            </Button>
          </DialogClose>
          <Button loading={busy} onClick={() => void logout()}>
            Salir
          </Button>
        </div>
        {error && (
          <p
            role="alert"
            className="form-error"
            style={{ marginTop: "var(--space-3)" }}
          >
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
