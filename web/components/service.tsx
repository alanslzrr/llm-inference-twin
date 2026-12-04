"use client";
import { EngineSignals, EngineStatus, LiveSyncStatus } from "./engine";
import { Details, PageHeader, Panel } from "./page";
import { ProfileControl } from "./profile-change";
import { DataTable } from "./ui/data-table";
import { Skeleton, SkeletonDetails, SkeletonTable } from "./ui/skeleton";
import { plural, profileShort } from "../lib/labels";
import { number, useObservation, useRead } from "../lib/observation";

export function Service() {
  const live = useObservation();
  const calibration = useRead<{
    calibrated: boolean;
    profiles: Record<string, unknown>;
  }>("/api/calibration", 0);
  const { data, current } = live;
  const selection = data?.selection;
  return (
    <>
      <PageHeader title="Servicio" actions={<LiveSyncStatus live={live} />} />
      <EngineStatus live={live} />
      <EngineSignals live={live} />
      {!data && !live.error ? (
        <div className="stack" style={{ gap: "var(--space-6)" }}>
          <div className="columns">
            <Panel title="Configuración">
              <SkeletonDetails rows={6} label="Cargando configuración" />
            </Panel>
            <Panel title="Perfiles">
              <SkeletonTable
                rows={2}
                columns={3}
                label="Cargando perfiles disponibles"
              />
            </Panel>
          </div>
          <Panel title="Cambio de perfil">
            <Skeleton
              label="Cargando cambio de perfil"
              lines={3}
              minHeight={116}
            />
          </Panel>
        </div>
      ) : (
        data &&
        selection && (
          <div className="stack" style={{ gap: "var(--space-6)" }}>
            <div className="columns">
              <Panel title="Configuración">
                <Details
                  items={[
                    [
                      "Equipo",
                      [
                        data.host?.name,
                        data.host?.system,
                        data.host?.architecture,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—",
                    ],
                    ["Modelo", selection.repo || "—"],
                    [
                      "Revisión",
                      selection.revision ? (
                        <code key="revision">{selection.revision}</code>
                      ) : (
                        "—"
                      ),
                    ],
                    [
                      "Contexto",
                      Number.isFinite(selection.configuration?.max_model_len)
                        ? `${number(selection.configuration.max_model_len, 0)} ${plural(selection.configuration.max_model_len, "token", "tokens")}`
                        : "—",
                    ],
                    [
                      "Lote máximo",
                      Number.isFinite(
                        selection.configuration?.max_num_batched_tokens,
                      )
                        ? `${number(selection.configuration.max_num_batched_tokens, 0)} ${plural(selection.configuration.max_num_batched_tokens, "token", "tokens")}`
                        : "—",
                    ],
                    [
                      "Entorno",
                      [
                        selection.runtime?.python
                          ? `Python ${selection.runtime.python}`
                          : null,
                        ...Object.entries(
                          selection.runtime?.packages ?? {},
                        ).map(([name, version]) =>
                          [name, version].filter(Boolean).join(" "),
                        ),
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—",
                    ],
                  ]}
                />
              </Panel>
              <Panel title="Perfiles">
                <DataTable
                  label="Perfiles disponibles"
                  rowKey="name"
                  emptyMessage="No hay perfiles configurados."
                  rows={Object.entries(selection.profiles ?? {}).map(
                    ([name, p]) => ({
                      name: profileShort[name] ?? name,
                      sequences: p.max_num_seqs,
                      calibrated:
                        !!calibration.data?.calibrated &&
                        name in (calibration.data.profiles ?? {}),
                    }),
                  )}
                  columns={[
                    { key: "name", label: "Perfil" },
                    { key: "sequences", label: "Secuencias", numeric: true },
                    {
                      key: "calibrated",
                      label: "Calibración",
                      render: (v) => (v ? "Calibrado" : "Sin calibrar"),
                    },
                  ]}
                />
              </Panel>
            </div>
            <Panel title="Cambio de perfil">
              <ProfileControl
                experimentId={current ? data.active_experiment_id : null}
                effective={current ? data.engine.effective_profile : null}
                pendingId={data.pending_change_id}
                profiles={selection.profiles}
                embedded
              />
            </Panel>
          </div>
        )
      )}
    </>
  );
}
