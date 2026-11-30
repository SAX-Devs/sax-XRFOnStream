interface MeasurementProgressProps {
  x: number;
  y: number;
  width: number;
  /** 0–1 of the acquisition target already reached. */
  fraction: number;
  /** "2:58" — estimated real time left, or null when unknown. */
  remaining: string | null;
}

/**
 * Compact progress read-out of the measurement in progress, mounted above the
 * internal chamber (where the detector is). Only drawn while a run is active,
 * so an idle diagram stays clean.
 *
 * No SMIL / blur here on purpose: the Status screen once pinned the GPU by
 * repainting animated glows (2026-11-18). The bar moves with a plain CSS
 * width transition, which only repaints this small box.
 */
export function MeasurementProgress({
  x,
  y,
  width,
  fraction,
  remaining,
}: MeasurementProgressProps) {
  const height = 34;
  const pad = 8;
  const barW = width - pad * 2;
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100);

  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx="6"
        fill="#06141f"
        stroke="#22d3ee"
        strokeOpacity="0.55"
        strokeWidth="1"
      />
      {/* Live dot */}
      <circle cx={x + pad + 2.5} cy={y + 11.5} r="2.5" fill="#22d3ee" />
      <text
        x={x + pad + 9}
        y={y + 14.5}
        fontSize="8"
        fontWeight="700"
        letterSpacing="0.9"
        fill="#a5f3fc"
        fontFamily="ui-sans-serif, system-ui"
      >
        MEASURING
      </text>
      <text
        x={x + width - pad}
        y={y + 15}
        textAnchor="end"
        fontSize="11"
        fontWeight="700"
        fill="#f8fafc"
        fontFamily="ui-monospace, monospace"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {pct}
        <tspan fontSize="8" fill="#94a3b8" dx="1">
          %
        </tspan>
      </text>

      {/* Bar */}
      <rect x={x + pad} y={y + 20.5} width={barW} height="3" rx="1.5" fill="#1e293b" />
      <rect
        x={x + pad}
        y={y + 20.5}
        height="3"
        rx="1.5"
        fill="#22d3ee"
        width={barW * (pct / 100)}
        style={{ width: `${barW * (pct / 100)}px`, transition: "width 2.5s linear" }}
      />

      {remaining && (
        <text
          x={x + width - pad}
          y={y + 31}
          textAnchor="end"
          fontSize="7"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {remaining} left
        </text>
      )}
    </g>
  );
}
