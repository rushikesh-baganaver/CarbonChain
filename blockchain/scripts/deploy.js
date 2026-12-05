const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  const Token = await ethers.getContractFactory("CarbonCreditToken");
  const token = await Token.deploy();
  await token.waitForDeployment();

  const address = await token.getAddress();
  console.log("CarbonCreditToken deployed");
  console.log("Network:", (await ethers.provider.getNetwork()).name);
  console.log("Deployer / initial DEFAULT_ADMIN_ROLE:", deployer.address);
  console.log("Contract address:", address);
  console.log("");
  console.log("Next: grant PROJECT_REGISTRAR_ROLE, VERIFIER_ROLE and ISSUER_ROLE");
  console.log("only to the approved application/service wallets. Keep admin keys secure.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
