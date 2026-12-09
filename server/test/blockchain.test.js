const test = require("node:test");
const assert = require("node:assert/strict");
const { getBlockchainStatus } = require("../blockchain");

const originalEnv = { ...process.env };
const originalFetch = global.fetch;

function configure(values = {}) {
  for (const key of ["BLOCKCHAIN_ENABLED", "BLOCKCHAIN_RPC_URL", "BLOCKCHAIN_CHAIN_ID", "BLOCKCHAIN_CONTRACT_ADDRESS"]) {
    delete process.env[key];
  }
  Object.assign(process.env, values);
}

function mockRpc(handler) {
  const calls = [];
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request);
    const result = handler(request);
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: "2.0", id: request.id, result })
    };
  };
  return calls;
}

test.after(() => {
  for (const key of ["BLOCKCHAIN_ENABLED", "BLOCKCHAIN_RPC_URL", "BLOCKCHAIN_CHAIN_ID", "BLOCKCHAIN_CONTRACT_ADDRESS"]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  global.fetch = originalFetch;
});

test("disabled integration does not make RPC requests", async () => {
  configure({ BLOCKCHAIN_ENABLED: "false" });
  const calls = mockRpc(() => "0x1");
  const status = await getBlockchainStatus();
  assert.equal(status.enabled, false);
  assert.equal(status.connected, false);
  assert.equal(calls.length, 0);
});

test("enabled integration reports missing RPC configuration", async () => {
  configure({ BLOCKCHAIN_ENABLED: "true" });
  mockRpc(() => "0x1");
  const status = await getBlockchainStatus();
  assert.match(status.message, /BLOCKCHAIN_RPC_URL/);
  assert.equal(status.connected, false);
});

test("rejects non-HTTP RPC URLs", async () => {
  configure({ BLOCKCHAIN_ENABLED: "true", BLOCKCHAIN_RPC_URL: "file:///tmp/rpc" });
  const status = await getBlockchainStatus();
  assert.match(status.message, /HTTP or HTTPS/);
  assert.equal(status.connected, false);
});

test("reports network and block details for a valid RPC", async () => {
  configure({
    BLOCKCHAIN_ENABLED: "true",
    BLOCKCHAIN_RPC_URL: "http://127.0.0.1:8545",
    BLOCKCHAIN_CHAIN_ID: "31337"
  });
  const calls = mockRpc(({ method }) => method === "eth_chainId" ? "0x7a69" : "0x2a");
  const status = await getBlockchainStatus();
  assert.equal(status.connected, true);
  assert.equal(status.network, "hardhat-local");
  assert.equal(status.chainId, 31337);
  assert.equal(status.blockNumber, 42);
  assert.equal(status.writesEnabled, false);
  assert.deepEqual(calls.map(call => call.method).sort(), ["eth_blockNumber", "eth_chainId"]);
});

test("detects a configured contract with deployed bytecode", async () => {
  configure({
    BLOCKCHAIN_ENABLED: "true",
    BLOCKCHAIN_RPC_URL: "https://rpc.example.test",
    BLOCKCHAIN_CONTRACT_ADDRESS: "0x0000000000000000000000000000000000000001"
  });
  const calls = mockRpc(({ method }) => {
    if (method === "eth_chainId") return "0xaa36a7";
    if (method === "eth_blockNumber") return "0x10";
    return "0x60016000";
  });
  const status = await getBlockchainStatus();
  assert.equal(status.connected, true);
  assert.equal(status.network, "sepolia");
  assert.equal(status.contractConfigured, true);
  assert.equal(status.contractDeployed, true);
  assert.equal(status.writesEnabled, true);
  assert.match(status.message, /MetaMask transaction preparation is enabled/);
  assert.equal(calls.length, 3);
});

test("rejects an unexpected chain ID", async () => {
  configure({
    BLOCKCHAIN_ENABLED: "true",
    BLOCKCHAIN_RPC_URL: "https://rpc.example.test",
    BLOCKCHAIN_CHAIN_ID: "11155111"
  });
  mockRpc(({ method }) => method === "eth_chainId" ? "0x1" : "0x10");
  const status = await getBlockchainStatus();
  assert.equal(status.connected, false);
  assert.match(status.message, /expects 11155111/);
});

test("does not report a connection when RPC returns malformed quantities", async () => {
  configure({ BLOCKCHAIN_ENABLED: "true", BLOCKCHAIN_RPC_URL: "https://rpc.example.test" });
  mockRpc(({ method }) => method === "eth_chainId" ? "not-hex" : "0x10");
  const status = await getBlockchainStatus();
  assert.equal(status.connected, false);
  assert.match(status.message, /invalid chain ID or block number/);
});

test("detects a configured address without deployed bytecode", async () => {
  configure({
    BLOCKCHAIN_ENABLED: "true",
    BLOCKCHAIN_RPC_URL: "https://rpc.example.test",
    BLOCKCHAIN_CONTRACT_ADDRESS: "0x0000000000000000000000000000000000000001"
  });
  mockRpc(({ method }) => method === "eth_chainId" ? "0xaa36a7" : method === "eth_blockNumber" ? "0x10" : "0x");
  const status = await getBlockchainStatus();
  assert.equal(status.connected, true);
  assert.equal(status.contractConfigured, true);
  assert.equal(status.contractDeployed, false);
  assert.match(status.message, /no contract bytecode/);
});
