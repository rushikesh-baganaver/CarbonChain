const test = require("node:test");
const assert = require("node:assert/strict");
const { Wallet } = require("ethers");
const chain = require("../blockchain");

test("blockchain integration is disabled by default", () => {
  const previous = process.env.BLOCKCHAIN_ENABLED;
  delete process.env.BLOCKCHAIN_ENABLED;
  assert.equal(chain.config().enabled, false);
  if (previous !== undefined) process.env.BLOCKCHAIN_ENABLED = previous;
});

test("only the seven explicit operational roles can be delegated", () => {
  assert.deepEqual(chain.ROLE_NAMES, ["ADMIN_ROLE","REVIEWER_ROLE","ISSUER_ROLE","PROJECT_REGISTRAR_ROLE","VERIFIER_ROLE","MARKET_OPERATOR_ROLE","RETIREMENT_OPERATOR_ROLE"]);
  assert.equal(Object.keys(chain.ROLE_HASHES).length, 7);
  assert.equal(chain.ROLE_HASHES.DEFAULT_ADMIN_ROLE, undefined);
});

test("wallet signature verification recovers the signing address", async () => {
  const wallet = Wallet.createRandom();
  const message = "CarbonChain test challenge";
  const signature = await wallet.signMessage(message);
  assert.equal(chain.verifyWalletMessage(message, signature), wallet.address);
});

test("transaction encoders produce calldata for the intended contract methods", () => {
  const address = "0x0000000000000000000000000000000000000001";
  const reference = "0x"+"11".repeat(32);
  assert.equal(chain.iface.parseTransaction({data:chain.encodeIssuanceCap(1,10)}).name,"setProjectIssuanceCap");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeIssuance(address,1,10)}).name,"issueCredits");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeRetirement(1,2,reference)}).name,"retireCredits");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeTransfer(address,address,1,2)}).name,"safeTransferFrom");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeDelegatedTransfer(address,address,1,2)}).name,"transferCreditsFrom");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeDelegatedRetirement(address,1,2,reference)}).name,"retireCreditsFrom");
  assert.equal(chain.iface.parseTransaction({data:chain.encodeApproval(address,true)}).name,"setApprovalForAll");
});

test("project references are deterministic bytes32 hashes", () => {
  const first = chain.projectReference(42);
  assert.match(first, /^0x[0-9a-f]{64}$/);
  assert.equal(chain.projectReference(42), first);
  assert.notEqual(chain.projectReference(43), first);
  assert.throws(() => chain.projectReference(0), /valid CarbonChain project ID/);
});

test("project lifecycle encoders target registration and verification methods", () => {
  const reference = chain.projectReference(42);
  const digest = chain.hashProjectSnapshot({ projectId: 42, evidence: "sample" });
  const registration = chain.iface.parseTransaction({
    data: chain.encodeProjectRegistration(reference, "carbonchain://projects/42")
  });
  const verification = chain.iface.parseTransaction({
    data: chain.encodeProjectVerification(reference, digest)
  });
  assert.equal(registration.name, "registerProject");
  assert.equal(registration.args.projectRef, reference);
  assert.equal(verification.name, "recordProjectVerification");
  assert.equal(verification.args.projectRef, reference);
  assert.equal(verification.args.verificationHash, digest);
});

test("project snapshot hashing is deterministic and changes when reviewed evidence changes", () => {
  const snapshot = { projectId: 42, evidence: "evidence A", reviewerId: 7 };
  const digest = chain.hashProjectSnapshot(snapshot);
  assert.equal(chain.hashProjectSnapshot(snapshot), digest);
  assert.notEqual(chain.hashProjectSnapshot({ ...snapshot, evidence: "evidence B" }), digest);
});
