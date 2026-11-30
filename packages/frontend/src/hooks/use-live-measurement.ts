"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  LIVE_STALE_MS,
  type LiveMeasurement,
  type LiveMeasurementData,
  type LiveSpectrum,
} from "@/types/live-measurement";

interface LiveMeasurementState {
  /** Latest snapshot, or null when the device has never reported one. */
  live: LiveMeasurement | null;
  /** True when the latest snapshot is too old to call it "live". */
  stale: boolean;
  loading: boolean;
}

const POLL_MS = 2_500;
/** Table missing / query failing (e.g. before the migration): ask rarely. */
const POLL_ERROR_MS = 30_000;

/**
 * Measurement in progress for a device.
 *
 * Polled, like telemetry (the row changes every ~2 s, so it is not in the
 * Realtime publication). Each poll reads only the light scalar columns; the
 * spectrum (~5 KB) is fetched separately and only when `spectrum_ts` says a
 * new one arrived (~every 15 s), and only if the caller asks for it.
 */
export function useLiveMeasurement(
  deviceId: string,
  { withSpectrum = false }: { withSpectrum?: boolean } = {}
): LiveMeasurementState {
  const [state, setState] = useState<LiveMeasurementState>({
    live: null,
    stale: false,
    loading: true,
  });
  const spectrumRef = useRef<{ ts: string; spectrum: LiveSpectrum } | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    spectrumRef.current = null;

    async function poll() {
      const { data: row, error } = await supabase
        .from("device_live_measurement")
        .select("data, received_at, spectrum_ts")
        .eq("device_id", deviceId)
        .maybeSingle();

      if (!active) return;

      if (error || !row) {
        setState((prev) => ({
          live: error ? prev.live : null,
          stale: prev.live
            ? Date.now() - prev.live.receivedAt.getTime() > LIVE_STALE_MS
            : false,
          loading: false,
        }));
        timer = setTimeout(poll, error ? POLL_ERROR_MS : POLL_MS);
        return;
      }

      if (
        withSpectrum &&
        row.spectrum_ts &&
        row.spectrum_ts !== spectrumRef.current?.ts
      ) {
        const { data: spec } = await supabase
          .from("device_live_measurement")
          .select("spectrum, spectrum_bin, spectrum_channels, spectrum_ts")
          .eq("device_id", deviceId)
          .maybeSingle();
        if (!active) return;
        if (spec?.spectrum && spec.spectrum_ts) {
          spectrumRef.current = {
            ts: spec.spectrum_ts,
            spectrum: {
              counts: spec.spectrum,
              bin: spec.spectrum_bin ?? 1,
              channels:
                spec.spectrum_channels ??
                spec.spectrum.length * (spec.spectrum_bin ?? 1),
              at: new Date(spec.spectrum_ts),
            },
          };
        }
      }

      const receivedAt = new Date(row.received_at);
      setState({
        live: {
          data: row.data as LiveMeasurementData,
          receivedAt,
          spectrum: spectrumRef.current?.spectrum ?? null,
        },
        stale: Date.now() - receivedAt.getTime() > LIVE_STALE_MS,
        loading: false,
      });
      timer = setTimeout(poll, POLL_MS);
    }

    poll();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [deviceId, withSpectrum]);

  return state;
}
