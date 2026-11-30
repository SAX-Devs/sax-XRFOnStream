"use client";

import { useMemo, useState, type CSSProperties } from "react";
import type { LiveSpectrum as LiveSpectrumData } from "@/types/live-measurement";

interface LiveSpectrumProps {
  spectrum: LiveSpectrumData;
  /** 0–1 progress of the run; sets the vertical scale (see below). */
  fraction: number;
  /** False once the run ended: the curve is final and fills the frame. */
  active: boolean;
  height?: number;
}

const W = 1000;
const H = 240;
const X_TICKS = 4;

const NICE_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** Round up to the next "clean" axis value, in fine steps so the finished
 *  spectrum fills most of the frame instead of stopping at half height. */
function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / exp;
  return (NICE_STEPS.find((step) => m <= step) ?? 10) * exp;
}

function compact(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 10_000) return `${Math.round(v / 1000)}k`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(Math.round(v));
}

/**
 * Partial spectrum of the measurement in progress.
 *
 * The vertical scale is the height the spectrum is PROJECTED to reach when the
 * run completes (current peak ÷ progress), not the current peak. With the
 * usual auto-scale the curve would look the same from the first second to the
 * last; this way it visibly grows from flat to full as counts accumulate —
 * which is what is physically happening.
 *
 * Hand-drawn SVG instead of the chart library: one path that the browser
 * tweens between snapshots (CSS `d` transition), no re-layout, cheap on GPU.
 */
export function LiveSpectrum({ spectrum, fraction, active, height = 240 }: LiveSpectrumProps) {
  const [hover, setHover] = useState<number | null>(null);
  const { counts, bin, channels } = spectrum;

  const { line, area, yMax } = useMemo(() => {
    const perChannel = counts.map((c) => c / bin);
    let peak = 0;
    for (const v of perChannel) if (v > peak) peak = v;
    const projected = active ? peak / Math.max(fraction, 0.04) : peak * 1.08;
    const top = niceCeil(Math.max(projected, 1));
    const last = Math.max(perChannel.length - 1, 1);
    let d = "";
    perChannel.forEach((v, i) => {
      const x = (i / last) * W;
      const y = H - Math.min(1, v / top) * H;
      d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return { line: d, area: `${d}L${W} ${H}L0 ${H}Z`, yMax: top };
  }, [counts, bin, fraction, active]);

  // `d` as a CSS property lets the browser tween between snapshots; the `d`
  // attribute stays as the fallback where that is not supported.
  const tween = (d: string) =>
    ({ d: `path("${d}")`, transition: "d 1.2s ease-out" }) as CSSProperties;
  const hoverIndex = hover === null ? null : Math.min(counts.length - 1, Math.max(0, hover));

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-2">
        {/* Y axis */}
        <div
          className="flex w-9 shrink-0 flex-col justify-between text-right font-mono text-[9px] leading-none text-slate-500 tabular-nums"
          style={{ height }}
        >
          <span>{compact(yMax)}</span>
          <span>{compact(yMax / 2)}</span>
          <span>0</span>
        </div>

        {/* Plot */}
        <div
          className="relative min-w-0 flex-1 overflow-hidden rounded-lg border border-white/5 bg-gradient-to-b from-cyan-950/20 to-transparent"
          style={{ height }}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - box.left) / box.width;
            setHover(Math.round(ratio * (counts.length - 1)));
          }}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
            aria-label="Espectro parcial de la medición en curso"
          >
            <defs>
              <linearGradient id="live-spectrum-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.7" />
                <stop offset="55%" stopColor="#0891b2" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#0e7490" stopOpacity="0.1" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((f) => (
              <line
                key={f}
                x1="0"
                x2={W}
                y1={H * f}
                y2={H * f}
                stroke="#1e293b"
                strokeDasharray="3 5"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {Array.from({ length: X_TICKS - 1 }, (_, i) => ((i + 1) / X_TICKS) * W).map((x) => (
              <line
                key={x}
                x1={x}
                x2={x}
                y1="0"
                y2={H}
                stroke="#1e293b"
                strokeDasharray="3 5"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path d={area} fill="url(#live-spectrum-fill)" style={tween(area)} />
            {/* Soft halo under the line (a wide translucent stroke, no blur filter) */}
            <path
              d={line}
              fill="none"
              stroke="#22d3ee"
              strokeOpacity="0.18"
              strokeWidth="5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              style={tween(line)}
            />
            <path
              d={line}
              fill="none"
              stroke="#67e8f9"
              strokeWidth="1.4"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              style={tween(line)}
            />
          </svg>

          {hoverIndex !== null && (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 w-px bg-cyan-300/50"
                style={{ left: `${(hoverIndex / Math.max(counts.length - 1, 1)) * 100}%` }}
              />
              <div
                className={`pointer-events-none absolute top-2 rounded-md border border-cyan-400/30 bg-slate-950/90 px-2 py-1 font-mono text-[10px] text-slate-300 tabular-nums ${
                  hoverIndex > counts.length / 2 ? "right-2" : "left-2"
                }`}
              >
                <span className="text-slate-500">canales </span>
                {hoverIndex * bin}–{hoverIndex * bin + bin - 1}
                <span className="mx-1.5 text-slate-600">·</span>
                <span className="font-semibold text-cyan-200">
                  {Math.round(counts[hoverIndex] / bin).toLocaleString()}
                </span>
                <span className="text-slate-500"> cuentas/canal</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* X axis */}
      <div className="ml-11 mt-1.5 flex justify-between font-mono text-[9px] leading-none text-slate-500 tabular-nums">
        {Array.from({ length: X_TICKS + 1 }, (_, i) => (
          <span key={i}>{Math.round((channels * i) / X_TICKS).toLocaleString()}</span>
        ))}
      </div>
      <div className="ml-11 mt-1 flex items-center justify-between text-[10px] text-slate-500">
        <span>Canal MCA</span>
        <span>
          {active
            ? "escala = altura estimada al terminar"
            : "espectro final de la medición"}
        </span>
      </div>
    </div>
  );
}
