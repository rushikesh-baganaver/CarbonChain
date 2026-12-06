const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CarbonCreditToken Master Admin security invariants", function () {
  async function deploy() {
    const [master, admin, reviewer, operator, holder, recipient] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("CarbonCreditToken");
    const token = await Factory.deploy(master.address, "carbonchain://metadata/{id}");
    await token.waitForDeployment();
    return { token, master, admin, reviewer, operator, holder, recipient };
  }

  async function issueToHolder(token, master, reviewer, holder) {
    const projectRef = ethers.id("governance-security-project");
    await token.connect(master).registerProject(projectRef, "carbonchain://projects/security");
    await token.connect(master).recordProjectVerification(projectRef, ethers.id("reviewed-security-snapshot"));
    const project = await token.getProject(projectRef);
    await token.connect(master).setProjectIssuanceCap(project.tokenId, 10);
    await token.connect(master).issueCredits(holder.address, project.tokenId, 10);
    return project.tokenId;
  }

  it("rejects Admin and Reviewer attempts to pause or unpause the platform", async function () {
    const { token, master, admin, reviewer } = await deploy();
    await token.connect(master).setOperationalRole(admin.address, await token.ADMIN_ROLE(), true);
    await token.connect(master).setOperationalRole(reviewer.address, await token.REVIEWER_ROLE(), true);

    await expect(token.connect(admin).pausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(reviewer).pausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");

    await token.connect(master).pausePlatform();
    expect(await token.paused()).to.equal(true);

    await expect(token.connect(admin).unpausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(reviewer).unpausePlatform())
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");

    await token.connect(master).unpausePlatform();
    expect(await token.paused()).to.equal(false);
  });

  it("prevents inherited AccessControl methods from changing the immutable root or bypassing delegation", async function () {
    const { token, master, admin, reviewer, operator } = await deploy();
    const adminRole = await token.ADMIN_ROLE();
    const issuerRole = await token.ISSUER_ROLE();

    await token.connect(master).setOperationalRole(admin.address, adminRole, true);
    await token.connect(master).setOperationalRole(reviewer.address, await token.REVIEWER_ROLE(), true);

    await expect(token.connect(admin).grantRole(issuerRole, operator.address))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(reviewer).revokeRole(adminRole, admin.address))
      .to.be.revertedWithCustomError(token, "MasterAdminOnly");
    await expect(token.connect(master).grantRole(await token.DEFAULT_ADMIN_ROLE(), operator.address))
      .to.be.revertedWithCustomError(token, "MasterAdminIsImmutable");
    await expect(token.connect(master).revokeRole(await token.MASTER_ADMIN_ROLE(), master.address))
      .to.be.revertedWithCustomError(token, "MasterAdminIsImmutable");
    await expect(token.connect(master).grantRole(issuerRole, operator.address))
      .to.be.revertedWithCustomError(token, "InvalidOperationalRole");

    expect(await token.masterAdmin()).to.equal(master.address);
    expect(await token.hasRole(await token.DEFAULT_ADMIN_ROLE(), master.address)).to.equal(true);
    expect(await token.hasRole(await token.MASTER_ADMIN_ROLE(), master.address)).to.equal(true);
    expect(await token.hasRole(adminRole, admin.address)).to.equal(true);
  });

  it("rejects the next delegated transaction after the Master Admin revocation is mined", async function () {
    const { token, master, operator, holder, recipient } = await deploy();
    const tokenId = await issueToHolder(token, master, operator, holder);
    const marketRole = await token.MARKET_OPERATOR_ROLE();

    await token.connect(master).setOperationalRole(operator.address, marketRole, true);
    await token.connect(holder).setApprovalForAll(operator.address, true);
    await token.connect(operator).transferCreditsFrom(holder.address, recipient.address, tokenId, 2);
    expect(await token.balanceOf(recipient.address, tokenId)).to.equal(2);

    const revokeReceipt = await (await token.connect(master).setOperationalRole(operator.address, marketRole, false)).wait();
    expect(revokeReceipt.status).to.equal(1);
    expect(await token.hasRole(marketRole, operator.address)).to.equal(false);

    await expect(token.connect(operator).transferCreditsFrom(holder.address, recipient.address, tokenId, 1))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(operator).safeTransferFrom(holder.address, recipient.address, tokenId, 1, "0x"))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    expect(await token.balanceOf(recipient.address, tokenId)).to.equal(2);
  });
});
