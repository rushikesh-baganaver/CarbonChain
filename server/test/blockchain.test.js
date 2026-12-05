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

test("only the five explicit operational roles can be delegated", () => {
  assert.deepEqual(chain.ROLE_NAMES, ["ADMIN_ROLE","REVIEWER_ROLE","ISSUER_ROLE","MARKET_OPERATOR_ROLE","RETIREMENT_OPERATOR_ROLE"]);
  assert.equal(Object.keys(chain.ROLE_HASHES).length, 5);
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
