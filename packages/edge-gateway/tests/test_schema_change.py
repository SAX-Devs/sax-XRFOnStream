"""The gateway must survive schema changes made by the equipment's software.

Incident 2026-11-27: a deploy on the equipment changed
circulation_status.tank_fill_sensor from boolean to numeric while the gateway
was running. psycopg had auto-prepared the repeated
"SELECT * FROM circulation_status LIMIT 1" on the long-lived connection, so
every later execution failed with "cached plan must not change result type"
(not an OperationalError, so no reconnect) and circulation telemetry stopped
reaching the cloud for three days, until the gateway was restarted.

The integration test needs a disposable PostgreSQL; it is skipped unless
EDGE_GATEWAY_TEST_DB is set, e.g.
    EDGE_GATEWAY_TEST_DB=postgresql://sax:test@127.0.0.1:55432/egw_test
It only creates and drops its own table (egw_test_circulation_status).
"""

import os
from unittest.mock import patch

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict

from src.config import LocalDbConfig
from src.db_reader import DbReader
from src.offline_buffer import OfflineBuffer

TEST_DB = os.environ.get("EDGE_GATEWAY_TEST_DB")
TABLE = "egw_test_circulation_status"


@patch("src.db_reader.Path")
@patch("src.db_reader.psycopg.connect")
def test_reader_connection_never_prepares_statements(mock_connect, mock_path, mock_local_db_config):
    mock_path.return_value.read_text.return_value = "testpassword"

    DbReader(mock_local_db_config)

    assert "prepare_threshold" in mock_connect.call_args.kwargs
    assert mock_connect.call_args.kwargs["prepare_threshold"] is None


@patch("src.offline_buffer.Path")
@patch("src.offline_buffer.psycopg.connect")
def test_buffer_connection_never_prepares_statements(mock_connect, mock_path, mock_local_db_config):
    mock_path.return_value.read_text.return_value = "testpassword"

    OfflineBuffer(mock_local_db_config)

    assert "prepare_threshold" in mock_connect.call_args.kwargs
    assert mock_connect.call_args.kwargs["prepare_threshold"] is None


@pytest.fixture
def real_db_config(tmp_path) -> LocalDbConfig:
    info = conninfo_to_dict(TEST_DB)
    password_file = tmp_path / "db.password"
    password_file.write_text(info.get("password", ""))
    return LocalDbConfig(
        host=info.get("host", "localhost"),
        port=int(info.get("port", 5432)),
        dbname=info["dbname"],
        user=info["user"],
        password_file=str(password_file),
    )


def _admin(sql: str) -> None:
    """Run DDL from a separate session, as the equipment's software does."""
    with psycopg.connect(TEST_DB, autocommit=True) as conn:
        conn.execute(sql)


@pytest.fixture
def status_table():
    _admin(f"DROP TABLE IF EXISTS {TABLE}")
    _admin(f"CREATE TABLE {TABLE} (index integer PRIMARY KEY, tank_fill_sensor boolean)")
    _admin(f"INSERT INTO {TABLE} VALUES (1, true)")
    yield TABLE
    _admin(f"DROP TABLE IF EXISTS {TABLE}")


@pytest.mark.skipif(not TEST_DB, reason="set EDGE_GATEWAY_TEST_DB to a disposable PostgreSQL")
def test_reader_keeps_reading_after_a_column_type_change(real_db_config, status_table):
    reader = DbReader(real_db_config)
    try:
        # psycopg prepares a query once it has run 5 times (default threshold);
        # the telemetry publisher repeats it every 2 s.
        for _ in range(10):
            assert reader.read_single_row(status_table)["tank_fill_sensor"] is True

        _admin(
            f"ALTER TABLE {status_table} ALTER COLUMN tank_fill_sensor "
            "TYPE numeric USING tank_fill_sensor::integer"
        )
        _admin(f"UPDATE {status_table} SET tank_fill_sensor = 2209")

        for _ in range(3):
            assert reader.read_single_row(status_table)["tank_fill_sensor"] == 2209
    finally:
        reader.close()
