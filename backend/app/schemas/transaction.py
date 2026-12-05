"""Payment execution (all 3 INR directions) and transaction history Pydantic schemas."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _validate_idempotency_key(v: str) -> str:
    cleaned = v.strip()
    if len(cleaned) < 8 or len(cleaned) > 120:
        raise ValueError("idempotency_key must be between 8 and 120 characters.")
    return cleaned


class BankToWalletRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "bank_account_id": "bank-uuid-here",
                "amount_paise": 150000,
                "idempotency_key": "b2w-demo-2026-0001",
                "note": "Monthly demo wallet top-up",
            }
        }
    )

    bank_account_id: str = Field(..., min_length=8, max_length=64)
    amount_paise: int = Field(..., gt=0, le=10_000_000)
    idempotency_key: str = Field(..., min_length=8, max_length=120)
    note: Optional[str] = Field(default=None, max_length=160)
    transaction_auth_token: Optional[str] = Field(default=None, max_length=255)

    @field_validator("idempotency_key")
    @classmethod
    def check_idem(cls, v: str) -> str:
        return _validate_idempotency_key(v)


class WalletToWalletRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "recipient_user_id": "recipient-user-uuid",
                "amount_paise": 50000,
                "idempotency_key": "w2w-demo-2026-0001",
                "note": "Dinner split",
            }
        }
    )

    recipient_user_id: Optional[str] = Field(default=None, max_length=64)
    recipient_wallet_id: Optional[str] = Field(default=None, max_length=32)
    recipient_mobile: Optional[str] = Field(default=None, max_length=24)
    amount_paise: int = Field(..., gt=0, le=10_000_000)
    idempotency_key: str = Field(..., min_length=8, max_length=120)
    note: Optional[str] = Field(default=None, max_length=160)
    transaction_auth_token: Optional[str] = Field(default=None, max_length=255)

    @field_validator("idempotency_key")
    @classmethod
    def check_idem(cls, v: str) -> str:
        return _validate_idempotency_key(v)


class WalletToBankRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "bank_account_id": "bank-uuid-here",
                "amount_paise": 75000,
                "idempotency_key": "w2b-demo-2026-0001",
                "note": "Demo withdrawal to savings",
            }
        }
    )

    bank_account_id: str = Field(..., min_length=8, max_length=64)
    amount_paise: int = Field(..., gt=0, le=10_000_000)
    idempotency_key: str = Field(..., min_length=8, max_length=120)
    note: Optional[str] = Field(default=None, max_length=160)
    transaction_auth_token: Optional[str] = Field(default=None, max_length=255)

    @field_validator("idempotency_key")
    @classmethod
    def check_idem(cls, v: str) -> str:
        return _validate_idempotency_key(v)


class TransactionStatusEventResponse(BaseModel):
    from_status: Optional[str] = None
    to_status: str
    detail: Optional[str] = None
    changed_at: datetime


class TransactionResponse(BaseModel):
    transaction_id: str
    transaction_type: Literal["BANK_TO_WALLET", "WALLET_TO_WALLET", "WALLET_TO_BANK"]
    direction: Literal["INCOMING", "OUTGOING"]
    amount_paise: int
    fee_paise: int = 0
    currency: Literal["INR"] = "INR"
    status: str
    payment_mode: str
    sender_name: str
    sender_masked_ref: str
    receiver_name: str
    receiver_masked_ref: str
    note: Optional[str] = None
    failure_reason: Optional[str] = None
    is_demo_transaction: bool = True
    integration_mode: str
    disclaimer: str
    created_at: datetime
    updated_at: datetime
    status_history: List[TransactionStatusEventResponse] = Field(default_factory=list)


class PaymentExecutionResponse(BaseModel):
    idempotent_replay: bool = False
    transaction: TransactionResponse
    updated_available_balance_paise: int
    updated_total_balance_paise: int


class TransactionHistorySummary(BaseModel):
    total_count: int
    successful_incoming_paise: int
    successful_outgoing_paise: int
    net_flow_paise: int


class TransactionHistoryResponse(BaseModel):
    summary: TransactionHistorySummary
    transactions: List[TransactionResponse]
