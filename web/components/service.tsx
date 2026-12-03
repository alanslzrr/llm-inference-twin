"use client";
import { EngineSignals, EngineStatus, LiveSyncStatus } from "./engine";
import { Details, PageHeader, Panel } from "./page";
import { ProfileControl } from "./profile-change";
import { DataTable } from "./ui/data-table";
import { CollapsePresence } from "./ui/presence";
import { profileShort } from "../lib/labels";
import { useObservation, useRead } from "../lib/observation";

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
      <CollapsePresence open={!!(data && selection)}>
        {data && selection && (
          <div className="stack" style={{ gap: "var(--space-6)" }}>
            <div className="columns">
              <Panel title="Configuración">
                <Details
                  items={[
                    [
                      "Equipo",
                      `${data.host.name} · ${data.host.system} · ${data.host.architecture}`,
                    ],
                    ["Modelo", selection.repo],
                    [
                      "Revisión",
                      <code key="revision">{selection.revision}</code>,
                    ],
                    [
                      "Contexto",
                      `${selection.configuration.max_model_len} tokens`,
                    ],
                    [
                      "Lote máximo",
                      `${selection.configuration.max_num_batched_tokens} tokens`,
                    ],
                    [
                      "Entorno",
                      [
                        `Python ${selection.runtime.python}`,
                        ...Object.entries(selection.runtime.packages).map(
                          ([name, version]) => `${name} ${version}`,
                        ),
                      ].join(" · "),
                    ],
                  ]}
                />
              </Panel>
              <Panel title="Perfiles">
                <DataTable
                  label="Perfiles disponibles"
                  rowKey="name"
                  rows={Object.entries(selection.profiles).map(([name, p]) => ({
                    name: profileShort[name] ?? name,
                    sequences: p.max_num_seqs,
                    calibrated:
                      !!calibration.data?.calibrated &&
                      name in calibration.data.profiles,
                  }))}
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
        )}
      </CollapsePresence>
    </>
  );
}
