"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  FlaskConical,
  History,
  Layers,
  LayoutGrid,
  Server,
  Workflow,
} from "lucide-react";
import { useContextLink } from "../lib/observation";
import { Alert } from "./ui/alert";
import { ThemeSwitch } from "./ui/theme-switch";
import { Logout } from "./logout";
import { Assistant } from "./assistant";
import { RecommendationNotice } from "./recommendation-notice";

const navigation = [
  { href: "/resumen", label: "Resumen", icon: LayoutGrid },
  { href: "/servicio", label: "Servicio", icon: Server },
  { href: "/flujo", label: "Flujo", icon: Workflow },
  { href: "/experimentos", label: "Experimentos", icon: FlaskConical },
  { href: "/gemelo", label: "Gemelo", icon: Layers },
  { href: "/actividad", label: "Actividad", icon: History },
];

/** Checks the session every minute and on focus; 401 and 403 leave the panel. */
function useSessionCheck(pathname: string) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const result = await fetch("/api/session", {
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (!active) return;
        if (result.status === 401)
          window.location.replace("/acceso?reason=session");
        else if (result.status === 403) window.location.replace("/sin-permiso");
        setOffline(
          !result.ok && result.status !== 401 && result.status !== 403,
        );
      } catch {
        if (active) setOffline(true);
      }
    }
    void check();
    const interval = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener("focus", check);
    };
  }, [pathname]);
  return offline;
}

function firstGrapheme(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("es", { granularity: "grapheme" });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value;
    if (first?.segment) return first.segment.toLocaleUpperCase("es");
  }
  const [first] = Array.from(trimmed);
  return first ? first.toLocaleUpperCase("es") : null;
}

function avatarInitial(name: string, email: string): string {
  return firstGrapheme(name) ?? firstGrapheme(email) ?? "O";
}

export function Shell({
  user,
  children,
}: {
  user: { name: string; email: string };
  children: ReactNode;
}) {
  const pathname = usePathname();
  const link = useContextLink();
  const offline = useSessionCheck(pathname);
  const displayName = user.name.trim() || user.email.trim() || "Operador";
  const displayEmail = user.email.trim();
  return (
    <div className="shell">
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>
      <aside className="sidebar">
        <Link href="/resumen" className="brand">
          <span className="brand-mark" aria-hidden>
            IT
          </span>
          <strong>Inference Twin</strong>
        </Link>
        <nav aria-label="Navegación principal">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={link(href)}
              className="nav-item"
              aria-current={pathname === href ? "page" : undefined}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
        <div className="profile">
          <span className="avatar" aria-hidden>
            {avatarInitial(user.name, user.email)}
          </span>
          <span className="profile-name">
            <strong title={displayName}>{displayName}</strong>
            {displayEmail && displayEmail !== displayName && (
              <span title={displayEmail}>{displayEmail}</span>
            )}
          </span>
          <ThemeSwitch />
          <Logout />
        </div>
      </aside>
      <main id="contenido" tabIndex={-1} className="content">
        <Alert
          tone="warning"
          title="Sin conexión con la aplicación"
          open={offline}
        >
          No se puede comprobar la sesión.
        </Alert>
        <RecommendationNotice />
        {children}
      </main>
      <Assistant owner={user.email} />
    </div>
  );
}
