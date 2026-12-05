// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title VoicePayRegistry
 * @notice Minimal, privacy-preserving on-chain commitment registry for VoicePay
 *         (Stage 12: Blockchain Integration & On-Chain Transaction Verification).
 *
 * SECURITY & PRIVACY GUARANTEES:
 * - Stores ONLY cryptographic hashes / commitments (bytes32). NEVER stores names,
 *   mobile numbers, emails, bank account numbers, Aadhaar, or any personal data.
 * - Rejects duplicate transaction identifiers AND duplicate commitment hashes.
 * - Rejects zero-value hashes and unauthorized callers (owner / authorized relayers only).
 * - Preserves clear separation between offline transfer verification (Stage 11) and
 *   on-chain commitment anchoring (Stage 12).
 */
contract VoicePayRegistry {
    enum CommitmentStatus {
        NONE,
        CONFIRMED,
        DISPUTED,
        REVOKED
    }

    enum TransactionCategory {
        OFFLINE_TRANSFER,
        BANK_TO_WALLET,
        WALLET_TO_WALLET,
        WALLET_TO_BANK
    }

    struct TransactionCommitment {
        bytes32 txIdHash;
        bytes32 payloadCommitmentHash;
        bytes32 senderWalletRefHash;
        bytes32 receiverWalletRefHash;
        TransactionCategory category;
        CommitmentStatus status;
        uint64 registeredAt;
        uint64 blockNumber;
        address submittedBy;
    }

    address public owner;
    uint256 public totalCommitments;

    mapping(address => bool) public authorizedRelayers;
    mapping(bytes32 => TransactionCommitment) private _commitmentsByTxId;
    mapping(bytes32 => bytes32) private _txIdByPayloadHash;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event RelayerAuthorizationUpdated(address indexed relayer, bool authorized);
    event CommitmentRegistered(
        bytes32 indexed txIdHash,
        bytes32 indexed payloadCommitmentHash,
        bytes32 indexed senderWalletRefHash,
        bytes32 receiverWalletRefHash,
        TransactionCategory category,
        uint64 registeredAt,
        address submittedBy
    );
    event CommitmentStatusUpdated(
        bytes32 indexed txIdHash,
        CommitmentStatus previousStatus,
        CommitmentStatus newStatus,
        address updatedBy
    );

    error UnauthorizedCaller(address caller);
    error InvalidAddress();
    error InvalidZeroHash(string fieldName);
    error DuplicateTransactionId(bytes32 txIdHash);
    error DuplicateCommitmentHash(bytes32 payloadCommitmentHash);
    error CommitmentNotFound(bytes32 txIdHash);
    error InvalidStatusTransition();

    modifier onlyOwner() {
        if (msg.sender != owner) revert UnauthorizedCaller(msg.sender);
        _;
    }

    modifier onlyAuthorized() {
        if (msg.sender != owner && !authorizedRelayers[msg.sender]) {
            revert UnauthorizedCaller(msg.sender);
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        authorizedRelayers[msg.sender] = true;
        emit OwnershipTransferred(address(0), msg.sender);
        emit RelayerAuthorizationUpdated(msg.sender, true);
    }

    /**
     * @notice Authorize or revoke a backend relayer address permitted to submit commitments.
     */
    function setRelayerAuthorization(address relayer, bool authorized) external onlyOwner {
        if (relayer == address(0)) revert InvalidAddress();
        authorizedRelayers[relayer] = authorized;
        emit RelayerAuthorizationUpdated(relayer, authorized);
    }

    /**
     * @notice Transfer contract administrative ownership to a new address.
     */
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert InvalidAddress();
        address previousOwner = owner;
        owner = newOwner;
        authorizedRelayers[newOwner] = true;
        emit OwnershipTransferred(previousOwner, newOwner);
        emit RelayerAuthorizationUpdated(newOwner, true);
    }

    /**
     * @notice Register a verified VoicePay cryptographic transaction commitment on-chain.
     * @param txIdHash Keccak-256 or SHA-256 digest of the internal VoicePay transaction ID.
     * @param payloadCommitmentHash Canonical SHA-256 transaction commitment verified by Stage 11.
     * @param senderWalletRefHash Privacy-preserving hash of sender wallet reference (no PII).
     * @param receiverWalletRefHash Privacy-preserving hash of receiver wallet reference (no PII).
     * @param category Payment category enum (OFFLINE_TRANSFER, BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK).
     */
    function registerCommitment(
        bytes32 txIdHash,
        bytes32 payloadCommitmentHash,
        bytes32 senderWalletRefHash,
        bytes32 receiverWalletRefHash,
        TransactionCategory category
    ) external onlyAuthorized {
        if (txIdHash == bytes32(0)) revert InvalidZeroHash("txIdHash");
        if (payloadCommitmentHash == bytes32(0)) revert InvalidZeroHash("payloadCommitmentHash");
        if (senderWalletRefHash == bytes32(0)) revert InvalidZeroHash("senderWalletRefHash");
        if (receiverWalletRefHash == bytes32(0)) revert InvalidZeroHash("receiverWalletRefHash");

        if (_commitmentsByTxId[txIdHash].status != CommitmentStatus.NONE) {
            revert DuplicateTransactionId(txIdHash);
        }
        if (_txIdByPayloadHash[payloadCommitmentHash] != bytes32(0)) {
            revert DuplicateCommitmentHash(payloadCommitmentHash);
        }

        uint64 ts = uint64(block.timestamp);
        uint64 blk = uint64(block.number);

        _commitmentsByTxId[txIdHash] = TransactionCommitment({
            txIdHash: txIdHash,
            payloadCommitmentHash: payloadCommitmentHash,
            senderWalletRefHash: senderWalletRefHash,
            receiverWalletRefHash: receiverWalletRefHash,
            category: category,
            status: CommitmentStatus.CONFIRMED,
            registeredAt: ts,
            blockNumber: blk,
            submittedBy: msg.sender
        });
        _txIdByPayloadHash[payloadCommitmentHash] = txIdHash;

        unchecked {
            totalCommitments += 1;
        }

        emit CommitmentRegistered(
            txIdHash,
            payloadCommitmentHash,
            senderWalletRefHash,
            receiverWalletRefHash,
            category,
            ts,
            msg.sender
        );
    }

    /**
     * @notice Update an existing commitment status (e.g., flag DISPUTED if an offline conflict surfaces).
     */
    function updateCommitmentStatus(
        bytes32 txIdHash,
        CommitmentStatus newStatus
    ) external onlyAuthorized {
        TransactionCommitment storage rec = _commitmentsByTxId[txIdHash];
        if (rec.status == CommitmentStatus.NONE) revert CommitmentNotFound(txIdHash);
        if (newStatus == CommitmentStatus.NONE || newStatus == rec.status) {
            revert InvalidStatusTransition();
        }
        CommitmentStatus prev = rec.status;
        rec.status = newStatus;
        emit CommitmentStatusUpdated(txIdHash, prev, newStatus, msg.sender);
    }

    /**
     * @notice Read-only check whether a transaction ID hash has been anchored on-chain.
     */
    function isRegistered(bytes32 txIdHash) external view returns (bool) {
        return _commitmentsByTxId[txIdHash].status != CommitmentStatus.NONE;
    }

    /**
     * @notice Read-only verification matching both transaction ID hash and canonical payload commitment hash.
     */
    function verifyCommitment(
        bytes32 txIdHash,
        bytes32 expectedPayloadCommitmentHash
    )
        external
        view
        returns (
            bool verified,
            CommitmentStatus status,
            uint64 registeredAt,
            uint64 blockNumber
        )
    {
        TransactionCommitment storage rec = _commitmentsByTxId[txIdHash];
        if (rec.status == CommitmentStatus.NONE) {
            return (false, CommitmentStatus.NONE, 0, 0);
        }
        bool hashMatches =
            expectedPayloadCommitmentHash != bytes32(0) &&
            rec.payloadCommitmentHash == expectedPayloadCommitmentHash;
        bool activeValid = hashMatches && rec.status == CommitmentStatus.CONFIRMED;
        return (activeValid, rec.status, rec.registeredAt, rec.blockNumber);
    }

    /**
     * @notice Fetch full on-chain commitment metadata for a transaction ID hash.
     */
    function getCommitment(
        bytes32 txIdHash
    ) external view returns (TransactionCommitment memory) {
        TransactionCommitment memory rec = _commitmentsByTxId[txIdHash];
        if (rec.status == CommitmentStatus.NONE) revert CommitmentNotFound(txIdHash);
        return rec;
    }
}
