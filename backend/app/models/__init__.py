"""SQLAlchemy ORM models for VoicePay Stages 9–13 (35 tables total)."""

from app.models.blockchain import BlockchainAnchorRecord
from app.models.crypto_security import (
    CryptographicKey,
    DeviceSecurityRecord,
    ReplayProtectionRecord,
    SpentOutputRecord,
    TransactionHashRecord,
)
from app.models.device import UserDevice
from app.models.offline import (
    DeviceKeyReference,
    DigitalValueOutput,
    OfflineConflictRecord,
    OfflineSyncRecord,
    OfflineTransaction,
    OfflineTransactionQueueItem,
    OwnershipTransfer,
    TransactionSignature,
)
from app.models.profile import UserProfile
from app.models.security import (
    BiometricSecurityEvent,
    LivenessChallengeRecord,
    PasskeyCredential,
    PaymentAuthorizationRecord,
    SecurityChallenge,
)
from app.models.settings import NotificationPreference, SupportTicket, UserSetting
from app.models.shield import (
    FraudReport,
    MessageAnalysisRecord,
    ShieldFeedback,
    ShieldModelVersion,
    ShieldUserSettings,
    SuspiciousDomain,
    ThreatIntelligenceCache,
    UrlAnalysisRecord,
)
from app.models.transaction import TransactionRecord, TransactionStatusHistory
from app.models.user import AuthenticationSession, OtpVerification, User
from app.models.wallet import LinkedBankAccount, Wallet, WalletBalance

__all__ = [
    "User",
    "AuthenticationSession",
    "OtpVerification",
    "UserProfile",
    "UserDevice",
    "Wallet",
    "WalletBalance",
    "LinkedBankAccount",
    "TransactionRecord",
    "TransactionStatusHistory",
    "UserSetting",
    "NotificationPreference",
    "SupportTicket",
    "DeviceKeyReference",
    "DigitalValueOutput",
    "OfflineTransaction",
    "OwnershipTransfer",
    "TransactionSignature",
    "OfflineTransactionQueueItem",
    "OfflineSyncRecord",
    "OfflineConflictRecord",
    "CryptographicKey",
    "SpentOutputRecord",
    "TransactionHashRecord",
    "ReplayProtectionRecord",
    "DeviceSecurityRecord",
    "BlockchainAnchorRecord",
    "FraudReport",
    "SuspiciousDomain",
    "UrlAnalysisRecord",
    "MessageAnalysisRecord",
    "ShieldFeedback",
    "ShieldModelVersion",
    "ThreatIntelligenceCache",
    "ShieldUserSettings",
    "PasskeyCredential",
    "SecurityChallenge",
    "LivenessChallengeRecord",
    "BiometricSecurityEvent",
    "PaymentAuthorizationRecord",
]

