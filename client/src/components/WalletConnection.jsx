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

  const refreshWallet = useCallback(async () => {
    try {
      const response = await apiFetch(API_URL + "/wallet");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load wallet status.");
      setWalletData(data);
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

      <div className="database-warning">
        <strong>Security boundary</strong>
        <p>Wallet linking proves control of an address using a short-lived, single-use signed challenge. It does not grant contract roles, authorize credit issuance, or send transactions. The Master Admin wallet is protected from standard unlinking. Root-wallet rotation will require a separate two-step handoff and audit process.</p>
      </div>
    </section>
  );
}

export default WalletConnection;
