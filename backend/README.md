# VoicePay Stage 9 — Python FastAPI Backend & Database Service

VoicePay's Stage 9 backend is a standalone **Python 3 + FastAPI + Pydantic v2 + SQLAlchemy 2** REST service designed to run alongside the React/Vite frontend.

> **Honest Development Disclosure:**
> - Wallet credits (`DEMO INR`), linked bank accounts, Bank-to-Wallet deposits, Wallet-to-Wallet transfers, and Wallet-to-Bank withdrawals use an internal **development simulation adapter** (`SimulatedDevBankingAdapter`).
> - OTP delivery uses a **development-only mock OTP** (`123456`) when `VOICEPAY_ENV=development` and `ENABLE_DEV_MOCK_OTP=true`. Mock OTP is automatically disabled in non-development environments.
> - No real bank APIs, UPI/NPCI rails, RBI approval, UIDAI KYC verification, or real money movement exist in Stage 9.

---

## Architecture Highlights

- **13 Persistent SQLAlchemy Tables** (`users`, `user_profiles`, `user_devices`, `authentication_sessions`, `otp_verifications`, `wallets`, `wallet_balances`, `linked_bank_accounts`, `transaction_records`, `transaction_status_history`, `user_settings`, `notification_preferences`, `support_tickets`) plus `schema_migrations`.
- **Integer Paise Accounting:** All INR amounts are stored strictly as integers (`₹1.00 = 100 paise`) with non-negative `CHECK` constraints at the database level.
- **Atomic Payments & Idempotency:** Bank-to-Wallet, Wallet-to-Wallet, and Wallet-to-Bank operations commit atomically with rollback on failure and unique `(initiator_user_id, idempotency_key)` deduplication.
- **Security Controls:** Passlib (`pbkdf2_sha256`, 260,000 rounds) password hashing, PyJWT Bearer tokens backed by revocable DB sessions, max 2 active devices per account, sliding-window rate limiting, strict CORS allowlist, and automatic sensitive-data log redaction.
- **SQLite Dev + PostgreSQL-Ready:** Uses local SQLite (`./voicepay_dev.db`) out of the box and supports PostgreSQL simply by setting `DATABASE_URL`.

---

## Prerequisites (Windows)

- **Python 3.11+** installed with `pip` (`python --version` in PowerShell or Command Prompt).
- **Node.js 18+** (for running the VoicePay React frontend on `http://localhost:3000`).

---

## Quick Start on Windows (PowerShell)

1. **Navigate to the backend folder:**
   ```powershell
   cd backend
   ```

2. **Create and activate a Python virtual environment:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```
   *(If PowerShell blocks script execution, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use Command Prompt: `.\.venv\Scripts\activate.bat`.)*

3. **Install dependencies:**
   ```powershell
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

4. **Create your local environment file:**
   ```powershell
   Copy-Item .env.example .env
   ```
   *(On Command Prompt: `copy .env.example .env`)*

   Review `.env` and optionally set a strong `VOICEPAY_SECRET_KEY`. Keep `VOICEPAY_ENV=development` and `ENABLE_DEV_MOCK_OTP=true` for local testing.

5. **Initialize the SQLite database and apply migrations:**
   ```powershell
   python -m app.init_db
   ```

6. **Run the FastAPI backend server:**
   ```powershell
   uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

7. **Verify the running backend and interactive OpenAPI docs:**
   - Health check: `http://127.0.0.1:8000/health`
   - Swagger UI: `http://127.0.0.1:8000/docs`
   - ReDoc UI: `http://127.0.0.1:8000/redoc`

---

## Running the Backend Test Suite (`pytest`)

With your virtual environment active inside `backend/`:

```powershell
pytest -v
```

The test suite creates isolated temporary SQLite databases automatically and verifies all 18+ core scenarios (registration, duplicate rejection, password hashing, invalid login, OTP expiry/invalidity, unauthorized access, profile updates, max-2 device enforcement, wallet balances, Bank-to-Wallet, Wallet-to-Wallet, Wallet-to-Bank, insufficient balance, idempotency replay, transaction history isolation, settings/notifications persistence, support ticket ownership, and database rollback safety).

---

## Connecting the VoicePay Frontend to This Backend

In the project root `.env` (copied from root `.env.example`), set:

```env
VITE_API_BASE_URL="http://127.0.0.1:8000"
```

Then start the frontend dev server on port `3000` (already allowlisted in `CORS_ALLOW_ORIGINS`). You can verify live connectivity at any time inside **Settings → About VoicePay → Backend API Connection (`GET /health`)**.

---

## Switching to PostgreSQL Later

1. Uncomment `psycopg[binary]` in `backend/requirements.txt` and run `pip install -r requirements.txt`.
2. Set `DATABASE_URL` in `backend/.env`:
   ```env
   DATABASE_URL="postgresql+psycopg://voicepay_user:your_password@localhost:5432/voicepay"
   ```
3. Run `python -m app.init_db` to apply migrations cleanly to PostgreSQL.
