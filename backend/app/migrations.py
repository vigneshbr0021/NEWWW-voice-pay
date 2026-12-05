"""Versioned database schema migration manager (SQLite and PostgreSQL compatible).

Rather than deleting the database when schemas evolve, this module tracks applied
versions in `schema_migrations` and executes idempotent forward migrations. It is also
aligned with Alembic for full production migration workflows.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Callable, List, Tuple

from sqlalchemy import Column, DateTime, Integer, String, inspect, text
from sqlalchemy.engine import Engine

from app.database import Base

logger = logging.getLogger("voicepay.migrations")


class SchemaMigration(Base):
    """Tracks applied schema migration versions without destructive resets."""

    __tablename__ = "schema_migrations"

    version = Column(Integer, primary_key=True, nullable=False)
    name = Column(String(120), nullable=False)
    applied_at = Column(DateTime(timezone=True), nullable=False)


MigrationStep = Tuple[int, str, Callable[[Engine], None]]


def _migration_001_initial_tables(target_engine: Engine) -> None:
    """Create all 13 Stage 9 VoicePay tables cleanly if not already present."""
    # Import all models so SQLAlchemy registers every table on Base.metadata
    from app.models import (  # noqa: F401
        device,
        profile,
        settings,
        transaction,
        user,
        wallet,
    )

    Base.metadata.create_all(bind=target_engine)


def _migration_002_stage10_offline_tables(target_engine: Engine) -> None:
    """Create all 8 Stage 10 transferable offline digital money tables idempotently."""
    from app.models import offline  # noqa: F401

    Base.metadata.create_all(bind=target_engine)


def _migration_003_stage11_crypto_and_double_spend(target_engine: Engine) -> None:
    """Non-destructively create Stage 11 crypto/security tables and extend digital_value_outputs."""
    from app.models import crypto_security, offline  # noqa: F401

    # 1. Create new Stage 11 tables (cryptographic_keys, spent_outputs, transaction_hash_records,
    #    replay_protection_records, device_security_records) cleanly without dropping any data.
    Base.metadata.create_all(bind=target_engine)

    # 2. Safely add new columns to existing digital_value_outputs table if migrating from Stage 10.
    inspector = inspect(target_engine)
    if "digital_value_outputs" in inspector.get_table_names():
        existing_cols = {col["name"] for col in inspector.get_columns("digital_value_outputs")}
        alter_statements = []
        if "owner_public_key" not in existing_cols:
            alter_statements.append("ALTER TABLE digital_value_outputs ADD COLUMN owner_public_key TEXT")
        if "sequence_number" not in existing_cols:
            alter_statements.append(
                "ALTER TABLE digital_value_outputs ADD COLUMN sequence_number INTEGER NOT NULL DEFAULT 1"
            )
        if "ownership_signature" not in existing_cols:
            alter_statements.append("ALTER TABLE digital_value_outputs ADD COLUMN ownership_signature TEXT")

        if alter_statements:
            with target_engine.begin() as conn:
                for stmt in alter_statements:
                    conn.execute(text(stmt))


def _migration_004_stage12_blockchain_anchoring(target_engine: Engine) -> None:
    """Non-destructively create Stage 12 blockchain_anchor_records table."""
    from app.models import blockchain  # noqa: F401

    Base.metadata.create_all(bind=target_engine)


def _migration_005_stage13_voicepay_shield(target_engine: Engine) -> None:
    """Non-destructively create all Stage 13 VoicePay Shield tables."""
    from app.models import shield  # noqa: F401

    Base.metadata.create_all(bind=target_engine)


def _migration_006_security_enhancement(target_engine: Engine) -> None:
    """Non-destructively create Step 13 continuation security enhancement tables."""
    from app.models import security  # noqa: F401

    Base.metadata.create_all(bind=target_engine)


MIGRATIONS: List[MigrationStep] = [
    (1, "001_stage9_initial_voicepay_schema", _migration_001_initial_tables),
    (2, "002_stage10_offline_digital_money_schema", _migration_002_stage10_offline_tables),
    (3, "003_stage11_advanced_crypto_and_double_spend", _migration_003_stage11_crypto_and_double_spend),
    (4, "004_stage12_blockchain_anchoring", _migration_004_stage12_blockchain_anchoring),
    (5, "005_stage13_voicepay_shield", _migration_005_stage13_voicepay_shield),
    (6, "006_security_enhancement_biometrics_liveness", _migration_006_security_enhancement),
]


def run_migrations(target_engine: Engine) -> List[int]:
    """Run all unapplied migrations in ascending version order. Returns newly applied versions."""
    SchemaMigration.__table__.create(bind=target_engine, checkfirst=True)
    applied_now: List[int] = []

    with target_engine.begin() as conn:
        rows = conn.execute(text("SELECT version FROM schema_migrations")).fetchall()
        existing_versions = {int(row[0]) for row in rows}

    for version, name, step_fn in sorted(MIGRATIONS, key=lambda item: item[0]):
        if version in existing_versions:
            continue
        logger.info("Applying database migration v%s: %s", version, name)
        step_fn(target_engine)
        with target_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO schema_migrations (version, name, applied_at) "
                    "VALUES (:version, :name, :applied_at)"
                ),
                {
                    "version": version,
                    "name": name,
                    "applied_at": datetime.now(timezone.utc),
                },
            )
        applied_now.append(version)

    inspector = inspect(target_engine)
    logger.info("Database ready with %d tables.", len(inspector.get_table_names()))
    return applied_now
