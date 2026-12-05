const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeRoleCall, ROLE_BY_PERMISSION } = require("../blockchain-role-sync");

const ROLE = "0x" + "a".repeat(64);
const WALLET = "0x" + "b".repeat(40);

test("maps only application permissions that correspond to contract roles", () => {
  assert.equal(ROLE_BY_PERMISSION.PROJECT_REGISTER, "PROJECT_REGISTRAR_ROLE");
  assert.equal(ROLE_BY_PERMISSION.PROJECT_VERIFY, "VERIFIER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.CREDIT_ISSUE, "ISSUER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.PROJECT_DEACTIVATE, "VERIFIER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.CREDIT_TRANSFER, undefined);
  assert.equal(ROLE_BY_PERMISSION.CREDIT_RETIRE, undefined);
  assert.equal(ROLE_BY_PERMISSION.CONTRACT_PAUSE, undefined);
});

test("encodes grantRole and revokeRole calls with the correct static ABI layout", () => {
  const grant = encodeRoleCall("GRANT", ROLE, WALLET);
  const revoke = encodeRoleCall("REVOKE", ROLE, WALLET);
  assert.equal(grant, "0x2f2ff15d" + "a".repeat(64) + "0".repeat(24) + "b".repeat(40));
  assert.equal(revoke, "0xd547741f" + "a".repeat(64) + "0".repeat(24) + "b".repeat(40));
});

test("rejects unsupported actions and malformed ABI values", () => {
  assert.throws(() => encodeRoleCall("DELETE", ROLE, WALLET), /GRANT or REVOKE/);
  assert.throws(() => encodeRoleCall("GRANT", "0x1234", WALLET), /bytes32/);
  assert.throws(() => encodeRoleCall("GRANT", ROLE, "wallet"), /wallet address/);
});
