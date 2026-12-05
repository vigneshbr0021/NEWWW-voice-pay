/**
 * VoicePay Stage 12 Deployment Script (Hardhat v3 + Ethers v6)
 * ------------------------------------------------------------
 * Deploys VoicePayRegistry.sol to the selected Hardhat network
 * (`--network localhost` or `--network testnet`), optionally authorizes
 * an external relayer address from BLOCKCHAIN_RELAYER_ADDRESS, and
 * exports the compiled ABI to backend/app/blockchain/abi/voicepay_registry_abi.json.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { artifacts, network } from "hardhat";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  const connection = await network.create();
  const { ethers } = connection;

  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();

  console.log("Deploying VoicePayRegistry...");
  console.log(`  Network chainId : ${net.chainId.toString()}`);
  console.log(`  Deployer        : ${deployer.address}`);

  const registry = await ethers.deployContract("VoicePayRegistry");
  await registry.waitForDeployment();

  const contractAddress = await registry.getAddress();
  const deployTx = registry.deploymentTransaction();

  console.log(`  Contract Address: ${contractAddress}`);
  if (deployTx) {
    console.log(`  Deploy Tx Hash  : ${deployTx.hash}`);
  }

  // Optionally authorize a dedicated backend relayer address if configured
  const relayerAddress = (process.env.BLOCKCHAIN_RELAYER_ADDRESS || "").trim();
  if (
    relayerAddress &&
    ethers.isAddress(relayerAddress) &&
    relayerAddress.toLowerCase() !== deployer.address.toLowerCase()
  ) {
    const authTx = await registry.setRelayerAuthorization(relayerAddress, true);
    await authTx.wait();
    console.log(`  Authorized Relayer: ${relayerAddress}`);
  }

  // Export compiled ABI directly to Python Web3.py backend
  const artifact = await artifacts.readArtifact("VoicePayRegistry");
  const abiOutputPath = path.resolve(
    __dirname,
    "..",
    "backend",
    "app",
    "blockchain",
    "abi",
    "voicepay_registry_abi.json",
  );
  fs.mkdirSync(path.dirname(abiOutputPath), { recursive: true });
  fs.writeFileSync(abiOutputPath, `${JSON.stringify(artifact.abi, null, 2)}\n`, "utf-8");
  console.log(`  Exported ABI    : ${abiOutputPath}`);

  console.log("\nNext step: Set these in backend/.env:");
  console.log(`  BLOCKCHAIN_ENABLED=true`);
  console.log(`  BLOCKCHAIN_CHAIN_ID=${net.chainId.toString()}`);
  console.log(`  BLOCKCHAIN_CONTRACT_ADDRESS=${contractAddress}`);
}

main().catch((error) => {
  console.error("Deployment failed:", error);
  process.exitCode = 1;
});
