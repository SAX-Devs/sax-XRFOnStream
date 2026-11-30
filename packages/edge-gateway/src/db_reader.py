"""Database reader for local PostgreSQL tables."""

import logging
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from src.config import LocalDbConfig

logger = logging.getLogger("edge-gateway.db-reader")


class DbReader:
    def __init__(self, db_config: LocalDbConfig) -> None:
        self._db_config = db_config
        self._conn = self._create_connection()

    def _read_password(self) -> str:
        return Path(self._db_config.password_file).read_text().strip()

    def _create_connection(self) -> psycopg.Connection:
        password = self._read_password()
        conn = psycopg.connect(
            host=self._db_config.host,
            port=self._db_config.port,
            dbname=self._db_config.dbname,
            user=self._db_config.user,
            password=password,
            autocommit=True,
            row_factory=dict_row,
            # Never prepare statements server-side. The equipment's software
            # changes its tables while we run; a prepared "SELECT *" then fails
            # forever with "cached plan must not change result type", which is
            # not a connection error, so we never reconnect (incident 2026-11-27:
            # no circulation telemetry for 3 days). These queries are tiny, so
            # planning them each time costs nothing noticeable.
            prepare_threshold=None,
        )
        logger.info("DbReader connected to local PostgreSQL")
        return conn

    def _reconnect(self) -> None:
        try:
            self._conn.close()
        except Exception:
            pass
        self._conn = self._create_connection()
        logger.info("DbReader reconnected to local PostgreSQL")

    def _execute_with_retry(self, operation):
        """Execute a DB operation, reconnecting once on failure."""
        try:
            return operation(self._conn)
        except psycopg.OperationalError:
            logger.warning("DB connection lost, reconnecting...")
            self._reconnect()
            return operation(self._conn)

    def read_single_row(self, table_name: str) -> dict | None:
        """Read a single row from a status table (expected to have 1 row)."""
        def op(conn):
            with conn.cursor() as cur:
                cur.execute(f"SELECT * FROM {table_name} LIMIT 1")  # noqa: S608
                row = cur.fetchone()
                return dict(row) if row else None

        return self._execute_with_retry(op)

    def read_single_row_columns(self, table_name: str, columns: list[str]) -> dict | None:
        """Read only the given columns of a single-row table.

        For tables with a heavy column (live_measurement.spectrum is 8192
        integers) that most ticks do not need.
        """
        def op(conn):
            with conn.cursor() as cur:
                cur.execute(f"SELECT {', '.join(columns)} FROM {table_name} LIMIT 1")  # noqa: S608
                row = cur.fetchone()
                return dict(row) if row else None

        return self._execute_with_retry(op)

    def read_table(self, table_name: str) -> list[dict]:
        """Read all rows from a table."""
        def op(conn):
            with conn.cursor() as cur:
                cur.execute(f"SELECT * FROM {table_name}")  # noqa: S608
                return [dict(row) for row in cur.fetchall()]

        return self._execute_with_retry(op)

    def table_exists(self, table_name: str) -> bool:
        """Check if a table exists in the local database."""
        def op(conn):
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = %s)",
                    (table_name,),
                )
                return cur.fetchone()["exists"]

        return self._execute_with_retry(op)

    def read_rows_after(
        self, table_name: str, id_column: str, after_id: int, limit: int | None = None
    ) -> list[dict]:
        """Read rows with id greater than after_id, ordered ascending.

        Always pass a limit for tables that can be large (e.g. spectras): an
        unbounded fetchall of a months-old table exhausted the equipment's RAM
        and froze the whole device (incident 2026-07-02).
        """
        def op(conn):
            with conn.cursor() as cur:
                sql = f"SELECT * FROM {table_name} WHERE {id_column} > %s ORDER BY {id_column} ASC"  # noqa: S608
                params: list = [after_id]
                if limit is not None:
                    sql += " LIMIT %s"
                    params.append(limit)
                cur.execute(sql, params)
                return [dict(row) for row in cur.fetchall()]

        return self._execute_with_retry(op)

    def read_max_id(self, table_name: str, id_column: str) -> int:
        """Return the current maximum id of a table (0 if empty)."""
        def op(conn):
            with conn.cursor() as cur:
                cur.execute(
                    f"SELECT COALESCE(MAX({id_column}), 0) AS max_id FROM {table_name}"  # noqa: S608
                )
                return cur.fetchone()["max_id"]

        return self._execute_with_retry(op)

    def close(self) -> None:
        """Close the database connection."""
        try:
            self._conn.close()
            logger.info("DbReader connection closed")
        except Exception:
            pass
