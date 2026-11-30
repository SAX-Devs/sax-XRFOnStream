"""Persists per-module telemetry into ``device_telemetry``."""

from __future__ import annotations

import json
import logging

from src.handlers.base import Handler, HandlerContext
from src.handlers.live_measurement_handler import LIVE_MEASUREMENT_MODULE, LiveMeasurementHandler
from src.models import TelemetryPayload
from src.topic_router import ParsedTopic

logger = logging.getLogger("ingestion-service.telemetry")


class TelemetryHandler(Handler):
    def __init__(self, ctx: HandlerContext) -> None:
        super().__init__(ctx)
        self._live_measurement = LiveMeasurementHandler(ctx)

    def handle(self, parsed: ParsedTopic, payload: bytes) -> None:
        # The measurement in progress rides the telemetry topic namespace (no
        # broker ACL change needed) but is a "now" snapshot, not history: it
        # goes to its own single-row table instead of device_telemetry.
        if parsed.module == LIVE_MEASUREMENT_MODULE:
            self._live_measurement.handle(parsed, payload)
            return

        data = TelemetryPayload.model_validate_json(payload)

        if parsed.module and data.module != parsed.module:
            logger.warning(
                "Module mismatch: topic=%s payload=%s — using topic value",
                parsed.module, data.module,
            )

        row = {
            "device_id": parsed.device_id,
            "tenant_id": parsed.tenant_id,
            "module": parsed.module or data.module,
            "data": data.data,
            "device_ts": data.ts.isoformat(),
        }
        self.ctx.writer.insert("device_telemetry", row)
        self.ctx.writer.update_last_seen(parsed.device_id)


# A defensive json.loads helper isn't needed: Pydantic v2 raises ValidationError
# on bad JSON via model_validate_json — caught by the dispatcher.
_ = json  # keep linter happy without exposing helper at module level
