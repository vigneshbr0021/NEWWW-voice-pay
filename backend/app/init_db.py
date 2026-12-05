"""Standalone database initialization and schema migration script.

Usage from the `backend/` directory:
    python -m app.init_db
"""

from __future__ import annotations

from app.config import get_settings
from app.database import check_database_connectivity, engine, SessionLocal
from app.logging_config import configure_logging
from app.migrations import run_migrations


def main() -> None:
    settings = get_settings()
    logger = configure_logging(settings.log_level)

    applied = run_migrations(engine)
    with SessionLocal() as db:
        connected = check_database_connectivity(db)
        dialect = db.bind.dialect.name if db.bind is not None else "unknown"

    logger.info(
        "VoicePay database ready (dialect=%s, connected=%s, newly_applied_migrations=%s)",
        dialect,
        connected,
        applied,
    )
    print(
        f"VoicePay DB initialized cleanly | dialect={dialect} | "
        f"connected={connected} | applied={applied or ['up-to-date']}"
    )


if __name__ == "__main__":
    main()
