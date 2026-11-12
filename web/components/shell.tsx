"use client";
import Link from "next/link";
import { useContextLink } from "../lib/observation";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  SquaresFour,
  ChartLineUp,
  HardDrives,
  Flask,
  Intersect,
  ClockCounterClockwise,
  ArrowUpRight,
} from "@phosphor-icons/react";
import { Logout } from "./logout";

const navigation = [
  { href: "/resumen", label: "Resumen", icon: ChartLineUp },
  { href: "/servicio", label: "Servicio", icon: HardDrives },
  { href: "/experimentos", label: "Experimentos", icon: Flask },
  { href: "/gemelo", label: "Gemelo", icon: Intersect },
  { href: "/actividad", label: "Actividad", icon: ClockCounterClockwise },
];
export function Shell({
  user,
  children,
}: {
  user: { name: string; email: string };
  children: ReactNode;
}) {
  const pathname = usePathname();
  const contextLink = useContextLink();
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
  const current = navigation.find((item) => pathname === item.href);
  return (
    <div className="app-shell">
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>
      <aside className="sidebar" aria-label="Panel de control">
        <Link href="/resumen" className="brand">
          <span className="brand-mark">
            <SquaresFour size={23} weight="fill" aria-hidden />
          </span>
          <span>
            Inference Twin<small>CONTROL DE INFERENCIA</small>
          </span>
        </Link>
        <div className="workspace-label">
          <span className="workspace-icon">L</span>
          <span>
            Laboratorio local<small>Espacio de trabajo</small>
          </span>
        </div>
        <p className="nav-caption">PLATAFORMA</p>
        <nav aria-label="Navegación principal">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={contextLink(href)}
              className="nav-link"
              aria-current={pathname === href ? "page" : undefined}
            >
              <Icon
                size={21}
                weight={pathname === href ? "duotone" : "regular"}
                aria-hidden
              />
              {label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="local-note">
            <span className="dot neutral" />
            Entorno de desarrollo
            <ArrowUpRight size={14} aria-hidden />
          </div>
          <div className="user-row">
            <span className="avatar" aria-hidden>
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="user-details">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </span>
            <Logout compact />
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span className="breadcrumb">
            Plataforma <span>/</span>{" "}
            <strong>{current?.label ?? "Panel"}</strong>
          </span>
          <span className="environment-tag">
            LOCAL <span className="dot blue" />
          </span>
        </header>
        {offline && (
          <div className="connection-warning" role="alert">
            Sin conexión con la aplicación. No se puede comprobar la sesión.
          </div>
        )}
        <main id="contenido" tabIndex={-1} className="main-content">
          {children}
        </main>
        <footer className="workspace-footer">
          <span>LLM Inference Twin</span>
          <span>Observación · Predicción · Control</span>
        </footer>
      </div>
    </div>
  );
}
