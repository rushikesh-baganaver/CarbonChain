const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  const configuredMaster = process.env.MASTER_ADMIN_ADDRESS;
  const masterAdmin = configuredMaster || deployer.address;

  if (!ethers.isAddress(masterAdmin) || masterAdmin === ethers.ZeroAddress) {
    throw new Error("MASTER_ADMIN_ADDRESS must be a valid non-zero wallet address.");
  }

  if (process.env.HARDHAT_NETWORK !== "localhost" && !configuredMaster) {
    throw new Error("Set MASTER_ADMIN_ADDRESS explicitly before any non-local deployment.");
  }

  const Factory = await ethers.getContractFactory("CarbonCreditToken");
  const contract = await Factory.deploy(
    masterAdmin,
    "https://carbonchain.example/api/token-metadata/{id}.json"
  );
  await contract.waitForDeployment();

  console.log("CarbonCreditToken deployed:", await contract.getAddress());
  console.log("Master Admin:", masterAdmin);
  console.log("Deployer:", deployer.address);
  console.log("Chain ID:", (await ethers.provider.getNetwork()).chainId.toString());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
