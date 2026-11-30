from __future__ import annotations

import json

import pytest

from src.handlers.live_measurement_handler import LiveMeasurementHandler
from src.handlers.telemetry_handler import TelemetryHandler
from src.topic_router import TopicKind, parse_topic
from tests.conftest import DEVICE_ID, SAMPLE_TS, TENANT_ID

SCALARS = {
    "sample_id": "Brine_1",
    "acquisition_type": "live",
    "target_time": 400,
    "run_active": True,
    "livetime": 249.7,
    "runtime": 300.8,
    "input_count_rate": 335266.457,
    "output_count_rate": 216766.2,
}


@pytest.fixture
def parsed():
    return parse_topic(f"sax/{TENANT_ID}/{DEVICE_ID}/telemetry/live_measurement")


def payload(**extra) -> bytes:
    return json.dumps({"device_id": DEVICE_ID, "ts": SAMPLE_TS, "data": SCALARS, **extra}).encode()


def test_it_travels_as_a_telemetry_module(parsed) -> None:
    assert parsed.kind is TopicKind.TELEMETRY
    assert parsed.module == "live_measurement"


def test_telemetry_handler_diverts_it_to_the_snapshot_table(mock_context, parsed) -> None:
    TelemetryHandler(mock_context).handle(parsed, payload(module="live_measurement"))

    assert mock_context.writer.upsert.call_args.args[0] == "device_live_measurement"
    mock_context.writer.insert.assert_not_called()


def test_other_telemetry_modules_still_append_history(mock_context, telemetry_payload) -> None:
    other = parse_topic(f"sax/{TENANT_ID}/{DEVICE_ID}/telemetry/generator")
    TelemetryHandler(mock_context).handle(other, telemetry_payload)

    assert mock_context.writer.insert.call_args.args[0] == "device_telemetry"
    mock_context.writer.upsert.assert_not_called()


def test_scalars_only_message_leaves_the_spectrum_columns_untouched(mock_context, parsed) -> None:
    LiveMeasurementHandler(mock_context).handle(parsed, payload())

    args = mock_context.writer.upsert.call_args
    assert args.args[0] == "device_live_measurement"
    assert args.kwargs["on_conflict"] == "device_id"
    row = args.args[1]
    assert row["device_id"] == DEVICE_ID
    assert row["tenant_id"] == TENANT_ID
    assert row["data"]["livetime"] == 249.7
    assert "spectrum" not in row
    assert "spectrum_ts" not in row


def test_message_with_spectrum_writes_it_with_its_timestamp(mock_context, parsed) -> None:
    LiveMeasurementHandler(mock_context).handle(
        parsed, payload(spectrum=[8] * 1024, spectrum_bin=8, spectrum_channels=8192)
    )

    row = mock_context.writer.upsert.call_args.args[1]
    assert len(row["spectrum"]) == 1024
    assert row["spectrum_bin"] == 8
    assert row["spectrum_channels"] == 8192
    assert row["spectrum_ts"] == row["device_ts"]


def test_it_is_a_snapshot_never_an_insert(mock_context, parsed) -> None:
    LiveMeasurementHandler(mock_context).handle(parsed, payload())
    mock_context.writer.insert.assert_not_called()
