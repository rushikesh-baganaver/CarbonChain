const test = require("node:test");
const assert = require("node:assert/strict");
const { word, addressWord, bytes32, readProject } = require("../blockchain-project-lifecycle");

test("ABI word helpers validate and pad values", () => {
  assert.equal(word("2"), "0".repeat(63)+"2");
  assert.equal(addressWord("0x"+"a".repeat(40)), "0".repeat(24)+"a".repeat(40));
  assert.equal(bytes32("0x"+"b".repeat(64)), "0x"+"b".repeat(64));
  assert.throws(() => word("0xzz"), /ABI word/);
  assert.throws(() => addressWord("0x1234"), /EVM address/);
  assert.throws(() => bytes32("0x1234"), /bytes32/);
});

test("readProject decodes the fixed Solidity Project fields", async () => {
  const contract="0x"+"1".repeat(40);
  const ref="0x"+"2".repeat(64);
  const words=[
    (7n).toString(16).padStart(64,"0"),
    (1n).toString(16).padStart(64,"0"),
    (1n).toString(16).padStart(64,"0"),
    (1n).toString(16).padStart(64,"0"),
    "3".repeat(64),
    (192n).toString(16).padStart(64,"0"),
    (4n).toString(16).padStart(64,"0"),
    "74657374".padEnd(64,"0")
  ];
  const calls=[];
  const request=async (_url,method,params)=>{
    calls.push(method);
    if(method==="web3_sha3") return "0x"+"a".repeat(64);
    if(method==="eth_call") return "0x"+words.join("");
    throw new Error("Unexpected RPC method");
  };
  const project=await readProject(contract,ref,request);
  assert.equal(project.tokenId,7n);
  assert.equal(project.registered,true);
  assert.equal(project.verified,true);
  assert.equal(project.active,true);
  assert.equal(project.verificationHash,"0x"+"3".repeat(64));
  assert.deepEqual(calls,["web3_sha3","eth_call"]);
});
