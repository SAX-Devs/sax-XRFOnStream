-- Measurement IN PROGRESS, one row per device (latest snapshot only).
--
-- The equipment exposes a single-row table (live_measurement) that it refreshes
-- about once per second while the detector acquires. The Edge Gateway mirrors
-- it here so the dashboard can show the measurement as it builds up: progress
-- and count rates every ~2 s, and the partial spectrum every ~15 s.
--
-- Deliberately NOT a history table: every message overwrites the row (upsert
-- on device_id), so it never grows. The finished measurement keeps arriving,
-- at full resolution, through device_spectra / device_concentrations.
--
-- `data` holds the scalar columns as the equipment names them (sample_id,
-- acquisition_type, target_time, run_active, livetime, runtime, triggers,
-- events_in_run, input_count_rate, output_count_rate, updated_at); JSONB so a
-- new column on the equipment needs no migration here.
--
-- `spectrum` is the partial spectrum summed in bins of `spectrum_bin` channels
-- (8192 channels / 8 = 1024 points). It changes less often than `data`;
-- `spectrum_ts` tells the dashboard when to fetch it again.
--
-- Not in the Realtime publication, for the same reason as device_telemetry:
-- it updates every ~2 s. The dashboard polls it.

CREATE TABLE public.device_live_measurement (
    device_id         UUID PRIMARY KEY REFERENCES public.devices(id) ON DELETE CASCADE,
    tenant_id         UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    data              JSONB NOT NULL DEFAULT '{}'::jsonb,
    device_ts         TIMESTAMPTZ NOT NULL DEFAULT now(),
    received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    spectrum          INTEGER[],
    spectrum_bin      INTEGER,
    spectrum_channels INTEGER,
    spectrum_ts       TIMESTAMPTZ
);

CREATE INDEX idx_live_measurement_tenant ON public.device_live_measurement(tenant_id);

ALTER TABLE public.device_live_measurement ENABLE ROW LEVEL SECURITY;

-- Same visibility rule as device_equipment_state: the device's tenant, or SAX.
-- Writes come only from the Ingestion Service (service role, bypasses RLS).
CREATE POLICY "live_measurement_select" ON public.device_live_measurement FOR SELECT USING (
    tenant_id = public.get_user_tenant_id()
    OR public.get_user_role() = 'sax_admin'
);
