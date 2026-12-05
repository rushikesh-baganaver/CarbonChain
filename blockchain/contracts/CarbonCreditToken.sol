// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title CarbonCreditToken
 * @notice Project-specific carbon-credit units represented as ERC-1155 tokens.
 *
 * Each registered project receives one token ID. Credits can only be minted
 * after a verifier records an off-chain verification reference. Holders can
 * transfer credits normally or permanently retire their own credits by burning
 * them and recording a unique retirement reference.
 *
 * This contract records authorization and token movements. It does not measure
 * emissions, validate evidence, or certify environmental impact by itself.
 */
contract CarbonCreditToken is ERC1155, AccessControl, Pausable {
    bytes32 public constant MASTER_ADMIN_ROLE = 0x00;
    bytes32 public constant PROJECT_REGISTRAR_ROLE = keccak256("PROJECT_REGISTRAR_ROLE");
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    struct Project {
        uint256 tokenId;
        bool registered;
        bool verified;
        bool active;
        bytes32 verificationHash;
        string metadataURI;
    }

    uint256 private _nextTokenId = 1;
    address public pendingMasterAdmin;
    mapping(bytes32 => Project) private _projects;
    mapping(uint256 => bytes32) public projectRefByTokenId;
    mapping(bytes32 => bool) public issuanceReferenceUsed;
    mapping(bytes32 => bool) public retirementReferenceUsed;

    event ProjectRegistered(bytes32 indexed projectRef, uint256 indexed tokenId, string metadataURI);
    event ProjectVerificationRecorded(bytes32 indexed projectRef, bytes32 indexed verificationHash, address indexed verifier);
    event ProjectStatusChanged(bytes32 indexed projectRef, bool active, address indexed verifier);
    event CreditsIssued(bytes32 indexed projectRef, uint256 indexed tokenId, address indexed recipient, uint256 amount, bytes32 issuanceRef);
    event CreditsRetired(bytes32 indexed projectRef, uint256 indexed tokenId, address indexed holder, uint256 amount, bytes32 retirementRef);

    error InvalidProjectReference();
    error ProjectAlreadyRegistered();
    error ProjectNotRegistered();
    error ProjectNotVerified();
    error ProjectInactive();
    error InvalidAmount();
    error InvalidReference();
    error ReferenceAlreadyUsed();
    error MasterAdminTransferRequired();
    error InvalidMasterAdmin();

    constructor() ERC1155("") {
        // The deployer is the initial on-chain Master Admin authority.
        // This root account controls all operational role grants and emergency pause.
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    event MasterAdminTransferProposed(address indexed currentMasterAdmin, address indexed proposedMasterAdmin);
    event MasterAdminTransferred(address indexed previousMasterAdmin, address indexed newMasterAdmin);

    // The root role cannot be granted, revoked, or renounced through generic
    // AccessControl methods. Root rotation requires an explicit two-step handoff.
    function grantRole(bytes32 role, address account) public override {
        if (role == DEFAULT_ADMIN_ROLE) revert MasterAdminTransferRequired();
        super.grantRole(role, account);
    }

    function revokeRole(bytes32 role, address account) public override {
        if (role == DEFAULT_ADMIN_ROLE) revert MasterAdminTransferRequired();
        super.revokeRole(role, account);
    }

    function renounceRole(bytes32 role, address callerConfirmation) public override {
        if (role == DEFAULT_ADMIN_ROLE) revert MasterAdminTransferRequired();
        super.renounceRole(role, callerConfirmation);
    }

    function proposeMasterAdmin(address proposedMasterAdmin) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (proposedMasterAdmin == address(0) || proposedMasterAdmin == msg.sender) revert InvalidMasterAdmin();
        pendingMasterAdmin = proposedMasterAdmin;
        _previousMasterAdminForTransfer = msg.sender;
        emit MasterAdminTransferProposed(msg.sender, proposedMasterAdmin);
    }

    function acceptMasterAdmin() external {
        if (msg.sender != pendingMasterAdmin) revert InvalidMasterAdmin();
        address previousMasterAdmin = msg.sender == address(0) ? address(0) : getRoleMemberPlaceholder();
        // The current root is the sole account holding DEFAULT_ADMIN_ROLE.
        // AccessControl does not enumerate members, so the previous root is
        // supplied by the pending handoff record below.
        _completeMasterAdminTransfer(previousMasterAdmin, msg.sender);
    }

    address private _previousMasterAdminForTransfer;

    function _completeMasterAdminTransfer(address previousMasterAdmin, address newMasterAdmin) private {
        _revokeRole(DEFAULT_ADMIN_ROLE, previousMasterAdmin);
        _grantRole(DEFAULT_ADMIN_ROLE, newMasterAdmin);
        pendingMasterAdmin = address(0);
        _previousMasterAdminForTransfer = address(0);
        emit MasterAdminTransferred(previousMasterAdmin, newMasterAdmin);
    }

    function getRoleMemberPlaceholder() private view returns (address) {
        return _previousMasterAdminForTransfer;
    }

    function _update(address from, address to, uint256[] memory ids, uint256[] memory values)
        internal
        override
        whenNotPaused
    {
        super._update(from, to, ids, values);
    }

    function registerProject(bytes32 projectRef, string calldata metadataURI)
        external
        onlyRole(PROJECT_REGISTRAR_ROLE)
        whenNotPaused
        returns (uint256 tokenId)
    {
        if (projectRef == bytes32(0)) revert InvalidProjectReference();
        if (_projects[projectRef].registered) revert ProjectAlreadyRegistered();
        if (bytes(metadataURI).length == 0) revert InvalidReference();

        tokenId = _nextTokenId++;
        _projects[projectRef] = Project({
            tokenId: tokenId,
            registered: true,
            verified: false,
            active: true,
            verificationHash: bytes32(0),
            metadataURI: metadataURI
        });
        projectRefByTokenId[tokenId] = projectRef;

        emit ProjectRegistered(projectRef, tokenId, metadataURI);
    }

    function recordProjectVerification(bytes32 projectRef, bytes32 verificationHash)
        external
        onlyRole(VERIFIER_ROLE)
        whenNotPaused
    {
        Project storage project = _requireProject(projectRef);
        if (!project.active) revert ProjectInactive();
        if (verificationHash == bytes32(0)) revert InvalidReference();

        project.verified = true;
        project.verificationHash = verificationHash;
        emit ProjectVerificationRecorded(projectRef, verificationHash, msg.sender);
    }

    function setProjectActive(bytes32 projectRef, bool active)
        external
        onlyRole(VERIFIER_ROLE)
    {
        Project storage project = _requireProject(projectRef);
        if (active && !project.verified) revert ProjectNotVerified();

        project.active = active;
        emit ProjectStatusChanged(projectRef, active, msg.sender);
    }

    function issueCredits(
        bytes32 projectRef,
        address recipient,
        uint256 amount,
        bytes32 issuanceRef
    ) external onlyRole(ISSUER_ROLE) whenNotPaused {
        Project storage project = _requireProject(projectRef);
        if (!project.active) revert ProjectInactive();
        if (!project.verified) revert ProjectNotVerified();
        if (recipient == address(0)) revert InvalidReference();
        if (amount == 0) revert InvalidAmount();
        if (issuanceRef == bytes32(0)) revert InvalidReference();
        if (issuanceReferenceUsed[issuanceRef]) revert ReferenceAlreadyUsed();

        issuanceReferenceUsed[issuanceRef] = true;
        _mint(recipient, project.tokenId, amount, "");
        emit CreditsIssued(projectRef, project.tokenId, recipient, amount, issuanceRef);
    }

    function retireCredits(uint256 tokenId, uint256 amount, bytes32 retirementRef) external whenNotPaused {
        bytes32 projectRef = projectRefByTokenId[tokenId];
        if (projectRef == bytes32(0)) revert ProjectNotRegistered();
        if (amount == 0) revert InvalidAmount();
        if (retirementRef == bytes32(0)) revert InvalidReference();
        if (retirementReferenceUsed[retirementRef]) revert ReferenceAlreadyUsed();

        retirementReferenceUsed[retirementRef] = true;
        _burn(msg.sender, tokenId, amount);
        emit CreditsRetired(projectRef, tokenId, msg.sender, amount, retirementRef);
    }

    // ERC1155 and AccessControl both implement ERC165 interface detection.
    // Resolve the inheritance override explicitly for Solidity.
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC1155, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    function getProject(bytes32 projectRef) external view returns (Project memory) {
        return _requireProjectView(projectRef);
    }

    function uri(uint256 tokenId) public view override returns (string memory) {
        bytes32 projectRef = projectRefByTokenId[tokenId];
        if (projectRef == bytes32(0)) revert ProjectNotRegistered();
        return _projects[projectRef].metadataURI;
    }

    function _requireProject(bytes32 projectRef) private view returns (Project storage project) {
        project = _projects[projectRef];
        if (!project.registered) revert ProjectNotRegistered();
    }

    function _requireProjectView(bytes32 projectRef) private view returns (Project storage project) {
        project = _projects[projectRef];
        if (!project.registered) revert ProjectNotRegistered();
    }
}
