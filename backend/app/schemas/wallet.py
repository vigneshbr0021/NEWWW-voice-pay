"""Wallet, wallet limits, outputs, and demo linked bank account Pydantic schemas."""

from __future__ import annotations

import re
from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

_IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
_LAST4_RE = re.compile(r"^\d{4}$")


class WalletBalanceSummary(BaseModel):
    wallet_id: str
    currency: Literal["INR"] = "INR"
    available_balance_paise: int
    reserved_offline_paise: int
    pending_sync_paise: int
    total_balance_paise: int
    wallet_status: str
    is_demo_wallet: bool = True
    disclaimer: str
    updated_at: datetime


class WalletLimitsResponse(BaseModel):
    wallet_id: str
    currency: Literal["INR"] = "INR"
    max_balance_paise: int
    daily_deposit_limit_paise: int
    daily_deposit_used_paise: int
    daily_deposit_remaining_paise: int
    daily_transfer_limit_paise: int
    daily_transfer_used_paise: int
    daily_transfer_remaining_paise: int
    daily_withdrawal_limit_paise: int
    daily_withdrawal_used_paise: int
    daily_withdrawal_remaining_paise: int
    single_tx_limit_paise: int


class WalletDetailResponse(BaseModel):
    wallet_id: str
    currency: Literal["INR"] = "INR"
    status: str
    is_demo_wallet: bool = True
    available_balance_paise: int
    reserved_offline_paise: int
    pending_sync_paise: int
    total_balance_paise: int
    daily_deposit_limit_paise: int
    daily_transfer_limit_paise: int
    daily_withdrawal_limit_paise: int
    single_tx_limit_paise: int
    max_balance_paise: int
    disclaimer: str
    created_at: datetime
    updated_at: datetime


class WalletOutputEntry(BaseModel):
    output_id: str
    pool: Literal["AVAILABLE", "RESERVED_OFFLINE", "PENDING_SYNC"]
    amount_paise: int
    currency: Literal["INR"] = "INR"
    state: str
    note: str


class WalletOutputsResponse(BaseModel):
    wallet_id: str
    currency: Literal["INR"] = "INR"
    is_demo_wallet: bool = True
    outputs: List[WalletOutputEntry]
    offline_architecture_note: str


class LinkDemoBankAccountRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "bank_name": "VoicePay Demo State Bank",
                "account_holder_name": "Rahul Sharma",
                "account_type": "SAVINGS",
                "account_last4": "4821",
                "ifsc_code": "VPAY0001042",
            }
        }
    )

    bank_name: str = Field(..., min_length=2, max_length=120)
    account_holder_name: str = Field(..., min_length=2, max_length=120)
    account_type: Literal["SAVINGS", "CURRENT"] = "SAVINGS"
    account_last4: str = Field(..., min_length=4, max_length=4)
    ifsc_code: str = Field(..., min_length=11, max_length=11)

    @field_validator("account_last4")
    @classmethod
    def check_last4(cls, v: str) -> str:
        cleaned = v.strip()
        if not _LAST4_RE.match(cleaned):
            raise ValueError("Provide only the last 4 digits of the demo bank account.")
        return cleaned

    @field_validator("ifsc_code")
    @classmethod
    def check_ifsc(cls, v: str) -> str:
        upper = v.strip().upper()
        if not _IFSC_RE.match(upper):
            raise ValueError("IFSC code must match format AAAA0XXXXXX (11 characters).")
        return upper


class LinkedBankAccountResponse(BaseModel):
    account_id: str
    bank_name: str
    account_holder_name: str
    account_type: str
    masked_account_number: str
    ifsc_code: str
    is_demo_account: bool = True
    provider_adapter: str
    disclaimer: str
    created_at: datetime


class LinkedBankAccountListResponse(BaseModel):
    accounts: List[LinkedBankAccountResponse]
    integration_notice: str
