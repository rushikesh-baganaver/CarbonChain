// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {ERC1155Supply} from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * CarbonChain multi-project carbon-credit token.
 *
 * Governance invariant: the constructor's master administrator is the sole
 * DEFAULT_ADMIN_ROLE and MASTER_ADMIN_ROLE holder. Only that account can
 * delegate or revoke operational roles. Operational roles cannot administer
 * other roles or alter the master administrator.
 *
 * One ERC-1155 token ID represents one registered/issued project batch.
 * Token quantities use whole credits; project metadata maps the token ID to
 * the platform's project record and tCO2e denomination.
 */
contract CarbonCreditToken is ERC1155, ERC1155Supply, AccessControl, Pausable {
    bytes32 public constant MASTER_ADMIN_ROLE = keccak256("MASTER_ADMIN_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant REVIEWER_ROLE = keccak256("REVIEWER_ROLE");
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant PROJECT_REGISTRAR_ROLE = keccak256("PROJECT_REGISTRAR_ROLE");
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");
    bytes32 public constant MARKET_OPERATOR_ROLE = keccak256("MARKET_OPERATOR_ROLE");
    bytes32 public constant RETIREMENT_OPERATOR_ROLE = keccak256("RETIREMENT_OPERATOR_ROLE");

    address public immutable masterAdmin;
    mapping(uint256 => bool) public knownProjectToken;
    mapping(uint256 => uint256) public issuanceCap;
    mapping(bytes32 => bool) public usedRetirementReference;
    mapping(uint256 => bool) public registeredProjectToken;
    mapping(uint256 => bytes32) public projectRefByTokenId;

    struct Project {
        uint256 tokenId;
        bool registered;
        bool verified;
        bool active;
        bytes32 verificationHash;
        string metadataURI;
    }

    uint256 private _nextTokenId = 1;
    mapping(bytes32 => Project) private _projects;

    event OperationalRoleUpdated(address indexed account, bytes32 indexed role, bool enabled, address indexed changedBy);
    event ProjectRegistered(bytes32 indexed projectRef, uint256 indexed tokenId, string metadataURI, address indexed registrar);
    event ProjectVerificationRecorded(bytes32 indexed projectRef, uint256 indexed tokenId, bytes32 verificationHash, address indexed verifier);
    event ProjectStatusChanged(bytes32 indexed projectRef, bool active, address indexed changedBy);
    event ProjectIssuanceCapSet(uint256 indexed tokenId, uint256 cap, address indexed changedBy);
    event CreditsIssued(address indexed recipient, uint256 indexed tokenId, uint256 amount, address indexed issuedBy);
    event CreditsRetired(address indexed holder, uint256 indexed tokenId, uint256 amount, bytes32 indexed retirementRef, address retiredBy);
    event PlatformPauseChanged(bool paused, address indexed changedBy);

    error MasterAdminOnly();
    error InvalidAccount();
    error InvalidOperationalRole();
    error MasterAdminIsImmutable();
    error UnknownProjectToken();
    error ProjectTokenAlreadyIssued();
    error IssuanceCapNotSet();
    error IssuanceAmountMustMatchCap();
    error InvalidAmount();
    error EmptyRetirementReference();
    error RetirementReferenceAlreadyUsed();
    error InvalidProjectReference();
    error ProjectAlreadyRegistered();
    error ProjectNotRegistered();
    error ProjectAlreadyVerified();
    error ProjectNotVerified();
    error ProjectInactive();
    error InvalidVerificationHash();

    modifier onlyMasterAdmin() {
        if (msg.sender != masterAdmin) revert MasterAdminOnly();
        _;
    }

    modifier onlyMasterAdminOrRole(bytes32 role) {
        if (msg.sender != masterAdmin) _checkRole(role, msg.sender);
        _;
    }

    constructor(address initialMasterAdmin, string memory baseUri) ERC1155(baseUri) {
        if (initialMasterAdmin == address(0)) revert InvalidAccount();
        masterAdmin = initialMasterAdmin;
        _grantRole(DEFAULT_ADMIN_ROLE, initialMasterAdmin);
        _grantRole(MASTER_ADMIN_ROLE, initialMasterAdmin);
    }

    /**
     * Master Admin alone delegates operational authority. Revocation takes
     * effect immediately for all subsequent contract calls.
     */
    function setOperationalRole(address account, bytes32 role, bool enabled)
        external
        onlyMasterAdmin
    {
        if (account == address(0)) revert InvalidAccount();
        if (
            role != ADMIN_ROLE &&
            role != REVIEWER_ROLE &&
            role != ISSUER_ROLE &&
            role != PROJECT_REGISTRAR_ROLE &&
            role != VERIFIER_ROLE &&
            role != MARKET_OPERATOR_ROLE &&
            role != RETIREMENT_OPERATOR_ROLE
        ) revert InvalidOperationalRole();

        if (enabled) _grantRole(role, account);
        else _revokeRole(role, account);

        emit OperationalRoleUpdated(account, role, enabled, msg.sender);
    }

    /**
     * A delegated registrar creates the immutable project-reference to token-ID
     * mapping. Token IDs are allocated by the contract and cannot be chosen by
     * an application client.
     */
    function registerProject(bytes32 projectRef, string calldata metadataURI)
        external
        onlyMasterAdminOrRole(PROJECT_REGISTRAR_ROLE)
        whenNotPaused
        returns (uint256 tokenId)
    {
        if (projectRef == bytes32(0)) revert InvalidProjectReference();
        if (_projects[projectRef].registered) revert ProjectAlreadyRegistered();
        if (bytes(metadataURI).length == 0) revert InvalidProjectReference();

        tokenId = _nextTokenId++;
        _projects[projectRef] = Project({
            tokenId: tokenId,
            registered: true,
            verified: false,
            active: true,
            verificationHash: bytes32(0),
            metadataURI: metadataURI
        });
        registeredProjectToken[tokenId] = true;
        projectRefByTokenId[tokenId] = projectRef;
        emit ProjectRegistered(projectRef, tokenId, metadataURI, msg.sender);
    }

    /**
     * A delegated human verifier records one digest for the registered project.
     * The digest binds the application-side project/evidence/assessment snapshot;
     * this contract records it but does not independently validate the evidence.
     */
    function recordProjectVerification(bytes32 projectRef, bytes32 verificationHash)
        external
        onlyMasterAdminOrRole(VERIFIER_ROLE)
        whenNotPaused
    {
        Project storage project = _projects[projectRef];
        if (!project.registered) revert ProjectNotRegistered();
        if (!project.active) revert ProjectInactive();
        if (project.verified) revert ProjectAlreadyVerified();
        if (verificationHash == bytes32(0)) revert InvalidVerificationHash();

        project.verified = true;
        project.verificationHash = verificationHash;
        emit ProjectVerificationRecorded(projectRef, project.tokenId, verificationHash, msg.sender);
    }

    function setProjectStatus(bytes32 projectRef, bool active)
        external
        onlyMasterAdminOrRole(VERIFIER_ROLE)
        whenNotPaused
    {
        Project storage project = _projects[projectRef];
        if (!project.registered) revert ProjectNotRegistered();
        if (active && !project.verified) revert ProjectNotVerified();
        project.active = active;
        emit ProjectStatusChanged(projectRef, active, msg.sender);
    }

    function getProject(bytes32 projectRef)
        external
        view
        returns (
            uint256 tokenId,
            bool registered,
            bool verified,
            bool active,
            bytes32 verificationHash,
            string memory metadataURI
        )
    {
        Project storage project = _projects[projectRef];
        return (
            project.tokenId,
            project.registered,
            project.verified,
            project.active,
            project.verificationHash,
            project.metadataURI
        );
    }

    function projectMetadataURI(uint256 tokenId) external view returns (string memory) {
        bytes32 projectRef = projectRefByTokenId[tokenId];
        if (projectRef == bytes32(0)) revert ProjectNotRegistered();
        return _projects[projectRef].metadataURI;
    }

    // Prevent inherited AccessControl role administration from bypassing the
    // explicit single-root governance model.
    function grantRole(bytes32 role, address account) public override onlyMasterAdmin {
        if (role == DEFAULT_ADMIN_ROLE || role == MASTER_ADMIN_ROLE) revert MasterAdminIsImmutable();
        revert InvalidOperationalRole();
    }

    function revokeRole(bytes32 role, address account) public override onlyMasterAdmin {
        if (role == DEFAULT_ADMIN_ROLE || role == MASTER_ADMIN_ROLE) revert MasterAdminIsImmutable();
        revert InvalidOperationalRole();
    }

    function renounceRole(bytes32 role, address callerConfirmation) public override {
        if (role == DEFAULT_ADMIN_ROLE || role == MASTER_ADMIN_ROLE) revert MasterAdminIsImmutable();
        super.renounceRole(role, callerConfirmation);
    }

    /**
     * The immutable Master Admin approves the exact verified credit quantity
     * before a delegated issuer is allowed to mint a project's token batch.
     * The cap may be corrected before issuance, but never after minting.
     */
    function setProjectIssuanceCap(uint256 tokenId, uint256 cap) external onlyMasterAdmin {
        if (!registeredProjectToken[tokenId]) revert ProjectNotRegistered();
        bytes32 projectRef = projectRefByTokenId[tokenId];
        Project storage project = _projects[projectRef];
        if (!project.verified) revert ProjectNotVerified();
        if (!project.active) revert ProjectInactive();
        if (knownProjectToken[tokenId]) revert ProjectTokenAlreadyIssued();
        if (cap == 0) revert InvalidAmount();
        issuanceCap[tokenId] = cap;
        emit ProjectIssuanceCapSet(tokenId, cap, msg.sender);
    }

    function issueCredits(address recipient, uint256 tokenId, uint256 amount)
        external
        onlyMasterAdminOrRole(ISSUER_ROLE)
        whenNotPaused
    {
        if (recipient == address(0)) revert InvalidAccount();
        if (amount == 0) revert InvalidAmount();
        if (!registeredProjectToken[tokenId]) revert ProjectNotRegistered();
        Project storage project = _projects[projectRefByTokenId[tokenId]];
        if (!project.verified) revert ProjectNotVerified();
        if (!project.active) revert ProjectInactive();
        if (knownProjectToken[tokenId]) revert ProjectTokenAlreadyIssued();
        if (issuanceCap[tokenId] == 0) revert IssuanceCapNotSet();
        if (amount != issuanceCap[tokenId]) revert IssuanceAmountMustMatchCap();

        knownProjectToken[tokenId] = true;
        _mint(recipient, tokenId, amount, "");
        emit CreditsIssued(recipient, tokenId, amount, msg.sender);
    }

    /**
     * Standard ERC-1155 safeTransferFrom is the wallet-to-wallet transfer
     * primitive. The marketplace backend must reconcile its TransferSingle /
     * TransferBatch events before marking an order as settled.
     */

    function retireCredits(uint256 tokenId, uint256 amount, bytes32 retirementRef)
        external
        whenNotPaused
    {
        _retire(msg.sender, tokenId, amount, retirementRef);
    }

    /**
     * Restrict every third-party ERC-1155 transfer path to a Master Admin
     * delegated MARKET_OPERATOR_ROLE holder. This closes the inherited
     * safeTransferFrom/safeBatchTransferFrom bypass after role revocation.
     * Holders can always transfer their own tokens directly.
     */
    function safeTransferFrom(address from, address to, uint256 tokenId, uint256 amount, bytes memory data)
        public
        override
    {
        if (msg.sender != from) {
            _checkRole(MARKET_OPERATOR_ROLE, msg.sender);
            if (!isApprovedForAll(from, msg.sender)) revert("Holder approval required");
        }
        _safeTransferFrom(from, to, tokenId, amount, data);
    }

    function safeBatchTransferFrom(
        address from,
        address to,
        uint256[] memory tokenIds,
        uint256[] memory amounts,
        bytes memory data
    ) public override {
        if (msg.sender != from) {
            _checkRole(MARKET_OPERATOR_ROLE, msg.sender);
            if (!isApprovedForAll(from, msg.sender)) revert("Holder approval required");
        }
        _safeBatchTransferFrom(from, to, tokenIds, amounts, data);
    }

    /**
     * A delegated marketplace operator may transfer on behalf of a holder only
     * after the holder explicitly approves this contract operator.
     */
    function transferCreditsFrom(address holder, address recipient, uint256 tokenId, uint256 amount)
        external
        onlyRole(MARKET_OPERATOR_ROLE)
        whenNotPaused
    {
        if (!isApprovedForAll(holder, msg.sender)) revert("Holder approval required");
        _safeTransferFrom(holder, recipient, tokenId, amount, "");
    }

    /**
     * A delegated retirement operator may burn a holder's credits only after
     * that holder explicitly approved this contract operator via
     * setApprovalForAll. The Master Admin can revoke the operator role at once.
     */
    function retireCreditsFrom(address holder, uint256 tokenId, uint256 amount, bytes32 retirementRef)
        external
        onlyRole(RETIREMENT_OPERATOR_ROLE)
        whenNotPaused
    {
        if (!isApprovedForAll(holder, msg.sender)) revert("Holder approval required");
        _retire(holder, tokenId, amount, retirementRef);
    }

    function _retire(address holder, uint256 tokenId, uint256 amount, bytes32 retirementRef) internal {
        if (!knownProjectToken[tokenId]) revert UnknownProjectToken();
        if (amount == 0) revert InvalidAmount();
        if (retirementRef == bytes32(0)) revert EmptyRetirementReference();
        if (usedRetirementReference[retirementRef]) revert RetirementReferenceAlreadyUsed();

        usedRetirementReference[retirementRef] = true;
        _burn(holder, tokenId, amount);
        emit CreditsRetired(holder, tokenId, amount, retirementRef, msg.sender);
    }

    function pausePlatform() external onlyMasterAdmin {
        _pause();
        emit PlatformPauseChanged(true, msg.sender);
    }

    function unpausePlatform() external onlyMasterAdmin {
        _unpause();
        emit PlatformPauseChanged(false, msg.sender);
    }

    function uri(uint256 tokenId) public view override returns (string memory) {
        return super.uri(tokenId);
    }

    function _update(address from, address to, uint256[] memory ids, uint256[] memory values)
        internal
        override(ERC1155, ERC1155Supply)
        whenNotPaused
    {
        super._update(from, to, ids, values);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC1155, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
