"""Publishes the measurement IN PROGRESS (table ``live_measurement``) to MQTT.

The equipment keeps a single-row table that it refreshes about once per second
while the detector acquires: progress (livetime/runtime vs target), count rates
and the partial 8192-channel spectrum. This publisher mirrors it to the cloud
so the dashboard can show the measurement as it builds up.

Two cadences, because the two parts cost very differently on the equipment's
uplink:
  * scalars (a few hundred bytes) — every tick while they change;
  * spectrum — every ``SPECTRUM_INTERVAL_S``, summed in bins of
    ``SPECTRUM_BIN`` channels (8192 → 1024 points, ~5 KB instead of ~35 KB).
    A chart is ~1000 px wide, so nothing visible is lost; the full-resolution
    spectrum still travels once, at the end, through the spectra uploader.

These snapshots are worthless once stale, so they go out with QoS 0 and are
NOT buffered while offline (the cloud keeps only the latest one anyway).

Topic: ``.../telemetry/live_measurement``. It rides the telemetry namespace on
purpose — the broker's ACL only lets a device publish to an explicit list of
topics, and ``telemetry/{module}`` already admits any module, so no broker
change is needed. The Ingestion Service recognises this module and upserts a
single "now" row instead of appending telemetry history.
"""

import json
import logging
import threading
import time
from datetime import datetime, timezone
from decimal import Decimal

from src.config import GatewayConfig
from src.db_reader import DbReader
from src.mqtt_client import MqttClient

logger = logging.getLogger("edge-gateway.live-measurement")

TABLE = "live_measurement"
MODULE = "live_measurement"

SCALAR_COLUMNS = [
    "updated_at",
    "sample_id",
    "acquisition_type",
    "target_time",
    "run_active",
    "livetime",
    "runtime",
    "triggers",
    "events_in_run",
    "input_count_rate",
    "output_count_rate",
]

SPECTRUM_INTERVAL_S = 15.0
SPECTRUM_BIN = 8
# Same reasoning as the telemetry keepalive: refresh the idle snapshot now and
# then so the cloud row never looks abandoned.
KEEPALIVE_S = 600.0
# Older equipment has no live_measurement table; look again this often.
TABLE_RECHECK_S = 300.0
ERROR_LOG_EVERY_S = 300.0


def bin_spectrum(spectrum: list[int], bin_size: int = SPECTRUM_BIN) -> list[int]:
    """Sum consecutive channels in groups of ``bin_size`` (counts are preserved)."""
    return [
        sum(v or 0 for v in spectrum[i : i + bin_size])
        for i in range(0, len(spectrum), bin_size)
    ]


def _jsonable(value):
    if isinstance(value, Decimal):
        number = float(value)
        return int(number) if number.is_integer() else round(number, 3)
    if isinstance(value, datetime):
        return value.isoformat()
    return value


class LiveMeasurementPublisher:
    def __init__(
        self,
        config: GatewayConfig,
        mqtt_client: MqttClient,
        db_reader: DbReader,
    ) -> None:
        self._config = config
        self._mqtt = mqtt_client
        self._db = db_reader
        self._topic = f"sax/{config.tenant_id}/{config.device_id}/telemetry/{MODULE}"
        self._table_ok = False
        self._table_checked_at: float | None = None
        self._last_state: dict | None = None
        self._last_published = 0.0
        self._last_spectrum = 0.0

    def _has_table(self, now: float) -> bool:
        if self._table_ok:
            return True
        if (
            self._table_checked_at is not None
            and now - self._table_checked_at < TABLE_RECHECK_S
        ):
            return False
        self._table_checked_at = now
        self._table_ok = bool(self._db.table_exists(TABLE))
        if not self._table_ok:
            logger.info(f"No {TABLE} table on this equipment; live measurement disabled")
        return self._table_ok

    def _tick(self) -> None:
        now = time.monotonic()
        if not self._has_table(now):
            return

        row = self._db.read_single_row_columns(TABLE, SCALAR_COLUMNS)
        if row is None:
            return

        # updated_at is refreshed even when nothing else moves; it must not
        # count as a change or an idle equipment would publish every tick.
        state = {k: v for k, v in row.items() if k != "updated_at"}
        previous = self._last_state
        active = bool(row.get("run_active"))

        changed = state != previous
        started = active and (
            previous is None
            or not previous.get("run_active")
            or previous.get("sample_id") != row.get("sample_id")
        )
        finished = (
            not active and previous is not None and bool(previous.get("run_active"))
        )

        # Spectrum: right when a run starts (clears the previous curve), every
        # SPECTRUM_INTERVAL_S while it runs, and once when it ends (final shape).
        spectrum_due = (
            started
            or finished
            or (active and now - self._last_spectrum >= SPECTRUM_INTERVAL_S)
        )
        keepalive_due = now - self._last_published >= KEEPALIVE_S

        if not (changed or spectrum_due or keepalive_due):
            return

        payload = {
            "device_id": self._config.device_id,
            "module": MODULE,
            "ts": datetime.now(timezone.utc).isoformat(),
            "data": {k: _jsonable(v) for k, v in row.items()},
        }

        if spectrum_due:
            spectrum_row = self._db.read_single_row_columns(TABLE, ["spectrum"])
            spectrum = (spectrum_row or {}).get("spectrum")
            if spectrum:
                payload["spectrum"] = bin_spectrum(spectrum)
                payload["spectrum_bin"] = SPECTRUM_BIN
                payload["spectrum_channels"] = len(spectrum)
            self._last_spectrum = now

        self._last_state = state
        self._last_published = now
        self._mqtt.publish(
            self._topic,
            json.dumps(payload, separators=(",", ":")).encode(),
            qos=0,
            buffer_offline=False,
        )

    def start(self, stop_event: threading.Event) -> None:
        interval = self._config.telemetry_interval_s
        logger.info(f"Live measurement publisher started (interval={interval}s)")
        last_error_logged: float | None = None
        while not stop_event.is_set():
            try:
                self._tick()
            except Exception:
                # A persistent failure (e.g. the equipment changed this table)
                # must not flood the journal every tick, as happened with
                # circulation_status on 2026-11-27: log it at most every 5 min.
                if (
                    last_error_logged is None
                    or time.monotonic() - last_error_logged >= ERROR_LOG_EVERY_S
                ):
                    logger.exception("Error in live measurement tick")
                    last_error_logged = time.monotonic()
            stop_event.wait(interval)
        logger.info("Live measurement publisher stopped")
