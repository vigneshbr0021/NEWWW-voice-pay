import { defineConfig } from "hardhat/config";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import "dotenv/config";

const TESTNET_RPC_URL = process.env.BLOCKCHAIN_RPC_URL || "";
const DEPLOYER_PRIVATE_KEY = process.env.BLOCKCHAIN_DEPLOYER_PRIVATE_KEY || "";
const TESTNET_CHAIN_ID = Number(process.env.BLOCKCHAIN_CHAIN_ID || "11155111");

export default defineConfig({
  plugins: [hardhatEthers],
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./hardhat-cache",
    artifacts: "./hardhat-artifacts",
  },
  networks: {
    localhost: {
      type: "http",
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    ...(TESTNET_RPC_URL && DEPLOYER_PRIVATE_KEY
      ? {
          testnet: {
            type: "http",
            url: TESTNET_RPC_URL,
            chainId: TESTNET_CHAIN_ID,
            accounts: [DEPLOYER_PRIVATE_KEY],
          },
        }
      : {}),
  },
});
