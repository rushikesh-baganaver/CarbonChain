const test = require("node:test");
const assert = require("node:assert/strict");
const { proveOrphanedTransaction } = require("../blockchain-operation-orphan-proof");

const TX="0x"+"aa".repeat(32), BLOCK="0x"+"bb".repeat(32);
const operation={txHash:TX,blockNumber:10};
function provider(overrides={}) {
  return {
    async getNetwork(){return {chainId:31337n};},
    async getBlockNumber(){return 80;},
    async getBlock(number,full){
      if(number===80)return {number,hash:BLOCK,transactions:[]};
      return {number,hash:"0x"+Number(number).toString(16).padStart(64,"0"),transactions:[]};
    },
    async getTransaction(){return null;},
    async getTransactionReceipt(){return null;},
    ...overrides
  };
}
const options={chainId:31337,contractAddress:"0x"+"cc".repeat(20),ancestorBlock:20,finalityDepth:12,maxScanBlocks:100};

test("proves absence only after scanning finalized canonical blocks and rechecking the head",async()=>{
 const result=await proveOrphanedTransaction(provider(),operation,options);
 assert.equal(result.classification,"ORPHANED_PROVEN");
 assert.equal(result.scannedFromBlock,21);
 assert.equal(result.scannedThroughBlock,68);
 assert.equal(result.safeToRecover,true);
});

test("refuses when transaction remains pending or receipt is present",async()=>{
 const pending=await proveOrphanedTransaction(provider({async getTransaction(){return {hash:TX};}}),operation,options);
 assert.equal(pending.classification,"PENDING_OR_UNMINED");
 const receipt=await proveOrphanedTransaction(provider({async getTransactionReceipt(){return {transactionHash:TX};}}),operation,options);
 assert.equal(receipt.classification,"CANONICAL_RECEIPT_PRESENT");
});

test("refuses when transaction appears in any canonical block",async()=>{
 const p=provider({async getBlock(number,full){
   if(number===80)return {number,hash:BLOCK,transactions:[]};
   return {number,hash:"0x"+Number(number).toString(16).padStart(64,"0"),
     transactions:number===45?[{hash:TX}]:[]};
 }});
 const result=await proveOrphanedTransaction(p,operation,options);
 assert.equal(result.classification,"CANONICAL_TRANSACTION_FOUND");
 assert.equal(result.safeToRecover,false);
});

test("refuses insufficient finality, excessive scan and a changing canonical head",async()=>{
 await assert.rejects(()=>proveOrphanedTransaction(provider(),operation,{...options,finalityDepth:75}),/finality depth/);
 await assert.rejects(()=>proveOrphanedTransaction(provider(),operation,{...options,maxScanBlocks:10}),/scan exceeds/);
 let calls=0;
 const changing=provider({async getBlock(number,full){
   if(number===80)return {number,hash:++calls===1?BLOCK:"0x"+"dd".repeat(32),transactions:[]};
   return {number,hash:"0x"+Number(number).toString(16).padStart(64,"0"),transactions:[]};
 }});
 await assert.rejects(()=>proveOrphanedTransaction(changing,operation,options),/head changed/);
});

test("refuses a provider connected to another chain",async()=>{
 await assert.rejects(()=>proveOrphanedTransaction(provider({async getNetwork(){return {chainId:1n};}}),operation,options),/wrong chain/);
});
