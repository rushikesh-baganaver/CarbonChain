require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const { PRIVATE_KEY, RPC_URL } = process.env;

/** Never put a real private key in this file or commit it to Git. */
module.exports = {
  solidity: {
    version: "0.8.26",
    settings: { optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun" }
  },
  networks: {
    localhost: { url: "http://127.0.0.1:8545" },
    ...(RPC_URL && PRIVATE_KEY ? {
      testnet: {
        url: RPC_URL,
        accounts: [PRIVATE_KEY],
        chainId: Number(process.env.CHAIN_ID || 0)
      }
    } : {})
  }
};
