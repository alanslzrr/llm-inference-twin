"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { components } from "../lib/api.generated";
import {
  actions,
  formatActivityDetail,
  label,
  profileShort,
  states,
} from "../lib/labels";
import { useRead, useContextLink, date, type Page } from "../lib/observation";
import { RefreshButton } from "./engine";
import { Details, PageHeader, Panel } from "./page";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { CollapsePresence, PresenceSwap } from "./ui/presence";
import { Select } from "./ui/select";
import { SkeletonTable } from "./ui/skeleton";
import { useLiveReducedMotion } from "./ui/use-live-reduced-motion";
type Activity = components["schemas"]["Activity"];
type Change = components["schemas"]["ProfileChange"];
const ALL = "all";

function ActionDetail({
  item,
  direction,
  onClose,
}: {
  item: Activity;
  direction: number;
  onClose: () => void;
}) {
  const link = useContextLink();
  const reduced = useLiveReducedMotion();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "nearest",
    });
  }, [item.seq, reduced]);
  const changes = useRead<Change[]>(
    item.experiment_id
      ? `/api/profile-changes?experiment_id=${item.experiment_id}&limit=10`
      : null,
    0,
  );
  const isProfileAction = item.action.startsWith("profile_change");
  const related = (() => {
    const list = changes.data ?? [];
    if (!list.length) return null;
    if (!isProfileAction) return list[0];
    const target = Date.parse(item.created_at);
    return list.reduce((best, current) =>
      Math.abs(Date.parse(current.created_at) - target) <
      Math.abs(Date.parse(best.created_at) - target)
        ? current
        : best,
    );
  })();
  const evaluation = (
    related?.result as { evaluation?: { state: string } } | null | undefined
  )?.evaluation;
  const rows: [string, ReactNode][] = [
    ["Fecha", date(item.created_at)],
    ["Acción", label(actions, item.action)],
    ["Detalle", formatActivityDetail(item.action, item.detail)],
    ["Operador", item.actor ? <code key="actor">{item.actor}</code> : "—"],
    [
      "Ejecución",
      item.experiment_id ? (
        <code key="experiment">{item.experiment_id}</code>
      ) : (
        "—"
      ),
    ],
    ...(related
      ? ([
          [
            "Cambio de perfil",
            [
              related.previous || related.profile
                ? `${profileShort[related.previous] ?? related.previous ?? "—"} → ${profileShort[related.profile] ?? related.profile ?? "—"}`
                : null,
              related.state ? label(states, related.state) : null,
            ]
              .filter(Boolean)
              .join(" · ") || "—",
          ],
          ...(related.scenario_id
            ? ([
                [
                  "Escenario",
                  <code key="scenario">{related.scenario_id}</code>,
                ],
              ] as [string, ReactNode][])
            : []),
          ...(evaluation
            ? ([
                [
                  "Evaluación posterior",
                  evaluation.state === "evaluated"
                    ? "Evaluada"
                    : "No evaluable",
                ],
              ] as [string, ReactNode][])
            : []),
        ] as [string, ReactNode][])
      : []),
  ];
  return (
    <section
      ref={ref}
      className="record detail-card"
      aria-label="Detalle de la acción"
    >
      <div className="subsection-header">
        <h2>Detalle de la acción</h2>
        <Button variant="secondary" size="sm" onClick={onClose}>
          Cerrar
        </Button>
      </div>
      <PresenceSwap viewKey={String(item.seq)} direction={direction} axis="y">
        <div className="record">
          <Details items={rows} />
          {(item.experiment_id || related) && (
            <div className="links">
              {item.experiment_id && (
                <Link href={link("/experimentos", item.experiment_id)}>
                  Ver ejecución
                </Link>
              )}
              {related?.scenario_id && (
                <Link
                  href={link("/gemelo", related.experiment_id, {
                    scenario: related.scenario_id,
                  })}
                >
                  Ver escenario
                </Link>
              )}
              {related && (
                <Link href={link("/servicio", related.experiment_id)}>
                  Ver cambio en Servicio
                </Link>
              )}
            </div>
          )}
        </div>
      </PresenceSwap>
    </section>
  );
}

export function ActivityView() {
  const id = useSearchParams().get("id");
  return <ActivityList key={id ?? ALL} experimentId={id} />;
}

function ActivityList({ experimentId }: { experimentId: string | null }) {
  const link = useContextLink();
  const [filters, setFilters] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [selected, setSelected] = useState<Activity | null>(null);
  const [detailState, setDetailState] = useState<{
    item: Activity | null;
    direction: number;
  }>({ item: null, direction: 1 });
  if (selected && selected.seq !== detailState.item?.seq) {
    setDetailState({
      item: selected,
      direction:
        detailState.item && selected.seq > detailState.item.seq ? -1 : 1,
    });
  }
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
              if (!value || value === ALL) continue;
              if (key === "since" || key === "until") {
                const parsed = new Date(value);
                if (!Number.isNaN(parsed.getTime()))
                  q.set(key, parsed.toISOString());
              } else {
                q.set(key, value);
              }
            }
            setFilters(q.toString());
            setCursor(null);
            setPrevious([]);
            setSelected(null);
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
          <Input
            label="Operador"
            name="actor"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          <Input
            label="Desde"
            name="since"
            type="datetime-local"
            enterKeyHint="next"
          />
          <Input
            label="Hasta"
            name="until"
            type="datetime-local"
            enterKeyHint="search"
          />
          <Button variant="secondary" type="submit">
            Filtrar actividad
          </Button>
        </form>
        {error && (
          <p role="alert" className="form-error">
            No se pudo actualizar: {error}
          </p>
        )}
        <CollapsePresence open={!!selected}>
          {detailState.item && (
            <ActionDetail
              item={detailState.item}
              direction={detailState.direction}
              onClose={() => setSelected(null)}
            />
          )}
        </CollapsePresence>
        {!data ? (
          error ? null : (
            <SkeletonTable
              label="Cargando actividad"
              rows={8}
              columns={5}
              minHeight={420}
            />
          )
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
                render: (_, item) => (
                  <button
                    type="button"
                    className="row-link"
                    aria-expanded={selected?.seq === item.seq}
                    onClick={() =>
                      setSelected(selected?.seq === item.seq ? null : item)
                    }
                  >
                    {date(item.created_at)}
                  </button>
                ),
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
                render: (_, item) => (
                  <span title={item.detail ?? undefined}>
                    {formatActivityDetail(item.action, item.detail)}
                  </span>
                ),
              },
              {
                key: "actor",
                label: "Operador",
                sortable: false,
                render: (v) =>
                  v ? (
                    <code title={String(v)}>{String(v).slice(0, 8)}</code>
                  ) : (
                    "—"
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
              setSelected(null);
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
              setSelected(null);
            }}
          >
            Siguiente
          </Button>
        </div>
      </Panel>
    </>
  );
}
