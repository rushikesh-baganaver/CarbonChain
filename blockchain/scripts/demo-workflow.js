const { ethers } = require("hardhat");

async function main() {
  const [admin, registrar, verifier, issuer, projectOwner, buyer] = await ethers.getSigners();
  const Token = await ethers.getContractFactory("CarbonCreditToken");
  const token = await Token.deploy();
  await token.waitForDeployment();

  const registrarRole = await token.PROJECT_REGISTRAR_ROLE();
  const verifierRole = await token.VERIFIER_ROLE();
  const issuerRole = await token.ISSUER_ROLE();

  await (await token.grantRole(registrarRole, registrar.address)).wait();
  await (await token.grantRole(verifierRole, verifier.address)).wait();
  await (await token.grantRole(issuerRole, issuer.address)).wait();

  const projectRef = ethers.id("CARBONCHAIN-LOCAL-DEMO-PROJECT-001");
  const verificationHash = ethers.id("CARBONCHAIN-LOCAL-DEMO-VERIFICATION-001");
  const issuanceRef = ethers.id("CARBONCHAIN-LOCAL-DEMO-ISSUANCE-001");
  const retirementRef = ethers.id("CARBONCHAIN-LOCAL-DEMO-RETIREMENT-001");
  const metadataURI = "https://example.invalid/carbonchain/demo-project-metadata.json";

  const registration = await token.connect(registrar).registerProject(projectRef, metadataURI);
  await registration.wait();

  const verification = await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
  await verification.wait();

  const issuance = await token.connect(issuer).issueCredits(projectRef, projectOwner.address, 100, issuanceRef);
  await issuance.wait();

  const transfer = await token.connect(projectOwner).safeTransferFrom(
    projectOwner.address, buyer.address, 1, 25, "0x"
  );
  await transfer.wait();

  const retirement = await token.connect(buyer).retireCredits(1, 10, retirementRef);
  await retirement.wait();

  const ownerBalance = await token.balanceOf(projectOwner.address, 1);
  const buyerBalance = await token.balanceOf(buyer.address, 1);
  const project = await token.getProject(projectRef);

  if (ownerBalance !== 75n || buyerBalance !== 15n || !project.verified || !project.active) {
    throw new Error("Local demo state did not match expected balances.");
  }

  console.log("\nCarbonChain local blockchain workflow completed");
  console.log("Network: ephemeral Hardhat in-memory network");
  console.log("Contract:", await token.getAddress());
  console.log("Project token ID:", project.tokenId.toString());
  console.log("Issued: 100 credits");
  console.log("Transferred: 25 credits");
  console.log("Retired: 10 credits");
  console.log("Project owner's remaining balance:", ownerBalance.toString());
  console.log("Buyer's remaining balance:", buyerBalance.toString());
  console.log("\nTransaction hashes:");
  console.log("Registration:", registration.hash);
  console.log("Verification:", verification.hash);
  console.log("Issuance:", issuance.hash);
  console.log("Transfer:", transfer.hash);
  console.log("Retirement:", retirement.hash);
  console.log("\nNote: this demo chain is temporary. Its state disappears when the process exits.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
