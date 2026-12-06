const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CarbonCreditToken", function () {
  async function deployFixture() {
    const [master, admin, reviewer, issuer, marketOperator, retireOperator, alice, bob, stranger] =
      await ethers.getSigners();
    const Factory = await ethers.getContractFactory("CarbonCreditToken");
    const token = await Factory.deploy(master.address, "https://carbonchain.example/metadata/{id}.json");
    await token.waitForDeployment();
    return { token, master, admin, reviewer, issuer, marketOperator, retireOperator, alice, bob, stranger };
  }

  async function registerProject(token, master, registrar, suffix = "project") {
    await token.connect(master).setOperationalRole(registrar.address, await token.PROJECT_REGISTRAR_ROLE(), true);
    const projectRef = ethers.id("CarbonChain:" + suffix);
    const metadataURI = "carbonchain://projects/" + suffix;
    const tx = await token.connect(registrar).registerProject(projectRef, metadataURI);
    const receipt = await tx.wait();
    const event = receipt.logs
      .map((log) => { try { return token.interface.parseLog(log); } catch { return null; } })
      .find((parsed) => parsed && parsed.name === "ProjectRegistered");
    return { projectRef, metadataURI, tokenId: event.args.tokenId };
  }

  async function verifyProject(token, master, reviewer, projectRef, suffix = "project") {
    await token.connect(master).setOperationalRole(reviewer.address, await token.VERIFIER_ROLE(), true);
    const verificationHash = ethers.id("CarbonChain:verification:" + suffix);
    await token.connect(reviewer).recordProjectVerification(projectRef, verificationHash);
    return verificationHash;
  }

  async function registerVerified(token, master, reviewer, suffix = "project") {
    const project = await registerProject(token, master, reviewer, suffix);
    const verificationHash = await verifyProject(token, master, reviewer, project.projectRef, suffix);
    return { ...project, verificationHash };
  }

  async function issue(token, master, reviewer, issuer, recipient, suffix = "project", amount = 25) {
    const project = await registerVerified(token, master, reviewer, suffix);
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(project.tokenId, amount);
    await token.connect(issuer).issueCredits(recipient.address, project.tokenId, amount);
    return project;
  }

  it("installs exactly one immutable Master Admin root", async function () {
    const { token, master, stranger } = await deployFixture();
    expect(await token.masterAdmin()).to.equal(master.address);
    expect(await token.hasRole(await token.MASTER_ADMIN_ROLE(), master.address)).to.equal(true);
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), master.address)).to.equal(true);
    await expect(token.connect(stranger).setOperationalRole(stranger.address, await token.ISSUER_ROLE(), true))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(master).renounceRole(await token.MASTER_ADMIN_ROLE(), master.address))
      .to.be.revertedWithCustomError(token, "MasterAdminIsImmutable");
  });

  it("lets only Master Admin delegate and instantly revoke every operational role", async function () {
    const { token, master, reviewer, issuer, alice } = await deployFixture();
    for (const role of [
      await token.ADMIN_ROLE(), await token.REVIEWER_ROLE(), await token.ISSUER_ROLE(),
      await token.PROJECT_REGISTRAR_ROLE(), await token.VERIFIER_ROLE(),
      await token.MARKET_OPERATOR_ROLE(), await token.RETIREMENT_OPERATOR_ROLE()
    ]) {
      await token.connect(master).setOperationalRole(reviewer.address, role, true);
      expect(await token.hasRole(role, reviewer.address)).to.equal(true);
      await token.connect(master).setOperationalRole(reviewer.address, role, false);
      expect(await token.hasRole(role, reviewer.address)).to.equal(false);
    }
    await expect(token.connect(issuer).issueCredits(alice.address, 1, 10))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });

  it("prevents delegated Admins and Reviewers from granting or revoking roles", async function () {
    const { token, master, admin, reviewer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(admin.address, await token.ADMIN_ROLE(), true);
    await token.connect(master).setOperationalRole(reviewer.address, await token.REVIEWER_ROLE(), true);
    await expect(token.connect(admin).setOperationalRole(alice.address, await token.ISSUER_ROLE(), true))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(reviewer).setOperationalRole(alice.address, await token.ISSUER_ROLE(), true))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
  });

  it("allows the Master Admin root to perform project lifecycle operations directly", async function () {
    const { token, master, alice } = await deployFixture();
    const projectRef = ethers.id("CarbonChain:root-managed-project");
    await expect(token.connect(master).registerProject(projectRef, "carbonchain://projects/root-managed"))
      .to.emit(token, "ProjectRegistered");
    await token.connect(master).recordProjectVerification(projectRef, ethers.id("root-reviewed-snapshot"));
    const project = await token.getProject(projectRef);
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 7);
    await token.connect(master).issueCredits(alice.address, project.tokenId, 7);
    expect(await token.balanceOf(alice.address, project.tokenId)).to.equal(7);
  });

  it("allows only a delegated registrar to register unique projects and allocates token IDs", async function () {
    const { token, master, reviewer, stranger } = await deployFixture();
    const project = await registerProject(token, master, reviewer, "solar-001");
    expect(project.tokenId).to.equal(1n);
    await expect(token.connect(stranger).registerProject(ethers.id("unauthorized"), "carbonchain://x"))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(reviewer).registerProject(project.projectRef, "carbonchain://duplicate"))
      .to.be.revertedWithCustomError(token, "ProjectAlreadyRegistered");
    const stored = await token.getProject(project.projectRef);
    expect(stored.tokenId).to.equal(project.tokenId);
    expect(stored.registered).to.equal(true);
    expect(stored.verified).to.equal(false);
    expect(stored.metadataURI).to.equal(project.metadataURI);
    expect(await token.projectRefByTokenId(project.tokenId)).to.equal(project.projectRef);
  });

  it("requires delegated human verification and prevents overwriting the verification digest", async function () {
    const { token, master, reviewer, stranger } = await deployFixture();
    const project = await registerProject(token, master, reviewer, "wind-001");
    const digest = ethers.id("verified-evidence-snapshot");
    await expect(token.connect(stranger).recordProjectVerification(project.projectRef, digest))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await token.connect(master).setOperationalRole(reviewer.address, await token.VERIFIER_ROLE(), true);
    await expect(token.connect(reviewer).recordProjectVerification(ethers.id("missing"), digest))
      .to.be.revertedWithCustomError(token, "ProjectNotRegistered");
    await expect(token.connect(reviewer).recordProjectVerification(project.projectRef, ethers.ZeroHash))
      .to.be.revertedWithCustomError(token, "InvalidVerificationHash");
    await expect(token.connect(reviewer).recordProjectVerification(project.projectRef, digest))
      .to.emit(token, "ProjectVerificationRecorded")
      .withArgs(project.projectRef, project.tokenId, digest, reviewer.address);
    await expect(token.connect(reviewer).recordProjectVerification(project.projectRef, ethers.id("replacement")))
      .to.be.revertedWithCustomError(token, "ProjectAlreadyVerified");
    const stored = await token.getProject(project.projectRef);
    expect(stored.verified).to.equal(true);
    expect(stored.verificationHash).to.equal(digest);
  });

  it("requires registration and verification before the Master Admin can set an issuance cap", async function () {
    const { token, master, reviewer } = await deployFixture();
    const project = await registerProject(token, master, reviewer, "not-yet-verified");
    await expect(token.connect(master).setProjectIssuanceCap(project.tokenId, 10))
      .to.be.revertedWithCustomError(token, "ProjectNotVerified");
    await verifyProject(token, master, reviewer, project.projectRef, "not-yet-verified");
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 10);
    expect(await token.issuanceCap(project.tokenId)).to.equal(10);
  });

  it("allows a delegated issuer to mint exactly the Master Admin-approved cap once", async function () {
    const { token, master, reviewer, issuer, alice } = await deployFixture();
    const project = await registerVerified(token, master, reviewer, "issue-once");
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 25);
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 24))
      .to.be.revertedWithCustomError(token, "IssuanceAmountMustMatchCap");
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 25))
      .to.emit(token, "CreditsIssued").withArgs(alice.address, project.tokenId, 25, issuer.address);
    expect(await token.balanceOf(alice.address, project.tokenId)).to.equal(25);
    expect(await token["totalSupply(uint256)"](project.tokenId)).to.equal(25);
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 25))
      .to.be.revertedWithCustomError(token, "ProjectTokenAlreadyIssued");
  });

  it("blocks issuance for unregistered, unverified or inactive projects", async function () {
    const { token, master, reviewer, issuer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await expect(token.connect(issuer).issueCredits(alice.address, 99, 5))
      .to.be.revertedWithCustomError(token, "ProjectNotRegistered");
    const project = await registerProject(token, master, reviewer, "inactive-project");
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 5))
      .to.be.revertedWithCustomError(token, "ProjectNotVerified");
    await verifyProject(token, master, reviewer, project.projectRef, "inactive-project");
    await token.connect(reviewer).setProjectStatus(project.projectRef, false);
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 5).catch(() => {});
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 5))
      .to.be.revertedWithCustomError(token, "ProjectInactive");
  });

  it("supports normal wallet-to-wallet ERC-1155 transfers", async function () {
    const { token, master, reviewer, issuer, alice, bob } = await deployFixture();
    const project = await issue(token, master, reviewer, issuer, alice, "direct-transfer", 25);
    await token.connect(alice).safeTransferFrom(alice.address, bob.address, project.tokenId, 8, "0x");
    expect(await token.balanceOf(alice.address, project.tokenId)).to.equal(17);
    expect(await token.balanceOf(bob.address, project.tokenId)).to.equal(8);
  });

  it("allows delegated market transfers only after holder approval and blocks revoked operators", async function () {
    const { token, master, reviewer, issuer, marketOperator, alice, bob } = await deployFixture();
    const project = await issue(token, master, reviewer, issuer, alice, "market-transfer", 25);
    await token.connect(master).setOperationalRole(marketOperator.address, await token.MARKET_OPERATOR_ROLE(), true);
    await expect(token.connect(marketOperator).transferCreditsFrom(alice.address, bob.address, project.tokenId, 4))
      .to.be.revertedWith("Holder approval required");
    await token.connect(alice).setApprovalForAll(marketOperator.address, true);
    await expect(token.connect(marketOperator).transferCreditsFrom(alice.address, bob.address, project.tokenId, 4))
      .to.emit(token, "TransferSingle");
    await token.connect(master).setOperationalRole(marketOperator.address, await token.MARKET_OPERATOR_ROLE(), false);
    await expect(token.connect(marketOperator).safeTransferFrom(alice.address, bob.address, project.tokenId, 1, "0x"))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, project.tokenId, 1, "0x"))
      .not.to.be.reverted;
  });

  it("burns credits on retirement and prevents duplicate retirement references", async function () {
    const { token, master, reviewer, issuer, alice } = await deployFixture();
    const project = await issue(token, master, reviewer, issuer, alice, "retirement", 25);
    const reference = ethers.id("CC-RET-0001");
    await expect(token.connect(alice).retireCredits(project.tokenId, 5, reference))
      .to.emit(token, "CreditsRetired").withArgs(alice.address, project.tokenId, 5, reference, alice.address);
    expect(await token.balanceOf(alice.address, project.tokenId)).to.equal(20);
    expect(await token["totalSupply(uint256)"](project.tokenId)).to.equal(20);
    await expect(token.connect(alice).retireCredits(project.tokenId, 1, reference))
      .to.be.revertedWithCustomError(token, "RetirementReferenceAlreadyUsed");
  });

  it("requires holder approval for delegated retirement and honors revocation", async function () {
    const { token, master, reviewer, issuer, retireOperator, alice } = await deployFixture();
    const project = await issue(token, master, reviewer, issuer, alice, "delegated-retirement", 25);
    await token.connect(master).setOperationalRole(retireOperator.address, await token.RETIREMENT_OPERATOR_ROLE(), true);
    const reference = ethers.id("CC-RET-0002");
    await expect(token.connect(retireOperator).retireCreditsFrom(alice.address, project.tokenId, 5, reference))
      .to.be.revertedWith("Holder approval required");
    await token.connect(alice).setApprovalForAll(retireOperator.address, true);
    await token.connect(retireOperator).retireCreditsFrom(alice.address, project.tokenId, 5, reference);
    await token.connect(master).setOperationalRole(retireOperator.address, await token.RETIREMENT_OPERATOR_ROLE(), false);
    await expect(token.connect(retireOperator).retireCreditsFrom(alice.address, project.tokenId, 1, ethers.id("revoked")))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });

  it("allows only Master Admin to pause registration, verification, issuance, transfers and retirement", async function () {
    const { token, master, reviewer, issuer, alice, bob, stranger } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    const project = await registerVerified(token, master, reviewer, "pause-all");
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 25);
    await token.connect(issuer).issueCredits(alice.address, project.tokenId, 25);
    await token.connect(master).pausePlatform();
    await expect(token.connect(reviewer).registerProject(ethers.id("paused-new"), "carbonchain://paused"))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(reviewer).recordProjectVerification(ethers.id("missing-paused"), ethers.id("digest")))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, project.tokenId, 1, "0x"))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(issuer).issueCredits(alice.address, project.tokenId, 1))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(alice).retireCredits(project.tokenId, 1, ethers.id("paused")))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(stranger).unpausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await token.connect(master).unpausePlatform();
  });

  it("rejects unknown-token retirement", async function () {
    const { token, alice } = await deployFixture();
    await expect(token.connect(alice).retireCredits(999, 1, ethers.id("unknown")))
      .to.be.revertedWithCustomError(token, "UnknownProjectToken");
  });
});
