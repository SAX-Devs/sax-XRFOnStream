"""Upserts the measurement in progress into ``device_live_measurement``.

One row per device, overwritten by every message: the table is a "now" view,
not a history (see migration 00020). Scalars arrive every ~2 s; the binned
partial spectrum only in some messages, so the spectrum columns are written
only when the payload brings one and otherwise keep their previous value.

Reached through TelemetryHandler: the gateway publishes it as the telemetry
module ``live_measurement`` (``sax/{tenant}/{device}/telemetry/live_measurement``).
"""

from __future__ import annotations

from datetime import datetime, timezone

from src.handlers.base import Handler
from src.models import LiveMeasurementPayload
from src.topic_router import ParsedTopic

LIVE_MEASUREMENT_MODULE = "live_measurement"


class LiveMeasurementHandler(Handler):
    def handle(self, parsed: ParsedTopic, payload: bytes) -> None:
        data = LiveMeasurementPayload.model_validate_json(payload)
        device_ts = data.ts.isoformat()

        row = {
            "device_id": parsed.device_id,
            "tenant_id": parsed.tenant_id,
            "data": data.data,
            "device_ts": device_ts,
            "received_at": datetime.now(timezone.utc).isoformat(),
        }
        if data.spectrum is not None:
            row["spectrum"] = data.spectrum
            row["spectrum_bin"] = data.spectrum_bin
            row["spectrum_channels"] = data.spectrum_channels
            row["spectrum_ts"] = device_ts

        self.ctx.writer.upsert("device_live_measurement", row, on_conflict="device_id")
        # No update_last_seen here: telemetry already refreshes it every ~2 s.
