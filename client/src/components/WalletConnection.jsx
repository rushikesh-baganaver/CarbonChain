import { useCallback, useEffect, useState } from "react";

const API_URL = "http://localhost:5000/api";
const apiFetch = (url, options = {}) => {
  const token = localStorage.getItem("carbonchain_token");
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
};

function WalletConnection() {
  const [walletData, setWalletData] = useState(null);
  const [connectedAddress, setConnectedAddress] = useState("");
  const [connectedChainId, setConnectedChainId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [delegations, setDelegations] = useState([]);
  const [selectedDelegation, setSelectedDelegation] = useState("");
  const [roleSyncBusy, setRoleSyncBusy] = useState(false);

  const refreshWallet = useCallback(async () => {
    try {
      const response = await apiFetch(API_URL + "/wallet");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load wallet status.");
      setWalletData(data);
      if (data.isMasterAdminRoot) {
        const governanceResponse = await apiFetch(API_URL + "/master-admin/blockchain/governance");
        const governance = await governanceResponse.json().catch(() => ({}));
        if (!governanceResponse.ok) throw new Error(governance.message || "Unable to load contract role delegations.");
        setDelegations(Array.isArray(governance.delegations) ? governance.delegations : []);
      }
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    refreshWallet();
    if (!window.ethereum) return undefined;
    const updateProviderState = async () => {
      try {
        const accounts = await window.ethereum.request({ method: "eth_accounts" });
        const chainId = await window.ethereum.request({ method: "eth_chainId" });
        setConnectedAddress(accounts?.[0] || "");
        setConnectedChainId(chainId ? Number.parseInt(chainId, 16) : null);
      } catch {
        setConnectedAddress("");
        setConnectedChainId(null);
      }
    };
    const onAccountsChanged = accounts => setConnectedAddress(accounts?.[0] || "");
    const onChainChanged = chainId => setConnectedChainId(Number.parseInt(chainId, 16));
    updateProviderState();
    window.ethereum.on?.("accountsChanged", onAccountsChanged);
    window.ethereum.on?.("chainChanged", onChainChanged);
    return () => {
      window.ethereum.removeListener?.("accountsChanged", onAccountsChanged);
      window.ethereum.removeListener?.("chainChanged", onChainChanged);
    };
  }, [refreshWallet]);

  const connectAndVerify = async () => {
    setError("");
    setMessage("");
    if (!window.ethereum) {
      setError("MetaMask was not detected. Install or unlock the MetaMask browser extension, then try again.");
      return;
    }
    setBusy(true);
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const address = accounts?.[0];
      if (!address) throw new Error("MetaMask did not return an account.");
      const chainHex = await window.ethereum.request({ method: "eth_chainId" });
      const chainId = Number.parseInt(chainHex, 16);
      if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("MetaMask returned an invalid network ID.");

      const challengeResponse = await apiFetch(API_URL + "/wallet/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId })
      });
      const challenge = await challengeResponse.json().catch(() => ({}));
      if (!challengeResponse.ok) throw new Error(challenge.message || "Unable to create wallet verification challenge.");

      const messageHex = "0x" + Array.from(new TextEncoder().encode(challenge.message), byte => byte.toString(16).padStart(2, "0")).join("");
      const signature = await window.ethereum.request({
        method: "personal_sign",
        params: [messageHex, address]
      });
      const verifyResponse = await apiFetch(API_URL + "/wallet/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId, signature })
      });
      const result = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) throw new Error(result.message || "Wallet ownership verification failed.");
      setConnectedAddress(address);
      setConnectedChainId(chainId);
      setMessage(result.message || "Wallet linked successfully.");
      await refreshWallet();
    } catch (err) {
      setError(err?.code === 4001 ? "You rejected the MetaMask request." : err.message || "Wallet connection failed.");
    } finally {
      setBusy(false);
    }
  };

  const synchronizeContractRole = async () => {
    setError("");
    setMessage("");
    const delegation = delegations.find(item => String(item.id) === selectedDelegation);
    if (!delegation) { setError("Select an application permission delegation first."); return; }
    if (!window.ethereum) { setError("MetaMask was not detected."); return; }
    const action = delegation.revokedAt ? "REVOKE" : "GRANT";
    if (!window.confirm(action === "GRANT"
      ? "Grant this account the matching Solidity contract role? This requires a blockchain transaction and gas."
      : "The application permission is already revoked. Submit the matching on-chain role revocation?")) return;
    setRoleSyncBusy(true);
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const from = accounts?.[0];
      if (!from || from.toLowerCase() !== linkedWallet?.walletAddress?.toLowerCase()) throw new Error("Switch MetaMask to the linked Master Admin root wallet before signing.");
      const chainHex = await window.ethereum.request({ method: "eth_chainId" });
      const chainId = Number.parseInt(chainHex, 16);
      if (chainId !== Number(linkedWallet.chainId)) throw new Error("MetaMask is connected to a different network from the linked root wallet.");
      const prepareResponse = await apiFetch(API_URL + "/master-admin/blockchain/role-sync/prepare", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: delegation.userId, permission: delegation.permission, action })
      });
      const preparedData = await prepareResponse.json().catch(() => ({}));
      if (!prepareResponse.ok) throw new Error(preparedData.message || "Unable to prepare the contract role transaction.");
      const call = preparedData.transaction;
      if (from.toLowerCase() !== call.rootWallet.toLowerCase() || chainId !== Number(call.chainId)) throw new Error("MetaMask account or network changed. Reconnect the linked root wallet and try again.");
      setMessage("Review the contract role change in MetaMask. Nothing is sent until you confirm there.");
      const transactionHash = await window.ethereum.request({ method: "eth_sendTransaction", params: [{ from, to: call.contractAddress, data: call.data }] });
      const recordResponse = await apiFetch(API_URL + "/master-admin/blockchain/role-sync/submitted", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionHash })
      });
      const recorded = await recordResponse.json().catch(() => ({}));
      if (!recordResponse.ok) throw new Error("MetaMask submitted transaction " + transactionHash + ", but CarbonChain could not verify and record it: " + (recorded.message || "unknown error") + ". Keep the hash for reconciliation.");
      setMessage("Contract role transaction submitted and recorded. Hash: " + transactionHash);
      await refreshWallet();
    } catch (err) {
      setError(err?.code === 4001 ? "You rejected the MetaMask transaction." : err.message || "Contract role synchronization failed.");
    } finally { setRoleSyncBusy(false); }
  };

  const unlink = async () => {
    if (!window.confirm("Unlink this wallet from your CarbonChain account? This does not affect assets or transactions on the blockchain.")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await apiFetch(API_URL + "/wallet", { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to unlink wallet.");
      setMessage(data.unlinked ? "Wallet unlinked from this CarbonChain account." : "No wallet was linked.");
      await refreshWallet();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const linkedWallet = walletData?.wallet;
  const isRoot = Boolean(walletData?.isMasterAdminRoot);
  const accountMatches = linkedWallet && connectedAddress &&
    linkedWallet.walletAddress.toLowerCase() === connectedAddress.toLowerCase();

  return (
    <section className="project-section wallet-connection-section">
      <div className="section-header">
        <div>
          <h2>Wallet Connection</h2>
          <p className="section-note">Prove wallet ownership by signing a one-time message. No blockchain transaction is sent and no gas is charged.</p>
        </div>
        <span className={`status ${linkedWallet ? "verified" : "pending"}`}>{linkedWallet ? "Wallet linked" : "Not linked"}</span>
      </div>

      {linkedWallet ? (
        <div className="wallet-detail-card">
          <p><strong>Linked address:</strong> <code>{linkedWallet.walletAddress}</code></p>
          <p><strong>Linked network:</strong> Chain ID {linkedWallet.chainId}</p>
          <p><strong>Linked on:</strong> {new Date(linkedWallet.linkedAt.replace(" ", "T") + "Z").toLocaleString()}</p>
          {connectedAddress && !accountMatches && <p className="wallet-warning">MetaMask is currently showing a different account. Switch to the linked address before using wallet-based features.</p>}
          {accountMatches && <p className="wallet-success">MetaMask is connected to the linked account.</p>}
          {isRoot && <p className="wallet-warning">This is the protected Master Admin root wallet. Standard unlinking is disabled.</p>}
          {!isRoot && <button type="button" className="delete-btn" disabled={busy} onClick={unlink}>Unlink wallet</button>}
        </div>
      ) : (
        <div className="wallet-detail-card">
          <p>Connect MetaMask to link an EVM wallet to your signed-in CarbonChain account.</p>
          <button type="button" onClick={connectAndVerify} disabled={busy}>{busy ? "Verifying wallet..." : "Connect and verify with MetaMask"}</button>
        </div>
      )}

      {connectedAddress && <p className="section-note">MetaMask account: <code>{connectedAddress}</code> {connectedChainId ? `(Chain ID ${connectedChainId})` : ""}</p>}
      {!window.ethereum && <p className="section-note">MetaMask browser extension not detected in this browser.</p>}
      {message && <p className="wallet-success" role="status">{message}</p>}
      {error && <p className="wallet-error" role="alert">{error}</p>}

      {isRoot && (
        <div className="wallet-detail-card contract-role-sync">
          <h3>Contract Role Synchronization</h3>
          <p>Choose an existing application delegation. Active permissions prepare a Solidity role grant; revoked permissions prepare the matching on-chain role revocation.</p>
          <label htmlFor="contract-role-delegation">Application delegation</label>
          <select id="contract-role-delegation" value={selectedDelegation} onChange={event => setSelectedDelegation(event.target.value)} disabled={roleSyncBusy}>
            <option value="">Select account and permission</option>
            {delegations.filter(item => ["PROJECT_REGISTER", "PROJECT_VERIFY", "CREDIT_ISSUE", "PROJECT_DEACTIVATE"].includes(item.permission)).map(item => (
              <option key={item.id} value={item.id}>{item.username} | {item.permission} | {item.revokedAt ? "Application permission revoked" : "Application permission active"}</option>
            ))}
          </select>
          <button type="button" onClick={synchronizeContractRole} disabled={roleSyncBusy || !selectedDelegation || !accountMatches}>
            {roleSyncBusy ? "Waiting for MetaMask..." : "Review and sign contract role change"}
          </button>
          {!accountMatches && <p className="wallet-warning">Connect the linked Master Admin wallet in MetaMask to enable contract role changes.</p>}
          <p className="section-note">Every change is explicitly signed in MetaMask. Network gas fees apply. Revoking an application permission does not automatically remove an already-granted Solidity role.</p>
        </div>
      )}

      <div className="database-warning">
        <strong>Security boundary</strong>
        <p>Wallet linking proves control of an address using a short-lived, single-use signed challenge. It does not grant contract roles, authorize credit issuance, or send transactions. The Master Admin wallet is protected from standard unlinking. Root-wallet rotation will require a separate two-step handoff and audit process.</p>
      </div>
    </section>
  );
}

export default WalletConnection;
