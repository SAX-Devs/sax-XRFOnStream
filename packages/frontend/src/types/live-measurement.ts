/**
 * Measurement IN PROGRESS — the cloud mirror of the equipment's single-row
 * `live_measurement` table (see supabase migration 00020).
 *
 * Scalars arrive every ~2 s; the partial spectrum every ~15 s, summed in bins
 * of `spectrumBin` channels.
 */

/** Scalar columns exactly as the equipment names them. */
export interface LiveMeasurementData {
  sample_id?: string | null;
  /** "live" = the target is detector live time; otherwise real (clock) time. */
  acquisition_type?: string | null;
  target_time?: number | null;
  run_active?: boolean | null;
  livetime?: number | null;
  runtime?: number | null;
  triggers?: number | null;
  events_in_run?: number | null;
  input_count_rate?: number | null;
  output_count_rate?: number | null;
  updated_at?: string | null;
}

export interface LiveSpectrum {
  /** Counts per bin (each bin = `bin` MCA channels summed). */
  counts: number[];
  bin: number;
  channels: number;
  /** When the equipment produced this spectrum snapshot. */
  at: Date;
}

export interface LiveMeasurement {
  data: LiveMeasurementData;
  /** When the cloud last received a snapshot. */
  receivedAt: Date;
  spectrum: LiveSpectrum | null;
}

export interface LiveProgress {
  /** True while the detector is acquiring. */
  active: boolean;
  /** 0–1 of the target already acquired. */
  fraction: number;
  /** Seconds acquired, in the same clock the target is expressed in. */
  elapsed: number;
  target: number;
  /** Estimated real seconds left (null when it cannot be estimated). */
  remainingS: number | null;
  /** Which clock the target counts: detector live time or real time. */
  clock: "live" | "real";
}

function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

/**
 * Progress of the run. The equipment's target is live time when
 * acquisition_type = "live" (400 s of live time take ~480 s of clock at the
 * usual dead time), so progress uses the matching clock and the remaining
 * REAL time is scaled by the observed runtime/livetime ratio.
 */
export function liveProgress(data: LiveMeasurementData): LiveProgress {
  const clock = data.acquisition_type === "live" ? "live" : "real";
  const target = n(data.target_time);
  const livetime = n(data.livetime);
  const runtime = n(data.runtime);
  const elapsed = clock === "live" ? livetime : runtime;
  const fraction = target > 0 ? Math.min(1, Math.max(0, elapsed / target)) : 0;

  let remainingS: number | null = null;
  if (target > 0 && elapsed > 0) {
    const left = Math.max(0, target - elapsed);
    const realPerUnit = clock === "live" && livetime > 0 ? runtime / livetime : 1;
    remainingS = left * (Number.isFinite(realPerUnit) && realPerUnit >= 1 ? realPerUnit : 1);
  }

  return {
    active: data.run_active === true,
    fraction,
    elapsed,
    target,
    remainingS,
    clock,
  };
}

/** "2:58" / "0:07" — minutes:seconds for a countdown. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A snapshot older than this is not "live" any more (link or gateway down). */
export const LIVE_STALE_MS = 30_000;
