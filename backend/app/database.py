"""SQLAlchemy 2 database engine, session factory, and SQLite/PostgreSQL compatibility layer."""

from __future__ import annotations

from typing import Generator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    """Declarative base shared by all 13 VoicePay ORM models."""


def _is_sqlite_url(url: str) -> bool:
    return url.startswith("sqlite:")


def create_db_engine(database_url: str | None = None) -> Engine:
    """Create a SQLAlchemy engine configured cleanly for either SQLite or PostgreSQL."""
    url = database_url or get_settings().database_url
    connect_args = {"check_same_thread": False} if _is_sqlite_url(url) else {}

    engine = create_engine(
        url,
        connect_args=connect_args,
        pool_pre_ping=True,
        future=True,
    )

    if _is_sqlite_url(url):
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA busy_timeout=5000")
            cursor.close()

    return engine


engine = create_db_engine()
SessionLocal = sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
    class_=Session,
)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency providing a scoped SQLAlchemy session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_connectivity(db: Session) -> bool:
    """Verify live database connectivity safely without leaking connection strings."""
    try:
        db.execute(text("SELECT 1"))
        return True
    except Exception:
        return False
