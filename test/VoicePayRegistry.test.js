import { describe, it } from "node:test";
import { expect } from "chai";
import { network } from "hardhat";

const ZERO_HASH = "0x" + "00".repeat(32);

async function deployFreshRegistry() {
  const { ethers } = await network.create();
  const [owner, relayer, unauthorized] = await ethers.getSigners();
  const registry = await ethers.deployContract("VoicePayRegistry");
  await registry.waitForDeployment();
  return { ethers, registry, owner, relayer, unauthorized };
}

async function expectRevert(promise, expectedSubstring) {
  let reverted = false;
  try {
    await promise;
  } catch (err) {
    reverted = true;
    const message = String(err?.message || err);
    if (expectedSubstring) {
      expect(message).to.include(expectedSubstring);
    }
  }
  expect(reverted, `Expected transaction to revert (${expectedSubstring || "any reason"})`).to.equal(true);
}

describe("VoicePayRegistry Smart Contract (Stage 12)", () => {
  it("1. deploys with owner authorized as relayer and zero initial commitments", async () => {
    const { registry, owner, unauthorized } = await deployFreshRegistry();

    expect(await registry.owner()).to.equal(owner.address);
    expect(await registry.authorizedRelayers(owner.address)).to.equal(true);
    expect(await registry.authorizedRelayers(unauthorized.address)).to.equal(false);
    expect(await registry.totalCommitments()).to.equal(0n);
  });

  it("2. registers a privacy-preserving commitment, emits CommitmentRegistered, and verifies via read-only view", async () => {
    const { ethers, registry, owner } = await deployFreshRegistry();

    const txIdHash = ethers.keccak256(ethers.toUtf8Bytes("off_tx_stage12_001"));
    const payloadHash = ethers.keccak256(ethers.toUtf8Bytes("canonical_sha256_payload_001"));
    const senderRefHash = ethers.keccak256(ethers.toUtf8Bytes("wallet_sender_swathi"));
    const receiverRefHash = ethers.keccak256(ethers.toUtf8Bytes("wallet_receiver_rahul"));

    const tx = await registry.registerCommitment(
      txIdHash,
      payloadHash,
      senderRefHash,
      receiverRefHash,
      0, // TransactionCategory.OFFLINE_TRANSFER
    );
    const receipt = await tx.wait();
    expect(receipt.status).to.equal(1);

    // Confirm CommitmentRegistered event emitted
    const parsedLogs = receipt.logs
      .map((log) => {
        try {
          return registry.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .filter((l) => l && l.name === "CommitmentRegistered");
    expect(parsedLogs.length).to.equal(1);
    expect(parsedLogs[0].args.txIdHash).to.equal(txIdHash);
    expect(parsedLogs[0].args.payloadCommitmentHash).to.equal(payloadHash);
    expect(parsedLogs[0].args.submittedBy).to.equal(owner.address);

    expect(await registry.totalCommitments()).to.equal(1n);
    expect(await registry.isRegistered(txIdHash)).to.equal(true);

    // Valid commitment matches
    const [verified, status, registeredAt, blockNumber] = await registry.verifyCommitment(
      txIdHash,
      payloadHash,
    );
    expect(verified).to.equal(true);
    expect(status).to.equal(1n); // CommitmentStatus.CONFIRMED
    expect(registeredAt).to.be.greaterThan(0n);
    expect(blockNumber).to.equal(BigInt(receipt.blockNumber));

    // Tampered payload commitment must NOT verify
    const tamperedHash = ethers.keccak256(ethers.toUtf8Bytes("tampered_payload"));
    const [tamperedVerified] = await registry.verifyCommitment(txIdHash, tamperedHash);
    expect(tamperedVerified).to.equal(false);
  });

  it("3. rejects duplicate transaction ID hash and duplicate payload commitment hash", async () => {
    const { ethers, registry } = await deployFreshRegistry();

    const txId1 = ethers.keccak256(ethers.toUtf8Bytes("off_tx_dup_1"));
    const txId2 = ethers.keccak256(ethers.toUtf8Bytes("off_tx_dup_2"));
    const payload1 = ethers.keccak256(ethers.toUtf8Bytes("payload_dup_1"));
    const payload2 = ethers.keccak256(ethers.toUtf8Bytes("payload_dup_2"));
    const senderRef = ethers.keccak256(ethers.toUtf8Bytes("sender_ref"));
    const receiverRef = ethers.keccak256(ethers.toUtf8Bytes("receiver_ref"));

    await (await registry.registerCommitment(txId1, payload1, senderRef, receiverRef, 2)).wait();

    // Duplicate txIdHash rejected
    await expectRevert(
      registry.registerCommitment(txId1, payload2, senderRef, receiverRef, 2),
      "DuplicateTransactionId",
    );

    // Duplicate payloadCommitmentHash rejected
    await expectRevert(
      registry.registerCommitment(txId2, payload1, senderRef, receiverRef, 2),
      "DuplicateCommitmentHash",
    );
  });

  it("4. enforces owner/relayer RBAC and allows authorizing & revoking relayers", async () => {
    const { ethers, registry, relayer, unauthorized } = await deployFreshRegistry();

    const txId = ethers.keccak256(ethers.toUtf8Bytes("tx_rbac_001"));
    const payload = ethers.keccak256(ethers.toUtf8Bytes("payload_rbac_001"));
    const sRef = ethers.keccak256(ethers.toUtf8Bytes("s_rbac"));
    const rRef = ethers.keccak256(ethers.toUtf8Bytes("r_rbac"));

    // Unauthorized caller blocked
    await expectRevert(
      registry.connect(unauthorized).registerCommitment(txId, payload, sRef, rRef, 1),
      "UnauthorizedCaller",
    );

    // Non-owner cannot authorize a relayer
    await expectRevert(
      registry.connect(unauthorized).setRelayerAuthorization(relayer.address, true),
      "UnauthorizedCaller",
    );

    // Owner authorizes relayer -> relayer can register commitment
    await (await registry.setRelayerAuthorization(relayer.address, true)).wait();
    expect(await registry.authorizedRelayers(relayer.address)).to.equal(true);

    await (
      await registry.connect(relayer).registerCommitment(txId, payload, sRef, rRef, 1)
    ).wait();
    expect(await registry.isRegistered(txId)).to.equal(true);

    // Owner revokes relayer -> subsequent call blocked
    await (await registry.setRelayerAuthorization(relayer.address, false)).wait();
    const txId2 = ethers.keccak256(ethers.toUtf8Bytes("tx_rbac_002"));
    const payload2 = ethers.keccak256(ethers.toUtf8Bytes("payload_rbac_002"));
    await expectRevert(
      registry.connect(relayer).registerCommitment(txId2, payload2, sRef, rRef, 1),
      "UnauthorizedCaller",
    );
  });

  it("5. rejects zero bytes32 hashes on all four commitment parameters", async () => {
    const { ethers, registry } = await deployFreshRegistry();
    const valid = ethers.keccak256(ethers.toUtf8Bytes("valid_hash"));

    await expectRevert(registry.registerCommitment(ZERO_HASH, valid, valid, valid, 0), "InvalidZeroHash");
    await expectRevert(registry.registerCommitment(valid, ZERO_HASH, valid, valid, 0), "InvalidZeroHash");
    await expectRevert(registry.registerCommitment(valid, valid, ZERO_HASH, valid, 0), "InvalidZeroHash");
    await expectRevert(registry.registerCommitment(valid, valid, valid, ZERO_HASH, 0), "InvalidZeroHash");
  });

  it("6. supports DISPUTED status transition and reflects it in verifyCommitment", async () => {
    const { ethers, registry } = await deployFreshRegistry();

    const txId = ethers.keccak256(ethers.toUtf8Bytes("tx_dispute_001"));
    const payload = ethers.keccak256(ethers.toUtf8Bytes("payload_dispute_001"));
    const sRef = ethers.keccak256(ethers.toUtf8Bytes("s_dispute"));
    const rRef = ethers.keccak256(ethers.toUtf8Bytes("r_dispute"));

    await (await registry.registerCommitment(txId, payload, sRef, rRef, 3)).wait();

    // Update status to DISPUTED (2)
    await (await registry.updateCommitmentStatus(txId, 2)).wait();

    const [verified, status] = await registry.verifyCommitment(txId, payload);
    expect(verified).to.equal(false); // Only CONFIRMED commitments return verified=true
    expect(status).to.equal(2n); // CommitmentStatus.DISPUTED

    const stored = await registry.getCommitment(txId);
    expect(stored.status).to.equal(2n);
    expect(stored.category).to.equal(3n); // WALLET_TO_BANK
  });
});
