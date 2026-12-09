const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeRegisterProject } = require("../blockchain-project-registration");

test("encodes registerProject(bytes32,string) using standard ABI dynamic-string layout", () => {
  const ref = "0x" + "a".repeat(64);
  const encoded = encodeRegisterProject("0x12345678", ref, "carbonchain://projects/42");
  assert.equal(encoded.slice(0,10), "0x12345678");
  assert.equal(encoded.slice(10,74), "a".repeat(64));
  assert.equal(encoded.slice(74,138), "0".repeat(62) + "40");
  const length = BigInt("0x" + encoded.slice(138,202));
  assert.equal(length, BigInt(Buffer.byteLength("carbonchain://projects/42")));
  const payload = Buffer.from(encoded.slice(202), "hex");
  assert.equal(payload.subarray(0, Number(length)).toString("utf8"), "carbonchain://projects/42");
  assert.equal(payload.length % 32, 0);
});

test("rejects malformed selector and bytes32 project reference", () => {
  assert.throws(() => encodeRegisterProject("0x1234", "0x" + "a".repeat(64), "uri"), /selector/);
  assert.throws(() => encodeRegisterProject("0x12345678", "0x1234", "uri"), /bytes32/);
});
