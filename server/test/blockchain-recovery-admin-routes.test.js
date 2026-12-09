const test = require("node:test");
const assert = require("node:assert/strict");
const { validateOperationIds, digest, approvalMessage, assertRootMasterAdmin } = require("../blockchain-recovery-admin-routes");

test("recovery approval accepts only unique bounded positive operation IDs", () => {
  assert.deepEqual(validateOperationIds([1, "2", 3]), [1, 2, 3]);
  assert.throws(() => validateOperationIds([]), /between 1 and 100/);
  assert.throws(() => validateOperationIds([1, 1]), /unique positive integers/);
  assert.throws(() => validateOperationIds([0]), /unique positive integers/);
  assert.throws(() => validateOperationIds(Array.from({ length: 101 }, (_, index) => index + 1)), /between 1 and 100/);
});

test("recovery plan digest is stable across object key ordering", () => {
  assert.equal(digest({ b: 2, a: { y: 1, x: 0 } }), digest({ a: { x: 0, y: 1 }, b: 2 }));
  assert.notEqual(digest({ operationIds: [1, 2] }), digest({ operationIds: [2, 1] }));
});

test("recovery approval requires the immutable Master Admin root wallet", () => {
  const db = {
    prepare(sql) {
      return { get: id => sql.includes("FROM users") ? { id, role: "master_admin" } :
        { address: "0x2222222222222222222222222222222222222222" } };
    }
  };
  assert.ok(assertRootMasterAdmin(db, 7, { masterAdmin: "0x2222222222222222222222222222222222222222" }));
  assert.throws(() => assertRootMasterAdmin(db, 7, { masterAdmin: "0x3333333333333333333333333333333333333333" }), /verified immutable Master Admin root wallet/);
});

test("root-wallet approval message binds the exact recovery plan and operation set", () => {
  const message = approvalMessage({
    id: "approval-1", planDigest: "abc123", chainId: 31337,
    contractAddress: "0x2222222222222222222222222222222222222222",
    ancestorBlock: 100, operationIds: [4, 8]
  });
  assert.match(message, /Approval ID: approval-1/);
  assert.match(message, /Plan SHA-256: abc123/);
  assert.match(message, /Operation IDs: 4,8/);
  assert.equal(message.split("\n").length, 8);
});
