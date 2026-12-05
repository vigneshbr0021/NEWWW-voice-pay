# VoicePay Stage 12 — Blockchain Integration & Local Setup Guide

VoicePay Stage 12 connects the Python FastAPI backend (`Web3.py`) and React frontend to an EVM-compatible smart contract (`VoicePayRegistry.sol`) compiled and tested with Hardhat.

> **Important Honesty & Privacy Guarantees**
> - **Zero PII on-chain:** `VoicePayRegistry.sol` stores only `bytes32` cryptographic commitments (`txIdHash`, `payloadCommitmentHash`, `senderWalletRefHash`, `receiverWalletRefHash`). Names, mobile numbers, emails, bank accounts, and KYC data are never submitted on-chain.
> - **Zero gas for local offline transfers:** Local QR, Bluetooth, and NFC offline transfers never incur blockchain gas fees. Gas applies only when an authorized relayer anchors a verified commitment on-chain.
> - **Testnet / Local EVM tokens only:** Gas and fees use local Hardhat ETH or EVM testnet tokens (e.g., Sepolia / Polygon Amoy) and never represent real INR money.
> - **Offline usability preserved:** Locally verified Stage 10–11 offline transfers remain usable without waiting for on-chain confirmation.

---

## 1. Prerequisites

- **Node.js** 18+ and npm (for Hardhat Solidity compilation, testing, and local EVM node)
- **Python** 3.11+ (for FastAPI backend and `web3==7.8.0`)

Install backend dependencies inside a virtual environment:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

---

## 2. Compile Smart Contracts (Hardhat)

From the project root:

```bash
npx hardhat compile
```

This compiles `contracts/VoicePayRegistry.sol` (Solidity `0.8.24`) into `hardhat-artifacts/`.

---

## 3. Run Smart Contract Unit Tests

```bash
node --test test/VoicePayRegistry.test.js
```

Runs `test/VoicePayRegistry.test.js` on an isolated in-process Hardhat EVM, verifying:
- Deployment, owner, and relayer RBAC
- Commitment registration, `CommitmentRegistered` event emission, and `verifyCommitment` read-only checks
- Rejection of tampered payload commitments
- Rejection of duplicate transaction ID hashes and duplicate payload commitments
- Rejection of unauthorized callers and relayer revocation
- Rejection of zero-value `bytes32` arguments
- `DISPUTED` status updates

---

## 4. Deploy Locally with Hardhat Node

### Step 4A: Start a Local Hardhat EVM Node (Terminal 1)

```bash
npx hardhat node
```

This starts a local JSON-RPC node at `http://127.0.0.1:8545` (Chain ID `31337`) and prints funded development test accounts.

### Step 4B: Deploy `VoicePayRegistry` (Terminal 2)

```bash
npx hardhat run scripts/deploy.js --network localhost
```

The script deploys `VoicePayRegistry`, updates `backend/app/blockchain/abi/voicepay_registry_abi.json`, and prints the deployed contract address (typically `0x5FbDB2315678afecb367f032d93F642f64180aa3` on a fresh local node).

### Optional: Deploy to an EVM Testnet (e.g., Ethereum Sepolia or Polygon Amoy)

Export deployment variables in your shell (never commit private keys to Git):

```bash
export BLOCKCHAIN_RPC_URL="https://eth-sepolia.g.alchemy.com/v2/<YOUR_TESTNET_KEY>"
export BLOCKCHAIN_CHAIN_ID="11155111"
export BLOCKCHAIN_DEPLOYER_PRIVATE_KEY="<TESTNET_DEPLOYER_PRIVATE_KEY>"
# Optional: authorize a separate relayer wallet on deployment
export BLOCKCHAIN_RELAYER_ADDRESS="0x..."

npx hardhat run scripts/deploy.js --network testnet
```

---

## 5. Configure Environment Variables

Copy `backend/.env.example` to `backend/.env` and populate the Stage 12 blockchain variables:

```env
BLOCKCHAIN_ENABLED=true
BLOCKCHAIN_NETWORK_NAME=Hardhat Local
BLOCKCHAIN_RPC_URL=http://127.0.0.1:8545
BLOCKCHAIN_CHAIN_ID=31337
BLOCKCHAIN_CONTRACT_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
# Use Account #0 private key printed by `npx hardhat node` (LOCAL DEV ONLY!)
BLOCKCHAIN_SIGNER_PRIVATE_KEY=<LOCAL_HARDHAT_ACCOUNT_0_PRIVATE_KEY>
# Optional for public testnets (leave blank on local Hardhat so no broken links appear):
BLOCKCHAIN_EXPLORER_BASE_URL=
BLOCKCHAIN_NATIVE_SYMBOL=ETH
BLOCKCHAIN_CONFIRMATIONS_REQUIRED=1
BLOCKCHAIN_RPC_TIMEOUT_SECONDS=15
```

> **Security Note:** Never store `BLOCKCHAIN_SIGNER_PRIVATE_KEY` in frontend code, Vite `VITE_*` variables, database tables, or Git commits.

---

## 6. Start the Python FastAPI Backend & Connect Frontend

### Start FastAPI Backend (Terminal 3)

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Database migration `004_stage12_blockchain_anchoring` runs automatically at startup and creates `blockchain_anchor_records` non-destructively without modifying existing Stages 9–11 tables.

### Point Frontend to Local FastAPI (`.env.local` in project root)

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
```

Then run the frontend:

```bash
npm run dev
```

Open **Navigation Menu -> Blockchain Verification** in VoicePay to inspect live network status, live RPC gas estimates, contract metadata, anchor eligible transactions, and trigger live on-chain verification.

---

## 7. Run Python Backend Tests (Stages 9–12)

```bash
cd backend
source .venv/bin/activate
pytest -v
```

To run only the Stage 12 blockchain suite:

```bash
pytest app/tests/test_stage12_blockchain.py -v
```

---

## 8. Test End-to-End Anchoring via `curl` (Optional)

1. Check live network connection:
   ```bash
   curl http://127.0.0.1:8000/blockchain/network-status
   ```
2. Query live gas estimate:
   ```bash
   curl http://127.0.0.1:8000/blockchain/gas-estimate
   ```
3. Anchor a verified transaction (requires Bearer token from `/auth/signin`):
   ```bash
   curl -X POST http://127.0.0.1:8000/blockchain/anchor \
     -H "Authorization: Bearer <ACCESS_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"transaction_id": "<VERIFIED_TX_ID>", "idempotency_key": "anchor-test-001"}'
   ```
4. Independently verify the commitment against `VoicePayRegistry.verifyCommitment`:
   ```bash
   curl http://127.0.0.1:8000/blockchain/verify/<VERIFIED_TX_ID> \
     -H "Authorization: Bearer <ACCESS_TOKEN>"
   ```

---

## 9. Block Explorer URL Configuration

When deploying to a public EVM testnet, set `BLOCKCHAIN_EXPLORER_BASE_URL` to the explorer root:
- Ethereum Sepolia: `https://sepolia.etherscan.io`
- Polygon Amoy: `https://amoy.polygonscan.com`
- Base Sepolia: `https://sepolia.basescan.org`

VoicePay automatically appends `/tx/<hash>` and `/address/<contract>` only when `BLOCKCHAIN_EXPLORER_BASE_URL` is a valid `http://` or `https://` URL. When left blank (such as on local Hardhat), no broken explorer links are shown.
