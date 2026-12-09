const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CarbonCreditToken", function () {
  async function deployFixture() {
    const [admin, registrar, verifier, issuer, seller, buyer] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("CarbonCreditToken");
    const token = await Token.deploy();

    const registrarRole = await token.PROJECT_REGISTRAR_ROLE();
    const verifierRole = await token.VERIFIER_ROLE();
    const issuerRole = await token.ISSUER_ROLE();

    await token.grantRole(registrarRole, registrar.address);
    await token.grantRole(verifierRole, verifier.address);
    await token.grantRole(issuerRole, issuer.address);

    return { token, admin, registrar, verifier, issuer, seller, buyer };
  }

  const projectRef = ethers.id("CARBONCHAIN-PROJECT-001");
  const verificationHash = ethers.id("VERIFICATION-RECORD-001");
  const issuanceRef = ethers.id("ISSUANCE-RECORD-001");
  const retirementRef = ethers.id("RETIREMENT-RECORD-001");
  const metadataURI = "ipfs://bafybeigdyr-project-metadata";

  it("grants only the deployer the initial administrator role", async function () {
    const { token, admin, registrar } = await deployFixture();
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), registrar.address)).to.equal(false);
  });

  it("allows only the Master Admin root to pause and unpause token operations", async function () {
    const { token, admin, registrar, seller } = await deployFixture();
    await expect(token.connect(registrar).pause()).to.be.reverted;
    await token.connect(admin).pause();
    expect(await token.paused()).to.equal(true);
    await expect(token.connect(registrar).registerProject(projectRef, metadataURI)).to.be.reverted;
    await token.connect(admin).unpause();
    expect(await token.paused()).to.equal(false);
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    expect((await token.getProject(projectRef)).registered).to.equal(true);
    await expect(token.connect(seller).unpause()).to.be.reverted;
  });

  it("lets only Master Admin grant and revoke delegated operational roles", async function () {
    const { token, admin, registrar, seller } = await deployFixture();
    const verifierRole = await token.VERIFIER_ROLE();
    await expect(token.connect(registrar).grantRole(verifierRole, seller.address)).to.be.reverted;
    await token.connect(admin).grantRole(verifierRole, seller.address);
    expect(await token.hasRole(verifierRole, seller.address)).to.equal(true);
    await token.connect(admin).revokeRole(verifierRole, seller.address);
    expect(await token.hasRole(verifierRole, seller.address)).to.equal(false);
  });

  it("prevents creating a second Master Admin through generic role grants", async function () {
    const { token, admin, seller } = await deployFixture();
    await expect(token.connect(admin).grantRole(await token.DEFAULT_ADMIN_ROLE(), seller.address))
      .to.be.revertedWithCustomError(token, "MasterAdminTransferRequired");
    await expect(token.connect(admin).revokeRole(await token.DEFAULT_ADMIN_ROLE(), admin.address))
      .to.be.revertedWithCustomError(token, "MasterAdminTransferRequired");
    await expect(token.connect(admin).renounceRole(await token.DEFAULT_ADMIN_ROLE(), admin.address))
      .to.be.revertedWithCustomError(token, "MasterAdminTransferRequired");
    expect(await token.hasRole(await token.MASTER_ADMIN_ROLE(), admin.address)).to.equal(true);
    expect(await token.hasRole(await token.MASTER_ADMIN_ROLE(), seller.address)).to.equal(false);
  });

  it("requires a two-step Master Admin root handoff", async function () {
    const { token, admin, seller, buyer } = await deployFixture();
    await expect(token.connect(seller).proposeMasterAdmin(buyer.address)).to.be.reverted;
    await token.connect(admin).proposeMasterAdmin(seller.address);
    expect(await token.pendingMasterAdmin()).to.equal(seller.address);
    await expect(token.connect(buyer).acceptMasterAdmin()).to.be.revertedWithCustomError(token, "InvalidMasterAdmin");
    await token.connect(seller).acceptMasterAdmin();
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), seller.address)).to.equal(true);
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(false);
    await expect(token.connect(admin).pause()).to.be.reverted;
    await token.connect(seller).pause();
  });

  it("registers a project and assigns a unique token ID", async function () {
    const { token, registrar } = await deployFixture();
    await expect(token.connect(registrar).registerProject(projectRef, metadataURI))
      .to.emit(token, "ProjectRegistered")
      .withArgs(projectRef, 1, metadataURI);

    const project = await token.getProject(projectRef);
    expect(project.tokenId).to.equal(1);
    expect(project.registered).to.equal(true);
    expect(project.verified).to.equal(false);
    expect(await token.uri(1)).to.equal(metadataURI);
  });

  it("prevents duplicate project registration", async function () {
    const { token, registrar } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await expect(token.connect(registrar).registerProject(projectRef, metadataURI))
      .to.be.revertedWithCustomError(token, "ProjectAlreadyRegistered");
  });

  it("prevents unauthorized verification and issuance before verification", async function () {
    const { token, registrar, issuer, seller, buyer } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);

    await expect(token.connect(registrar).recordProjectVerification(projectRef, verificationHash))
      .to.be.reverted;

    await expect(token.connect(issuer).issueCredits(projectRef, seller.address, 100, issuanceRef))
      .to.be.revertedWithCustomError(token, "ProjectNotVerified");
  });

  it("prevents replacing a project's first on-chain verification record", async function () {
    const { token, registrar, verifier } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await expect(token.connect(verifier).recordProjectVerification(projectRef, ethers.id("SECOND-VERIFICATION")))
      .to.be.revertedWithCustomError(token, "ProjectAlreadyVerified");
    expect((await token.getProject(projectRef)).verificationHash).to.equal(verificationHash);
  });

  it("issues only verified credits and prevents replayed issuance references", async function () {
    const { token, registrar, verifier, issuer, seller } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);

    await expect(token.connect(issuer).issueCredits(projectRef, seller.address, 100, issuanceRef))
      .to.emit(token, "CreditsIssued")
      .withArgs(projectRef, 1, seller.address, 100, issuanceRef);

    expect(await token.balanceOf(seller.address, 1)).to.equal(100);
    await expect(token.connect(issuer).issueCredits(projectRef, seller.address, 100, issuanceRef))
      .to.be.revertedWithCustomError(token, "ReferenceAlreadyUsed");
  });

  it("allows holders to transfer credits", async function () {
    const { token, registrar, verifier, issuer, seller, buyer } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await token.connect(issuer).issueCredits(projectRef, seller.address, 100, issuanceRef);

    await token.connect(seller).safeTransferFrom(seller.address, buyer.address, 1, 25, "0x");
    expect(await token.balanceOf(seller.address, 1)).to.equal(75);
    expect(await token.balanceOf(buyer.address, 1)).to.equal(25);
  });

  it("permanently retires a holder's credits by burning them", async function () {
    const { token, registrar, verifier, issuer, seller } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await token.connect(issuer).issueCredits(projectRef, seller.address, 100, issuanceRef);

    await expect(token.connect(seller).retireCredits(1, 30, retirementRef))
      .to.emit(token, "CreditsRetired")
      .withArgs(projectRef, 1, seller.address, 30, retirementRef);

    expect(await token.balanceOf(seller.address, 1)).to.equal(70);
    await expect(token.connect(seller).retireCredits(1, 30, retirementRef))
      .to.be.revertedWithCustomError(token, "ReferenceAlreadyUsed");
  });

  it("prevents issuing more credits after a project is deactivated", async function () {
    const { token, registrar, verifier, issuer, seller } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await token.connect(verifier).setProjectActive(projectRef, false);

    await expect(token.connect(issuer).issueCredits(projectRef, seller.address, 1, issuanceRef))
      .to.be.revertedWithCustomError(token, "ProjectInactive");
  });
  it("prevents accounts without the registrar role from registering projects", async function () {
    const { token, seller } = await deployFixture();
    await expect(token.connect(seller).registerProject(projectRef, metadataURI)).to.be.reverted;
  });

  it("prevents a holder from retiring more credits than they own", async function () {
    const { token, registrar, verifier, issuer, seller } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await token.connect(issuer).issueCredits(projectRef, seller.address, 20, issuanceRef);

    await expect(token.connect(seller).retireCredits(1, 21, retirementRef)).to.be.reverted;
    expect(await token.balanceOf(seller.address, 1)).to.equal(20);
  });

  it("allows holders to retire credits even after a project is deactivated", async function () {
    const { token, registrar, verifier, issuer, seller } = await deployFixture();
    await token.connect(registrar).registerProject(projectRef, metadataURI);
    await token.connect(verifier).recordProjectVerification(projectRef, verificationHash);
    await token.connect(issuer).issueCredits(projectRef, seller.address, 20, issuanceRef);
    await token.connect(verifier).setProjectActive(projectRef, false);

    await expect(token.connect(seller).retireCredits(1, 5, retirementRef))
      .to.emit(token, "CreditsRetired")
      .withArgs(projectRef, 1, seller.address, 5, retirementRef);
    expect(await token.balanceOf(seller.address, 1)).to.equal(15);
  });

});
