"""Tests for LiveMeasurementPublisher (the measurement in progress)."""

import json
from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import MagicMock, patch

from src import live_measurement_publisher as lmp
from src.live_measurement_publisher import LiveMeasurementPublisher, bin_spectrum
from src.mqtt_client import MqttClient


def scalars(**over):
    row = {
        "updated_at": datetime(2026, 11, 30, 22, 20, 30, tzinfo=timezone.utc),
        "sample_id": "Brine_1",
        "acquisition_type": "live",
        "target_time": Decimal("400"),
        "run_active": True,
        "livetime": Decimal("249.7001"),
        "runtime": Decimal("300.8"),
        "triggers": Decimal("4432380"),
        "events_in_run": Decimal("65207130"),
        "input_count_rate": Decimal("335266.4567"),
        "output_count_rate": Decimal("216766.2"),
    }
    row.update(over)
    return row


def make(db_rows, spectrum=None):
    """Publisher whose DB returns db_rows in order (last one repeats)."""
    db = MagicMock()
    db.table_exists.return_value = True
    queue = list(db_rows)

    def read(table, columns):
        assert table == "live_measurement"
        if columns == ["spectrum"]:
            return {"spectrum": spectrum if spectrum is not None else [1] * 8192}
        return queue.pop(0) if len(queue) > 1 else queue[0]

    db.read_single_row_columns.side_effect = read
    config = MagicMock(device_id="dev-1", tenant_id="ten-1", telemetry_interval_s=2.0)
    mqtt = MagicMock()
    return LiveMeasurementPublisher(config, mqtt, db), mqtt, db


def sent(mqtt, index=-1):
    call = mqtt.publish.call_args_list[index]
    return call, json.loads(call.args[1])


def test_bin_spectrum_sums_groups_and_keeps_total():
    spectrum = list(range(8192))
    binned = bin_spectrum(spectrum, 8)
    assert len(binned) == 1024
    assert binned[0] == sum(range(8))
    assert sum(binned) == sum(spectrum)


def test_first_tick_of_a_run_publishes_scalars_and_binned_spectrum():
    pub, mqtt, _ = make([scalars()])
    pub._tick()

    call, payload = sent(mqtt)
    assert call.args[0] == "sax/ten-1/dev-1/telemetry/live_measurement"
    assert payload["module"] == "live_measurement"
    assert payload["data"]["run_active"] is True
    assert payload["data"]["target_time"] == 400
    assert payload["data"]["livetime"] == 249.7
    assert payload["data"]["input_count_rate"] == 335266.457
    assert payload["spectrum"] == [8] * 1024
    assert payload["spectrum_bin"] == 8
    assert payload["spectrum_channels"] == 8192


def test_live_snapshots_are_qos0_and_never_buffered_offline():
    pub, mqtt, _ = make([scalars()])
    pub._tick()
    call, _ = sent(mqtt)
    assert call.kwargs["qos"] == 0
    assert call.kwargs["buffer_offline"] is False


def test_following_ticks_send_scalars_only_until_the_spectrum_interval():
    rows = [scalars(runtime=Decimal(str(300 + i))) for i in range(4)]
    pub, mqtt, _ = make(rows)
    with patch.object(lmp.time, "monotonic", side_effect=[100.0, 102.0, 104.0, 116.0]):
        for _ in range(4):
            pub._tick()

    payloads = [json.loads(c.args[1]) for c in mqtt.publish.call_args_list]
    assert ["spectrum" in p for p in payloads] == [True, False, False, True]


def test_idle_equipment_does_not_publish_when_only_updated_at_moves():
    idle = scalars(run_active=False)
    later = scalars(run_active=False, updated_at=datetime(2026, 11, 30, 22, 21, tzinfo=timezone.utc))
    pub, mqtt, _ = make([idle, later, later])
    with patch.object(lmp.time, "monotonic", side_effect=[1000.0, 1002.0, 1004.0]):
        for _ in range(3):
            pub._tick()
    assert mqtt.publish.call_count == 1


def test_end_of_run_sends_the_final_spectrum_once():
    pub, mqtt, _ = make([scalars(), scalars(run_active=False), scalars(run_active=False)])
    with patch.object(lmp.time, "monotonic", side_effect=[100.0, 102.0, 104.0]):
        for _ in range(3):
            pub._tick()
    payloads = [json.loads(c.args[1]) for c in mqtt.publish.call_args_list]
    assert len(payloads) == 2
    assert payloads[1]["data"]["run_active"] is False
    assert "spectrum" in payloads[1]


def test_new_sample_sends_its_spectrum_right_away():
    pub, mqtt, _ = make([scalars(), scalars(sample_id="Brine_2", runtime=Decimal("1"))])
    with patch.object(lmp.time, "monotonic", side_effect=[100.0, 102.0]):
        pub._tick()
        pub._tick()
    _, payload = sent(mqtt)
    assert payload["data"]["sample_id"] == "Brine_2"
    assert "spectrum" in payload


def test_equipment_without_the_table_is_checked_rarely_and_stays_quiet():
    pub, mqtt, db = make([scalars()])
    db.table_exists.return_value = False
    with patch.object(lmp.time, "monotonic", side_effect=[0.0, 2.0, 4.0, 400.0]):
        for _ in range(4):
            pub._tick()
    assert db.table_exists.call_count == 2
    db.read_single_row_columns.assert_not_called()
    mqtt.publish.assert_not_called()


def test_mqtt_client_drops_unbuffered_messages_while_offline():
    client = MqttClient.__new__(MqttClient)
    client._connected = False
    client._offline_buffer = MagicMock()
    client._client = MagicMock()

    client.publish("t", b"x", qos=0, buffer_offline=False)
    client._offline_buffer.enqueue.assert_not_called()

    client.publish("t", b"x")
    client._offline_buffer.enqueue.assert_called_once()
