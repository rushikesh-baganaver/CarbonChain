const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const indexer = require("../blockchain-indexer");

function fixture() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE portfolio(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,tokenId TEXT,creditsOwned REAL,totalSpent REAL);
    CREATE TABLE blockchain_wallets(userId INTEGER,address TEXT);
    CREATE TABLE carbon_credits(tokenId TEXT,onchainTokenId TEXT,chainId INTEGER,contractAddress TEXT);
    CREATE TABLE blockchain_operations(id INTEGER PRIMARY KEY,txHash TEXT,status TEXT);
  `);
  indexer.ensureSchema(db);
  db.prepare("INSERT INTO blockchain_wallets(userId,address) VALUES(1,?),(2,?)")
    .run("0x0000000000000000000000000000000000000001","0x0000000000000000000000000000000000000002");
  db.prepare("INSERT INTO carbon_credits(tokenId,onchainTokenId,chainId,contractAddress) VALUES('CC-1','7',31337,?)")
    .run("0x0000000000000000000000000000000000000009");
  db.prepare("INSERT INTO portfolio(userId,tokenId,creditsOwned,totalSpent) VALUES(1,'CC-1',20,0)")
    .run();
  return db;
}

test("external wallet transfer reconciles known holders exactly once", () => {
  const db=fixture();
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const item={txHash:"0x"+"ab".repeat(32),logIndex:4,itemIndex:0,eventName:"TransferSingle",
    blockNumber:10,blockHash:"0x"+"cd".repeat(32),tokenId:"7",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"6"};
  assert.equal(indexer.applyTransfer(db,ctx,item),"APPLIED");
  assert.equal(indexer.applyTransfer(db,ctx,item),"DUPLICATE");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,14);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='CC-1'").get().creditsOwned,6);
  db.close();
});

test("unlinked, mint and burn events are quarantined for review", () => {
  const db=fixture();
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const base={txHash:"0x"+"ef".repeat(32),logIndex:1,itemIndex:0,eventName:"TransferSingle",
    blockNumber:11,blockHash:"0x"+"12".repeat(32),tokenId:"7",amount:"2",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000003"};
  assert.equal(indexer.applyTransfer(db,ctx,base),"REVIEW_REQUIRED");
  assert.equal(indexer.applyTransfer(db,ctx,{...base,txHash:"0x"+"34".repeat(32),fromAddress:"0x0000000000000000000000000000000000000000"}),"REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_indexer_events WHERE status='REVIEW_REQUIRED'").get().n,2);
  db.close();
});

test("confirmed CarbonChain operations are not double-applied", () => {
  const db=fixture();
  const txHash="0x"+"56".repeat(32);
  db.prepare("INSERT INTO blockchain_operations(txHash,status) VALUES(?,'CONFIRMED')").run(txHash);
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const item={txHash,logIndex:0,itemIndex:0,eventName:"TransferSingle",blockNumber:12,blockHash:"0x"+"78".repeat(32),
    tokenId:"7",fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"5"};
  assert.equal(indexer.applyTransfer(db,ctx,item),"APP_MANAGED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,20);
  db.close();
});
