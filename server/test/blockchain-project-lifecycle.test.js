const test = require("node:test");
const assert = require("node:assert/strict");
const { word, addressWord, bytes32, readProject, confirmLifecycleTransaction } = require("../blockchain-project-lifecycle");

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

function fakeDb(project) {
  const updates=[];
  return {
    updates,
    prepare(sql) {
      if(sql.startsWith("SELECT * FROM projects")) return { get:()=>project };
      return { run:(...args)=>updates.push({sql,args}) };
    }
  };
}

test("verification confirmation requires the exact indexed contract event", async () => {
  const oldContract=process.env.BLOCKCHAIN_CONTRACT_ADDRESS;
  const oldRpc=process.env.BLOCKCHAIN_RPC_URL;
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS="0x"+"1".repeat(40);
  process.env.BLOCKCHAIN_RPC_URL="http://localhost:8545";
  try {
    const projectRef="0x"+"2".repeat(64), verificationHash="0x"+"3".repeat(64);
    const reviewer="0x"+"4".repeat(40), topic0="0x"+"5".repeat(64);
    const db=fakeDb({id:9,status:"Pending Verification",cancelledAt:null,blockchainProjectRef:projectRef,blockchainVerificationHash:verificationHash});
    const result=await confirmLifecycleTransaction(db,{operation:"PROJECT_VERIFICATION",projectId:9,transactionHash:"0x"+"6".repeat(64),fromAddress:reviewer},{
      logs:[{address:process.env.BLOCKCHAIN_CONTRACT_ADDRESS,topics:[topic0,projectRef,verificationHash,"0x"+reviewer.slice(2).padStart(64,"0")],data:"0x"}]
    },async()=>topic0);
    assert.deepEqual(result,{verified:true});
    assert.equal(db.updates.length,1);
    assert.match(db.updates[0].sql,/status='Verified'/);
  } finally {
    if(oldContract===undefined) delete process.env.BLOCKCHAIN_CONTRACT_ADDRESS; else process.env.BLOCKCHAIN_CONTRACT_ADDRESS=oldContract;
    if(oldRpc===undefined) delete process.env.BLOCKCHAIN_RPC_URL; else process.env.BLOCKCHAIN_RPC_URL=oldRpc;
  }
});

test("issuance confirmation checks project, token, recipient, amount and unique reference", async () => {
  const oldContract=process.env.BLOCKCHAIN_CONTRACT_ADDRESS;
  const oldRpc=process.env.BLOCKCHAIN_RPC_URL;
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS="0x"+"1".repeat(40);
  process.env.BLOCKCHAIN_RPC_URL="http://localhost:8545";
  try {
    const projectRef="0x"+"2".repeat(64), issuanceRef="0x"+"3".repeat(64);
    const recipient="0x"+"4".repeat(40), topic0="0x"+"5".repeat(64);
    const amount="25", tokenId="7";
    const db=fakeDb({id:9,status:"Verified",cancelledAt:null,blockchainProjectRef:projectRef,blockchainTokenId:tokenId,blockchainIssuanceRecipient:recipient,blockchainIssuanceAmount:amount,blockchainIssuanceRef:issuanceRef});
    const data=BigInt(amount).toString(16).padStart(64,"0")+issuanceRef.slice(2);
    const result=await confirmLifecycleTransaction(db,{operation:"CREDIT_ISSUANCE",projectId:9,transactionHash:"0x"+"6".repeat(64)},{
      logs:[{address:process.env.BLOCKCHAIN_CONTRACT_ADDRESS,topics:[topic0,projectRef,"0x"+BigInt(tokenId).toString(16).padStart(64,"0"),"0x"+recipient.slice(2).padStart(64,"0")],data:"0x"+data}]
    },async()=>topic0);
    assert.equal(result.issued,true);
    assert.equal(result.amount,amount);
    assert.match(db.updates[0].sql,/status='Issued'/);
    assert.equal(db.updates[0].args[0],25);
  } finally {
    if(oldContract===undefined) delete process.env.BLOCKCHAIN_CONTRACT_ADDRESS; else process.env.BLOCKCHAIN_CONTRACT_ADDRESS=oldContract;
    if(oldRpc===undefined) delete process.env.BLOCKCHAIN_RPC_URL; else process.env.BLOCKCHAIN_RPC_URL=oldRpc;
  }
});
