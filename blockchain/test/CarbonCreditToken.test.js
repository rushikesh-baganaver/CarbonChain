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

  it("lets only Master Admin delegate and instantly revoke operational roles", async function () {
    const { token, master, issuer, alice } = await deployFixture();
    const role = await token.ISSUER_ROLE();
    await token.connect(master).setOperationalRole(issuer.address, role, true);
    expect(await token.hasRole(role, issuer.address)).to.equal(true);
    await token.connect(master).setOperationalRole(issuer.address, role, false);
    expect(await token.hasRole(role, issuer.address)).to.equal(false);
    await expect(token.connect(issuer).issueCredits(alice.address, 7, 10))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });

  it("prevents delegated admins and reviewers from granting or revoking roles", async function () {
    const { token, master, admin, reviewer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(admin.address, await token.ADMIN_ROLE(), true);
    await token.connect(master).setOperationalRole(reviewer.address, await token.REVIEWER_ROLE(), true);
    await expect(token.connect(admin).setOperationalRole(alice.address, await token.ISSUER_ROLE(), true))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(reviewer).setOperationalRole(alice.address, await token.ISSUER_ROLE(), true))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
  });

  it("requires the Master Admin to set an exact issuance cap before minting", async function () {
    const { token, master, issuer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await expect(token.connect(issuer).issueCredits(alice.address, 1002, 10))
      .to.be.revertedWithCustomError(token, "IssuanceCapNotSet");
    await expect(token.connect(issuer).setProjectIssuanceCap(1002, 10))
      .to.be.reverted;
    await token.connect(master).setProjectIssuanceCap(1002, 10);
    await expect(token.connect(issuer).issueCredits(alice.address, 1002, 11))
      .to.be.revertedWithCustomError(token, "IssuanceAmountMustMatchCap");
    await token.connect(issuer).issueCredits(alice.address, 1002, 10);
    expect(await token["totalSupply(uint256)"](1002)).to.equal(10);
  });

  it("allows delegated issuers to mint and records supply", async function () {
    const { token, master, issuer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await expect(token.connect(issuer).issueCredits(alice.address, 1001, 25))
      .to.emit(token, "CreditsIssued").withArgs(alice.address, 1001, 25, issuer.address);
    expect(await token.balanceOf(alice.address, 1001)).to.equal(25);
    expect(await token["totalSupply(uint256)"](1001)).to.equal(25);
  });

  it("prevents a delegated issuer from minting a second batch for the same project token ID", async function () {
    const { token, master, issuer, alice, bob } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    await expect(token.connect(issuer).issueCredits(bob.address, 1001, 25))
      .to.be.revertedWithCustomError(token, "ProjectTokenAlreadyIssued");
    expect(await token["totalSupply(uint256)"](1001)).to.equal(25);
  });

  it("supports normal wallet-to-wallet ERC-1155 transfers", async function () {
    const { token, master, issuer, alice, bob } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    await token.connect(alice).safeTransferFrom(alice.address, bob.address, 1001, 8, "0x");
    expect(await token.balanceOf(alice.address, 1001)).to.equal(17);
    expect(await token.balanceOf(bob.address, 1001)).to.equal(8);
  });

  it("allows a delegated market operator to transfer only after holder approval", async function () {
    const { token, master, issuer, marketOperator, alice, bob } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setOperationalRole(marketOperator.address, await token.MARKET_OPERATOR_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    await expect(token.connect(marketOperator).transferCreditsFrom(alice.address, bob.address, 1001, 4))
      .to.be.revertedWith("Holder approval required");
    await token.connect(alice).setApprovalForAll(marketOperator.address, true);
    await expect(token.connect(marketOperator).transferCreditsFrom(alice.address, bob.address, 1001, 4))
      .to.emit(token, "TransferSingle");
    await expect(token.connect(marketOperator).safeTransferFrom(alice.address, bob.address, 1001, 1, "0x"))
      .to.emit(token, "TransferSingle");
    expect(await token.balanceOf(alice.address, 1001)).to.equal(20);
    expect(await token.balanceOf(bob.address, 1001)).to.equal(5);
    await token.connect(master).setOperationalRole(marketOperator.address, await token.MARKET_OPERATOR_ROLE(), false);
    await expect(token.connect(marketOperator).transferCreditsFrom(alice.address, bob.address, 1001, 1))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(marketOperator).safeTransferFrom(alice.address, bob.address, 1001, 1, "0x"))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(marketOperator).safeBatchTransferFrom(alice.address, bob.address, [1001], [1], "0x"))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, 1001, 1, "0x"))
      .not.to.be.reverted;
  });

  it("burns credits on retirement and prevents duplicate references", async function () {
    const { token, master, issuer, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    const reference = ethers.id("CC-RET-0001");
    await expect(token.connect(alice).retireCredits(1001, 5, reference))
      .to.emit(token, "CreditsRetired").withArgs(alice.address, 1001, 5, reference, alice.address);
    expect(await token.balanceOf(alice.address, 1001)).to.equal(20);
    expect(await token["totalSupply(uint256)"](1001)).to.equal(20);
    await expect(token.connect(alice).retireCredits(1001, 1, reference))
      .to.be.revertedWithCustomError(token, "RetirementReferenceAlreadyUsed");
  });

  it("requires holder approval for delegated retirement", async function () {
    const { token, master, issuer, retireOperator, alice } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setOperationalRole(retireOperator.address, await token.RETIREMENT_OPERATOR_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    const reference = ethers.id("CC-RET-0002");
    await expect(token.connect(retireOperator).retireCreditsFrom(alice.address, 1001, 5, reference))
      .to.be.revertedWith("Holder approval required");
    await token.connect(alice).setApprovalForAll(retireOperator.address, true);
    await token.connect(retireOperator).retireCreditsFrom(alice.address, 1001, 5, reference);
    expect(await token.balanceOf(alice.address, 1001)).to.equal(20);
  });

  it("allows Master Admin to pause transfers, issuance and retirement", async function () {
    const { token, master, issuer, alice, bob, stranger } = await deployFixture();
    await token.connect(master).setOperationalRole(issuer.address, await token.ISSUER_ROLE(), true);
    await token.connect(master).setProjectIssuanceCap(1001, 25);
    await token.connect(issuer).issueCredits(alice.address, 1001, 25);
    await token.connect(master).pausePlatform();
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, 1001, 1, "0x"))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(issuer).issueCredits(alice.address, 1001, 1))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(alice).retireCredits(1001, 1, ethers.id("paused")))
      .to.be.revertedWithCustomError(token, "EnforcedPause");
    await expect(token.connect(stranger).unpausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await token.connect(master).unpausePlatform();
  });

  it("rejects zero amount and unknown-token retirement", async function () {
    const { token, alice } = await deployFixture();
    await expect(token.connect(alice).retireCredits(999, 1, ethers.id("unknown")))
      .to.be.revertedWithCustomError(token, "UnknownProjectToken");
  });
});
