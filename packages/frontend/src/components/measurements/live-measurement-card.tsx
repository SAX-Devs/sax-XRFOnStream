"use client";

import { LiveSpectrum } from "./live-spectrum";
import {
  formatCountdown,
  liveProgress,
  type LiveMeasurement,
} from "@/types/live-measurement";

interface LiveMeasurementCardProps {
  live: LiveMeasurement | null;
  /** The latest snapshot is too old to call it live (link or gateway down). */
  stale: boolean;
}

const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;

function kcps(v: number | null | undefined): string {
  const x = Number(v);
  return Number.isFinite(x) ? (x / 1000).toFixed(1) : "—";
}

function millions(v: number | null | undefined): string {
  const x = Number(v);
  if (!Number.isFinite(x)) return "—";
  return x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)} M` : Math.round(x).toLocaleString();
}

function clock(d: Date): string {
  return d.toLocaleTimeString("es-CL", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/**
 * "Medición en curso" — the measurement as it builds up: how far along it is,
 * how fast the detector is counting and the spectrum growing.
 *
 * Three faces:
 *   - running:  the full card (ring, countdown, rates, live spectrum);
 *   - idle:     one quiet line, so the screen does not jump around;
 *   - no data:  nothing (equipment without live measurement support).
 */
export function LiveMeasurementCard({ live, stale }: LiveMeasurementCardProps) {
  if (!live) return null;

  const { data, spectrum, receivedAt } = live;
  const p = liveProgress(data);

  if (!p.active) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-black/60 px-4 py-2.5 backdrop-blur-md">
        <span className="h-2 w-2 rounded-full bg-slate-600" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Sin medición en curso
        </span>
        {data.sample_id && (
          <span className="text-[11px] text-slate-500">
            Última: <span className="font-mono text-slate-300">{data.sample_id}</span>
          </span>
        )}
        <span className="ml-auto font-mono text-[10px] text-slate-500">
          actualizado {clock(receivedAt)}
        </span>
      </div>
    );
  }

  const pct = p.fraction * 100;
  const accent = stale ? "amber" : "cyan";

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border bg-black/60 backdrop-blur-md ${
        stale ? "border-amber-400/30" : "border-cyan-400/25"
      }`}
    >
      {/* Hairline progress along the top edge */}
      <div className="absolute inset-x-0 top-0 h-[2px] bg-white/5">
        <div
          className={`h-full ${
            stale
              ? "bg-amber-400/70"
              : "bg-gradient-to-r from-cyan-500 via-cyan-300 to-sky-200"
          }`}
          style={{ width: `${pct}%`, transition: "width 2.5s linear" }}
        />
      </div>

      {/* Header */}
      <div className="flex items-center gap-3 border-b border-white/5 px-5 pb-3 pt-4">
        <span className="relative flex h-2.5 w-2.5">
          {!stale && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-60" />
          )}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
              stale ? "bg-amber-400" : "bg-cyan-300"
            }`}
          />
        </span>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-100">
          Medición en curso
        </h2>
        {data.sample_id && (
          <span className="font-mono text-xs font-semibold text-cyan-200/90">
            {data.sample_id}
          </span>
        )}
        <span
          className={`ml-auto rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
            accent === "amber"
              ? "bg-amber-400/15 text-amber-200"
              : "bg-cyan-400/15 text-cyan-200"
          }`}
        >
          {stale ? "Sin señal" : "En vivo"}
        </span>
        <span className="font-mono text-[10px] text-slate-500">
          {stale ? "último dato" : "actualizado"} {clock(receivedAt)}
        </span>
      </div>

      <div className="grid grid-cols-[250px_minmax(0,1fr)] gap-5 px-5 py-4">
        {/* Left: progress ring + figures */}
        <div className="flex flex-col">
          <div className="flex items-center gap-4">
            <div className="relative h-[124px] w-[124px] shrink-0">
              <svg viewBox="0 0 124 124" className="h-full w-full -rotate-90">
                <defs>
                  <linearGradient id="live-ring" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" />
                    <stop offset="100%" stopColor="#bae6fd" />
                  </linearGradient>
                </defs>
                <circle cx="62" cy="62" r={RING_R} fill="none" stroke="#1e293b" strokeWidth="8" />
                <circle
                  cx="62"
                  cy="62"
                  r={RING_R}
                  fill="none"
                  stroke={stale ? "#fbbf24" : "url(#live-ring)"}
                  strokeOpacity={stale ? 0.6 : 1}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={RING_C}
                  strokeDashoffset={RING_C * (1 - p.fraction)}
                  style={{ transition: "stroke-dashoffset 2.5s linear" }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="font-mono text-[28px] font-bold leading-none text-slate-50 tabular-nums">
                  {pct.toFixed(0)}
                  <span className="ml-0.5 text-sm font-semibold text-slate-400">%</span>
                </div>
                <div className="mt-1 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                  completado
                </div>
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                Tiempo restante
              </div>
              <div className="font-mono text-2xl font-bold leading-tight text-cyan-200 tabular-nums">
                {p.remainingS === null ? "—" : formatCountdown(p.remainingS)}
              </div>
              <div className="mt-2 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                {p.clock === "live" ? "Tiempo vivo" : "Tiempo"}
              </div>
              <div className="font-mono text-[13px] font-semibold text-slate-200 tabular-nums">
                {p.elapsed.toFixed(0)}
                <span className="text-slate-500"> / {p.target.toFixed(0)} s</span>
              </div>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/5 pt-3">
            <Figure label="Entrada" value={kcps(data.input_count_rate)} unit="kcps" />
            <Figure label="Salida" value={kcps(data.output_count_rate)} unit="kcps" />
            <Figure label="Eventos" value={millions(data.events_in_run)} />
            <Figure
              label="Tiempo real"
              value={formatCountdown(Number(data.runtime ?? 0))}
              unit="min"
            />
          </dl>
        </div>

        {/* Right: the spectrum growing */}
        <div className="min-w-0">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              Espectro en formación
            </h3>
            {spectrum && (
              <span className="font-mono text-[10px] text-slate-500">
                {spectrum.counts.length.toLocaleString()} puntos · foto de las {clock(spectrum.at)}
              </span>
            )}
          </div>
          {spectrum ? (
            <LiveSpectrum spectrum={spectrum} fraction={p.fraction} active height={212} />
          ) : (
            <div className="flex h-[212px] items-center justify-center rounded-lg border border-white/5 text-[11px] text-slate-500">
              Esperando el primer espectro…
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Figure({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div>
      <dt className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="font-mono text-[13px] font-semibold text-slate-200 tabular-nums">
        {value}
        {unit && <span className="ml-1 text-[10px] font-normal text-slate-500">{unit}</span>}
      </dd>
    </div>
  );
}
