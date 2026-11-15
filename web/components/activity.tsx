"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { components } from "../lib/api.generated";
import { actions, label, states } from "../lib/labels";
import { useRead, useContextLink, date, type Page } from "../lib/observation";
import { RefreshButton } from "./engine";
import { PageHeader, Panel } from "./page";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
type Activity = components["schemas"]["Activity"];
const ALL = "all";

export function ActivityView() {
  const id = useSearchParams().get("id");
  return <ActivityList key={id ?? ALL} experimentId={id} />;
}

function ActivityList({ experimentId }: { experimentId: string | null }) {
  const link = useContextLink();
  const [filters, setFilters] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const params = new URLSearchParams(filters);
  params.set("limit", "20");
  if (experimentId) params.set("experiment_id", experimentId);
  if (cursor) params.set("cursor", cursor);
  const { data, error, refresh } = useRead<Page<Activity>>(
    `/api/activity?${params}`,
  );
  return (
    <>
      <PageHeader
        title="Actividad"
        description={
          experimentId ? `Ejecución ${experimentId}` : "Registro de auditoría"
        }
        actions={<RefreshButton onClick={refresh} />}
      />
      <Panel label="Registro de actividad">
        {experimentId && (
          <Link href="/actividad" className="back-link">
            Ver todas las ejecuciones
          </Link>
        )}
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const q = new URLSearchParams();
            for (const key of ["action", "actor", "since", "until"]) {
              const value = String(form.get(key) ?? "");
              if (value && value !== ALL)
                q.set(
                  key,
                  key === "since" || key === "until"
                    ? new Date(value).toISOString()
                    : value,
                );
            }
            setFilters(q.toString());
            setCursor(null);
            setPrevious([]);
          }}
        >
          <Select
            label="Acción"
            name="action"
            defaultValue={ALL}
            options={[
              { value: ALL, label: "Todas" },
              ...Object.entries(actions).map(([value, name]) => ({
                value,
                label: name,
              })),
            ]}
          />
          <Input label="Operador" name="actor" />
          <Input label="Desde" name="since" type="datetime-local" />
          <Input label="Hasta" name="until" type="datetime-local" />
          <Button variant="secondary" type="submit">
            Filtrar actividad
          </Button>
        </form>
        {error && (
          <p role="alert" className="form-error">
            No se pudo actualizar: {error}
          </p>
        )}
        {!data ? (
          <p className="muted">Cargando actividad…</p>
        ) : (
          <DataTable
            label="Acciones registradas"
            rowKey="seq"
            rows={data.items}
            emptyMessage="No hay acciones que coincidan."
            columns={[
              {
                key: "created_at",
                label: "Fecha",
                sortable: false,
                render: (v) => date(String(v)),
              },
              {
                key: "action",
                label: "Acción",
                sortable: false,
                render: (v) => label(actions, String(v)),
              },
              {
                key: "detail",
                label: "Detalle",
                sortable: false,
                render: (v) => label(states, String(v ?? "")),
              },
              {
                key: "actor",
                label: "Operador",
                sortable: false,
                render: (v) => (
                  <code title={String(v)}>{String(v).slice(0, 8)}</code>
                ),
              },
              {
                key: "experiment_id",
                label: "Ejecución",
                sortable: false,
                render: (v) =>
                  v ? (
                    <Link
                      href={link("/experimentos", String(v))}
                      title={String(v)}
                    >
                      {String(v).slice(0, 8)}
                    </Link>
                  ) : (
                    "—"
                  ),
              },
            ]}
          />
        )}
        <div className="pager">
          <Button
            variant="secondary"
            size="sm"
            disabled={!previous.length}
            onClick={() => {
              setCursor(previous.at(-1) ?? null);
              setPrevious((p) => p.slice(0, -1));
            }}
          >
            Anterior
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!data?.next_cursor}
            onClick={() => {
              setPrevious((p) => [...p, cursor]);
              setCursor(data!.next_cursor);
            }}
          >
            Siguiente
          </Button>
        </div>
      </Panel>
    </>
  );
}
