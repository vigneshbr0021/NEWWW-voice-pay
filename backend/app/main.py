"""VoicePay Python FastAPI Application Entrypoint (Stage 9).

Run locally from the `backend/` directory:
    uvicorn app.main:app --reload
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import check_database_connectivity, engine, get_db
from app.logging_config import configure_logging
from app.migrations import run_migrations
from app.routes import (
    auth,
    blockchain,
    crypto,
    devices,
    history,
    notifications,
    offline,
    payments,
    profile,
    security,
    settings,
    shield,
    wallet,
)
from app.schemas.settings import HealthResponse

app_settings = get_settings()
logger = configure_logging(app_settings.log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Run idempotent versioned database migrations on startup."""
    run_migrations(engine)
    logger.info(
        "VoicePay API started (env=%s, version=%s)",
        app_settings.voicepay_env,
        app_settings.api_version,
    )
    yield
    logger.info("VoicePay API shutting down.")


def create_app() -> FastAPI:
    cfg = get_settings()
    application = FastAPI(
        title=cfg.app_name,
        version=cfg.api_version,
        description=(
            "VoicePay Stage 9 Python FastAPI backend providing persistent SQLAlchemy storage "
            "(SQLite dev / PostgreSQL-compatible config), secure authentication, device limits, "
            "integer-paise DEMO INR wallet operations across Bank-to-Wallet, Wallet-to-Wallet, "
            "and Wallet-to-Bank directions, transaction history, settings, and support tickets.\n\n"
            "**Development Disclosure**: Payment rails, bank accounts, OTP delivery, and email/push "
            "notifications are simulated in Stage 9. No real bank or UPI transfers are performed."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
        lifespan=lifespan,
    )

    # Strict CORS allowlist (never wildcard '*' on authenticated endpoints)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept", "X-Idempotency-Key"],
    )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
        # Log redacted exception internally; never leak secrets or stack traces to callers
        logger.exception("Unhandled server error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "An unexpected server error occurred. Please try again."},
        )

    @application.get(
        "/health",
        response_model=HealthResponse,
        tags=["Health"],
        summary="Check VoicePay API health and live database connectivity",
    )
    def health_check(
        db: Session = Depends(get_db),
        current_settings: Settings = Depends(get_settings),
    ) -> HealthResponse:
        db_ok = check_database_connectivity(db)
        dialect = db.bind.dialect.name if db.bind is not None else "unknown"
        return HealthResponse(
            status="ok" if db_ok else "degraded",
            service=current_settings.app_name,
            version=current_settings.api_version,
            environment=current_settings.voicepay_env,
            database_connected=db_ok,
            database_dialect=dialect,
            simulated_integrations=[
                "SIMULATED_INR_WALLET_CREDITS",
                "DEV_SIMULATED_BANK_ADAPTER",
                "DEV_MOCK_OTP_DELIVERY",
                "IN_APP_NOTIFICATION_PREFS_ONLY",
                "NO_REAL_BANK_UPI_OR_KYC_RAILS",
            ],
        )

    # Register routers (history MUST be registered cleanly alongside payments; /payments/history before /{transaction_id})
    application.include_router(auth.router)
    application.include_router(profile.router)
    application.include_router(devices.router)
    application.include_router(wallet.router)
    application.include_router(payments.router)
    application.include_router(history.router)
    application.include_router(settings.router)
    application.include_router(notifications.router)
    application.include_router(offline.router)
    application.include_router(crypto.router)
    application.include_router(blockchain.router)
    application.include_router(shield.router)
    application.include_router(security.router)

    return application


app = create_app()
