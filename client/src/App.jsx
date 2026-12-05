import { useEffect, useState } from "react";
import "./App.css";

const API_URL = "http://localhost:5000/api";

const apiFetch = (url, options = {}) => {
  const token = localStorage.getItem("carbonchain_token");
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
};

function App() {
  const [projects, setProjects] = useState([]);

  const [stats, setStats] = useState({
    totalCarbonCredits: 0,
    verifiedProjects: 0,
    creditsIssued: 0,
    creditsRetired: 0,
    tokenizedCredits: 0,
  });

  const [marketplace, setMarketplace] = useState([]);

  const [portfolio, setPortfolio] = useState({
    holdings: [],
    totalCredits: 0,
    totalSpent: 0,
  });

  const [trades, setTrades] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [cancellationRecords, setCancellationRecords] = useState([]);
  const [currentPage, setCurrentPage] = useState("dashboard");
  const [retirements, setRetirements] = useState([]);
  const [retirementRequests, setRetirementRequests] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [authData, setAuthData] = useState({ username: "", email: "", password: "" });
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState(null);
  const [managedUsers, setManagedUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [adminPortfolio, setAdminPortfolio] = useState({ holdings: [], totalCredits: 0, totalSpent: 0, accountCount: 0 });
  const [adminPortfolioLoading, setAdminPortfolioLoading] = useState(false);
  const [databaseOverview, setDatabaseOverview] = useState(null);
  const [databaseSelection, setDatabaseSelection] = useState([]);
  const [databasePreview, setDatabasePreview] = useState(null);
  const [databaseLoading, setDatabaseLoading] = useState(false);
  const [databaseConfirmation, setDatabaseConfirmation] = useState("");
  const [databaseResult, setDatabaseResult] = useState(null);
  const [legacyDemoAccount, setLegacyDemoAccount] = useState(null);
  const [legacyDemoReferences, setLegacyDemoReferences] = useState(null);
  const [legacyDemoLoading, setLegacyDemoLoading] = useState(false);
  const [blockchainStatus, setBlockchainStatus] = useState(null);
  const [blockchainOperations, setBlockchainOperations] = useState([]);
  const [blockchainRoles, setBlockchainRoles] = useState([]);
  const [blockchainBusy, setBlockchainBusy] = useState(false);
  const [approvalOperatorAddress, setApprovalOperatorAddress] = useState("");
  const [blockchainStatus, setBlockchainStatus] = useState(null);
  const [blockchainOperations, setBlockchainOperations] = useState([]);
  const [blockchainRoles, setBlockchainRoles] = useState([]);
  const [blockchainBusy, setBlockchainBusy] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [showMarketplace, setShowMarketplace] = useState(true);
  const [showPortfolio, setShowPortfolio] = useState(true);
  const [showTrades, setShowTrades] = useState(true);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [actionId, setActionId] = useState(null);

  const [formData, setFormData] = useState({
    name: "",
    type: "",
    location: "",
    description: "",
    carbonReduction: "",
    evidence: "",
  });

  const isStaff = ["reviewer", "admin", "master_admin"].includes(currentUser?.role);
  const isMasterAdmin = currentUser?.role === "master_admin";

  // =====================================================
  // FETCH PROJECTS
  // =====================================================

  const fetchProjects = async () => {
    try {
      const response = await apiFetch(`${API_URL}/projects`);

      if (!response.ok) {
        throw new Error("Failed to fetch projects");
      }

      const data = await response.json();

      setProjects(data);
    } catch (error) {
      console.error("Error fetching projects:", error);
      alert("Unable to connect to the CarbonChain server.");
    }
  };

  // =====================================================
  // FETCH STATS
  // =====================================================

  const fetchStats = async () => {
    try {
      const response = await apiFetch(`${API_URL}/stats`);

      if (!response.ok) {
        throw new Error("Failed to fetch statistics");
      }

      const data = await response.json();

      setStats(data);
    } catch (error) {
      console.error("Error fetching statistics:", error);
    }
  };

  // =====================================================
  // FETCH MARKETPLACE
  // =====================================================

  const fetchMarketplace = async () => {
    try {
      const response = await apiFetch(`${API_URL}/marketplace`);

      if (!response.ok) {
        throw new Error("Failed to fetch marketplace");
      }

      const data = await response.json();

      setMarketplace(data);
    } catch (error) {
      console.error("Error fetching marketplace:", error);
    }
  };

  // =====================================================
  // FETCH PORTFOLIO
  // =====================================================

  const fetchPortfolio = async () => {
    try {
      const response = await apiFetch(`${API_URL}/portfolio`);

      if (!response.ok) {
        throw new Error("Failed to fetch portfolio");
      }

      const data = await response.json();

      setPortfolio(data);
    } catch (error) {
      console.error("Error fetching portfolio:", error);
    }
  };

  // =====================================================
  // FETCH TRADES
  // =====================================================

  const fetchTrades = async () => {
    try {
      const response = await apiFetch(`${API_URL}/trades`);

      if (!response.ok) {
        throw new Error("Failed to fetch trades");
      }

      const data = await response.json();

      // The API returns { userId, username, trades }, not a bare array.
      setTrades(Array.isArray(data.trades) ? data.trades : []);
    } catch (error) {
      console.error("Error fetching trades:", error);
    }
  };

  // =====================================================
  // FETCH RETIREMENT HISTORY
  // =====================================================

  const fetchRetirements = async () => {
    try {
      const response = await apiFetch(`${API_URL}/retirements`);

      if (!response.ok) {
        throw new Error("Failed to fetch retirement history");
      }

      const data = await response.json();
      setRetirements(Array.isArray(data.retirements) ? data.retirements : []);
    } catch (error) {
      console.error("Error fetching retirement history:", error);
    }
  };

  const fetchRetirementRequests = async () => {
    try {
      const response = await apiFetch(`${API_URL}/retirement-requests`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Failed to load retirement requests.");
      setRetirementRequests(Array.isArray(data.requests) ? data.requests : []);
    } catch (error) { console.error(error); }
  };

  const fetchNotifications = async () => {
    try {
      const response = await apiFetch(`${API_URL}/notifications`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Failed to load notifications.");
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setUnreadNotifications(Number(data.unread || 0));
    } catch (error) { console.error(error); }
  };

  const fetchCancellationRecords = async () => {
    try {
      const response = await apiFetch(`${API_URL}/admin/project-cancellations`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Failed to load cancellation records.");
      setCancellationRecords(Array.isArray(data.cancellations) ? data.cancellations : []);
    } catch (error) { console.error(error); }
  };

  const markNotificationRead = async (notificationId) => {
    try {
      const response = await apiFetch(`${API_URL}/notifications/${notificationId}/read`, { method: "PATCH" });
      if (!response.ok) throw new Error("Unable to update notification.");
      await fetchNotifications();
    } catch (error) { alert(error.message); }
  };

  // =====================================================
  // REFRESH EVERYTHING
  // =====================================================

  const refreshData = async () => {
    await Promise.all([
      fetchProjects(),
      fetchStats(),
      fetchMarketplace(),
      fetchPortfolio(),
      fetchTrades(),
      fetchRetirements(),
      fetchRetirementRequests(),
      fetchNotifications(),
      ...(isStaff ? [fetchCancellationRecords()] : []),
    ]);

    setLoading(false);
  };

  const fetchManagedUsers = async () => {
    try {
      setUsersLoading(true);
      const response = await apiFetch(`${API_URL}/admin/users`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load registered accounts.");
      setManagedUsers(Array.isArray(data.users) ? data.users : []);
    } catch (error) {
      alert(error.message);
    } finally {
      setUsersLoading(false);
    }
  };

  const fetchAdminPortfolio = async () => {
    try {
      setAdminPortfolioLoading(true);
      const response = await apiFetch(`${API_URL}/admin/portfolio`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load platform portfolios.");
      setAdminPortfolio({
        holdings: Array.isArray(data.holdings) ? data.holdings : [],
        totalCredits: Number(data.totalCredits || 0),
        totalSpent: Number(data.totalSpent || 0),
        accountCount: Number(data.accountCount || 0),
      });
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setAdminPortfolioLoading(false);
    }
  };



  const fetchLegacyDemoAccount = async () => {
    try {
      const response=await apiFetch(API_URL+"/master-admin/database/legacy-demo");
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||"Unable to inspect legacy demo account.");
      setLegacyDemoAccount(data.account);setLegacyDemoReferences(data.references);
    }catch(error){console.error(error);alert(error.message);}
  };
  const removeLegacyDemoAccount = async () => {
    if(!legacyDemoAccount)return;
    const confirmation=window.prompt("This removes only the legacy Demo Buyer account and its linked personal records. A backup is created first. Type REMOVE DEMO BUYER to continue.");
    if(confirmation!=="REMOVE DEMO BUYER")return;
    try{
      setLegacyDemoLoading(true);
      const response=await apiFetch(API_URL+"/master-admin/database/legacy-demo",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({confirmation})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||"Unable to remove legacy demo account.");
      alert(data.message+" Backup: "+data.backupFile);
      setLegacyDemoAccount(null);setLegacyDemoReferences(null);
      await Promise.all([fetchDatabaseOverview(),fetchManagedUsers()]);
    }catch(error){alert(error.message);}
    finally{setLegacyDemoLoading(false);}
  };

  const fetchDatabaseOverview = async () => {
    try {
      setDatabaseLoading(true);
      const response = await apiFetch(API_URL + "/master-admin/database/overview");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load database overview.");
      setDatabaseOverview(data);
    } catch(error) { alert(error.message); }
    finally { setDatabaseLoading(false); }
  };
  const toggleDatabaseCategory = (key) => {
    setDatabaseSelection(current => current.includes(key) ? current.filter(item=>item!==key) : [...current,key]);
    setDatabasePreview(null); setDatabaseResult(null);
  };
  const previewDatabaseCleanup = async () => {
    try {
      setDatabaseLoading(true);
      const response=await apiFetch(API_URL+"/master-admin/database/preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({categories:databaseSelection})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||"Unable to preview cleanup.");
      setDatabasePreview(data);setDatabaseResult(null);
    }catch(error){alert(error.message);}finally{setDatabaseLoading(false);}
  };
  const runDatabaseCleanup = async () => {
    if(databaseConfirmation!=="DELETE SELECTED DATA")return alert("Type the exact confirmation phrase.");
    if(!window.confirm("This permanently deletes the selected records from the local CarbonChain database. A backup will be created first. Continue?"))return;
    try{
      setDatabaseLoading(true);
      const response=await apiFetch(API_URL+"/master-admin/database/cleanup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({categories:databaseSelection,confirmation:databaseConfirmation})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||"Database cleanup failed.");
      setDatabaseResult(data);setDatabasePreview(null);setDatabaseConfirmation("");
      await fetchDatabaseOverview();await refreshData();await fetchManagedUsers();
    }catch(error){alert(error.message);}finally{setDatabaseLoading(false);}
  };

  const changeUserRole = async (user, role) => {
    const action = role === "admin" ? "grant administrator access to" : "remove administrator access from";
    if (!window.confirm(`Are you sure you want to ${action} ${user.username}?`)) return;
    try {
      const response = await apiFetch(`${API_URL}/admin/users/${user.id}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to update account role.");
      await fetchManagedUsers();
      alert(data.message);
    } catch (error) {
      alert(error.message);
    }
  };
  const fetchBlockchain = async () => {
    try {
      const statusResponse = await apiFetch(API_URL + "/blockchain/status");
      const status = await statusResponse.json().catch(() => ({}));
      if (!statusResponse.ok) throw new Error(status.message || "Unable to load blockchain status.");
      setBlockchainStatus(status);
      const operationsResponse = await apiFetch(API_URL + "/blockchain/operations");
      const operations = await operationsResponse.json().catch(() => ({}));
      if (operationsResponse.ok) setBlockchainOperations(operations.operations || []);
      if (currentUser?.role === "master_admin") {
        const rolesResponse = await apiFetch(API_URL + "/master-admin/blockchain/roles");
        const roleData = await rolesResponse.json().catch(() => ({}));
        if (rolesResponse.ok) setBlockchainRoles(roleData.roles || []);
      }
    } catch (error) {
      console.error("Blockchain status:", error);
    }
  };

  const connectBlockchainWallet = async () => {
    if (!window.ethereum) return alert("No browser wallet was detected. Install or enable MetaMask, then reload CarbonChain.");
    try {
      setBlockchainBusy(true);
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const address = accounts?.[0];
      if (!address) throw new Error("No wallet account was selected.");
      const challengeResponse = await apiFetch(API_URL + "/blockchain/wallet/challenge", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }),
      });
      const challenge = await challengeResponse.json().catch(() => ({}));
      if (!challengeResponse.ok) throw new Error(challenge.message || "Could not start wallet verification.");
      const bytes = new TextEncoder().encode(challenge.message);
      const hexMessage = "0x" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      const signature = await window.ethereum.request({ method: "personal_sign", params: [hexMessage, address] });
      const verifyResponse = await apiFetch(API_URL + "/blockchain/wallet/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId, signature }),
      });
      const verified = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) throw new Error(verified.message || "Wallet verification failed.");
      await fetchBlockchain();
      alert("Wallet linked: " + verified.wallet.address);
    } catch (error) {
      alert(error.message || "Wallet connection was cancelled.");
    } finally { setBlockchainBusy(false); }
  };

  const submitBlockchainTransaction = async (transaction) => {
    if (!window.ethereum) throw new Error("A browser wallet is required to submit this transaction.");
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    const account = accounts?.[0];
    if (!account || account.toLowerCase() !== transaction.from.toLowerCase()) throw new Error("Select the linked wallet " + transaction.from + " in MetaMask before signing.");
    const currentChain = Number(BigInt(await window.ethereum.request({ method: "eth_chainId" })));
    if (currentChain !== Number(transaction.chainId)) throw new Error("Your wallet is on chain " + currentChain + ". Switch to configured chain ID " + transaction.chainId + " before continuing.");
    const txHash = await window.ethereum.request({ method: "eth_sendTransaction", params: [{
      from: transaction.from, to: transaction.to, data: transaction.data, value: transaction.value || "0x0",
    }] });
    return txHash;
  };

  const executeBlockchainOperation = async (operationId) => {
    try {
      setBlockchainBusy(true);
      const detailResponse = await apiFetch(API_URL + "/blockchain/operations/" + operationId);
      const detail = await detailResponse.json().catch(() => ({}));
      if (!detailResponse.ok || !detail.operation?.transaction) throw new Error(detail.message || "Transaction details are unavailable.");
      const txHash = await submitBlockchainTransaction(detail.operation.transaction);
      const confirmResponse = await apiFetch(API_URL + "/blockchain/operations/" + operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const confirmed = await confirmResponse.json().catch(() => ({}));
      if (!confirmResponse.ok) throw new Error(confirmed.message || "Transaction was sent but could not be reconciled. Keep the transaction hash: " + txHash);
      await Promise.all([fetchBlockchain(), refreshData()]);
      alert(confirmed.message + "\nTransaction: " + txHash);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const changeBlockchainRole = async (targetUserId, role, enabled) => {
    const action = enabled ? "grant " : "revoke ";
    if (!window.confirm("Master Admin will " + action + role + ". Continue?")) return;
    try {
      setBlockchainBusy(true);
      const response = await apiFetch(API_URL + "/master-admin/blockchain/role-intents", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId, role, enabled }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare role change.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirmResponse = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const confirmed = await confirmResponse.json().catch(() => ({}));
      if (!confirmResponse.ok) throw new Error(confirmed.message || "Role transaction sent but not reconciled. Hash: " + txHash);
      await fetchBlockchain();
      alert((enabled ? "Permission delegated." : "Permission revoked.") + " " + txHash);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const setBlockchainPause = async (action) => {
    if (!window.confirm(action === "pause" ? "Pause all contract transfers, issuance and retirement?" : "Unpause the contract?")) return;
    try {
      setBlockchainBusy(true);
      const response = await apiFetch(API_URL + "/master-admin/blockchain/control-intents", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare contract control.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirmResponse = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const confirmed = await confirmResponse.json().catch(() => ({}));
      if (!confirmResponse.ok) throw new Error(confirmed.message || "Control transaction sent but not reconciled. Hash: " + txHash);
      await fetchBlockchain(); alert(confirmed.message);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const fetchBlockchain = async () => {
    try {
      const response = await apiFetch(API_URL + "/blockchain/status");
      const status = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(status.message || "Unable to load blockchain status.");
      setBlockchainStatus(status);
      const opsResponse = await apiFetch(API_URL + "/blockchain/operations");
      const ops = await opsResponse.json().catch(() => ({}));
      if (opsResponse.ok) setBlockchainOperations(ops.operations || []);
      if (currentUser?.role === "master_admin") {
        const roleResponse = await apiFetch(API_URL + "/master-admin/blockchain/roles");
        const roleData = await roleResponse.json().catch(() => ({}));
        if (roleResponse.ok) setBlockchainRoles(roleData.roles || []);
      }
    } catch (error) { console.error("Blockchain status:", error); }
  };

  const connectBlockchainWallet = async () => {
    if (!window.ethereum) return alert("No browser wallet detected. Install or enable MetaMask.");
    try {
      setBlockchainBusy(true);
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const address = accounts?.[0];
      if (!address) throw new Error("No wallet account selected.");
      const response = await apiFetch(API_URL + "/blockchain/wallet/challenge", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }),
      });
      const challenge = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(challenge.message || "Could not create wallet challenge.");
      const bytes = new TextEncoder().encode(challenge.message);
      const message = "0x" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      const signature = await window.ethereum.request({ method: "personal_sign", params: [message, address] });
      const verify = await apiFetch(API_URL + "/blockchain/wallet/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId, signature }),
      });
      const result = await verify.json().catch(() => ({}));
      if (!verify.ok) throw new Error(result.message || "Wallet verification failed.");
      await fetchBlockchain();
      alert("Wallet linked: " + result.wallet.address);
    } catch (error) { alert(error.message || "Wallet connection cancelled."); }
    finally { setBlockchainBusy(false); }
  };

  const submitBlockchainTransaction = async (transaction) => {
    if (!window.ethereum) throw new Error("A browser wallet is required.");
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    if (!accounts?.[0] || accounts[0].toLowerCase() !== transaction.from.toLowerCase()) throw new Error("Select the linked wallet " + transaction.from + " in MetaMask.");
    const chainId = Number(BigInt(await window.ethereum.request({ method: "eth_chainId" })));
    if (chainId !== Number(transaction.chainId)) throw new Error("Switch MetaMask to chain ID " + transaction.chainId + " before signing.");
    return window.ethereum.request({ method: "eth_sendTransaction", params: [{
      from: transaction.from, to: transaction.to, data: transaction.data, value: transaction.value || "0x0",
    }] });
  };

  const sendAndConfirmBlockchainOperation = async (operationId, transaction, existingHash = null) => {
    let txHash = existingHash;
    if (!txHash) {
      txHash = await submitBlockchainTransaction(transaction);
      const submittedResponse = await apiFetch(API_URL + "/blockchain/operations/" + operationId + "/submitted", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const submitted = await submittedResponse.json().catch(() => ({}));
      if (!submittedResponse.ok) throw new Error(submitted.message || "Could not record the submitted transaction hash. Keep this hash: " + txHash);
    }
    let receipt = null;
    for (let attempt = 0; attempt < 90; attempt += 1) {
      receipt = await window.ethereum.request({ method: "eth_getTransactionReceipt", params: [txHash] });
      if (receipt) break;
      await new Promise(resolve => window.setTimeout(resolve, 2000));
    }
    if (!receipt) throw new Error("Transaction is still pending. Its hash has been saved as operation #" + operationId + ": " + txHash + ". Refresh the Blockchain page and retry confirmation later.");
    const response = await apiFetch(API_URL + "/blockchain/operations/" + operationId + "/confirm", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Transaction mined but reconciliation is pending. Hash: " + txHash);
    return { txHash, result };
  };

  const executeBlockchainOperation = async (id) => {
    try {
      setBlockchainBusy(true);
      const detailResponse = await apiFetch(API_URL + "/blockchain/operations/" + id);
      const detail = await detailResponse.json().catch(() => ({}));
      if (!detailResponse.ok || !detail.operation?.transaction) throw new Error(detail.message || "Transaction details unavailable.");
      const { txHash, result } = await sendAndConfirmBlockchainOperation(id, detail.operation.transaction, detail.operation.txHash || null);
      await Promise.all([fetchBlockchain(), refreshData()]);
      alert(result.message + "\\n" + txHash);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const changeBlockchainRole = async (targetUserId, role, enabled) => {
    if (!window.confirm((enabled ? "Grant " : "Revoke ") + role + "?")) return;
    try {
      setBlockchainBusy(true);
      const response = await apiFetch(API_URL + "/master-admin/blockchain/role-intents", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId, role, enabled }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare role change.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirm = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const result = await confirm.json().catch(() => ({}));
      if (!confirm.ok) throw new Error(result.message || "Role transaction sent but not reconciled. " + txHash);
      await fetchBlockchain();
      alert((enabled ? "Permission delegated. " : "Permission revoked. ") + txHash);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const setBlockchainPause = async (action) => {
    if (!window.confirm(action === "pause" ? "Pause contract transfers, issuance and retirement?" : "Unpause the contract?")) return;
    try {
      setBlockchainBusy(true);
      const response = await apiFetch(API_URL + "/master-admin/blockchain/control-intents", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare contract control.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirm = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const result = await confirm.json().catch(() => ({}));
      if (!confirm.ok) throw new Error(result.message || "Control transaction sent but not reconciled. " + txHash);
      await fetchBlockchain(); alert(result.message);
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  const approveBlockchainOperator = async () => {
    try {
      setBlockchainBusy(true);
      const response = await apiFetch(API_URL + "/blockchain/approval-intents", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatorAddress: approvalOperatorAddress, approved: true }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare operator approval.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirm = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const result = await confirm.json().catch(() => ({}));
      if (!confirm.ok) throw new Error(result.message || "Approval sent but not reconciled. " + txHash);
      setApprovalOperatorAddress(""); await fetchBlockchain(); alert("Operator approval confirmed.");
    } catch (error) { alert(error.message); }
    finally { setBlockchainBusy(false); }
  };

  useEffect(() => {
    const restoreSession = async () => {
      if (!localStorage.getItem("carbonchain_token")) { setLoading(false); return; }
      try {
        const response = await apiFetch(`${API_URL}/auth/me`);
        if (!response.ok) throw new Error("Session expired");
        const data = await response.json();
        setCurrentUser(data.user);
        await refreshData();
      } catch (error) {
        localStorage.removeItem("carbonchain_token");
        setCurrentUser(null);
        setLoading(false);
      }
    };
    restoreSession();
  }, []);

  useEffect(() => {
    if (currentUser) fetchBlockchain();
    else { setBlockchainStatus(null); setBlockchainOperations([]); setBlockchainRoles([]); }
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser) fetchBlockchain();
    else { setBlockchainStatus(null); setBlockchainOperations([]); setBlockchainRoles([]); }
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser?.role === "master_admin") fetchManagedUsers();
    else setManagedUsers([]);
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser?.role === "master_admin" && currentPage === "accounts") { fetchDatabaseOverview(); fetchLegacyDemoAccount(); }
  }, [currentUser?.id, currentUser?.role, currentPage]);

  useEffect(() => {
    if (["admin", "master_admin"].includes(currentUser?.role)) fetchAdminPortfolio();
    else setAdminPortfolio({ holdings: [], totalCredits: 0, totalSpent: 0, accountCount: 0 });
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (["admin", "master_admin"].includes(currentUser?.role)) fetchCancellationRecords();
    else setCancellationRecords([]);
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (!currentUser) return undefined;
    // Keep independently logged-in accounts in sync after trades or admin actions.
    const syncLiveData = () => {
      fetchNotifications();
      fetchStats();
      fetchTrades();
      fetchPortfolio();
      if (["admin", "master_admin", "reviewer"].includes(currentUser.role)) fetchAdminPortfolio();
    };
    const timer = window.setInterval(syncLiveData, 8000);
    return () => window.clearInterval(timer);
  }, [currentUser?.id, currentUser?.role]);

  // =====================================================
  // FORM
  // =====================================================

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const resetForm = () => {
    setEditingProjectId(null);
    setFormData({
      name: "",
      type: "",
      location: "",
      description: "",
      carbonReduction: "",
      evidence: "",
    });
  };

  // =====================================================
  // REGISTER PROJECT
  // =====================================================

  const handleSubmit = async (e) => {
    e.preventDefault();

    try {
      setSubmitting(true);
      const wasEditing = Boolean(editingProjectId);

      const response = await apiFetch(editingProjectId ? `${API_URL}/projects/${editingProjectId}` : `${API_URL}/projects`, {
        method: editingProjectId ? "PUT" : "POST",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          ...formData,
          carbonReduction: Number(formData.carbonReduction),
          ...(isStaff ? { auditReason: window.prompt("Reason for this administrative project edit:") || "Administrative project update" } : {}),
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.message || "Failed to register project"
        );
      }

      resetForm();

      setShowForm(false);

      await refreshData();

      alert(wasEditing ? "Project updated. Run evidence screening again." : "Project registered successfully.");
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditProject = (project) => {
    setEditingProjectId(project.id);
    setFormData({ name: project.name, type: project.type, location: project.location, description: project.description, carbonReduction: String(project.carbonReduction), evidence: project.evidence });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleAuthChange = (event) => setAuthData({ ...authData, [event.target.name]: event.target.value });

  const handleAuthSubmit = async (event) => {
    event.preventDefault();
    try {
      setAuthSubmitting(true);
      const response = await apiFetch(`${API_URL}/auth/${authMode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(authData) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to authenticate.");
      localStorage.setItem("carbonchain_token", data.token);
      setCurrentUser(data.user);
      setCurrentPage("dashboard");
      setAuthData({ username: "", email: "", password: "" });
      await refreshData();
    } catch (error) { alert(error.message); }
    finally { setAuthSubmitting(false); }
  };

  const handleLogout = async () => {
    try { await apiFetch(`${API_URL}/auth/logout`, { method: "POST" }); } catch (error) { console.error(error); }
    localStorage.removeItem("carbonchain_token");
    setCurrentUser(null);
    setCurrentPage("dashboard");
    setProjects([]);
    setPortfolio({ holdings: [], totalCredits: 0, totalSpent: 0 });
    setTrades([]);
    setRetirements([]);
    setLoading(false);
  };
  // =====================================================
  // PROJECT ACTION
  // =====================================================

  const performAction = async (
    id,
    action,
    successMessage,
    body = null
  ) => {
    try {
      setActionId(`${action}-${id}`);

      const response = await apiFetch(
        `${API_URL}/projects/${id}/${action}`,
        {
          method: "PUT",
          ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.message || `Failed to ${action} project`
        );
      }

      await refreshData();

      alert(successMessage);
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setActionId(null);
    }
  };

  const issueProjectCredits = async (project) => {
    const input = window.prompt("Enter approved credits to issue. Estimated reduction: " + project.carbonReduction + " tCO₂e", String(project.carbonReduction));
    if (input === null) return;
    const credits = Number(input);
    if (!Number.isFinite(credits) || credits <= 0) return alert("Enter a valid positive credit quantity.");
    await performAction(project.id, "issue", credits + " carbon credits issued.", { credits });
  };

  const tokenizeProject = async (project) => {
    const input = window.prompt("Set initial selling price per credit (₹).", "500");
    if (input === null) return;
    const pricePerCredit = Number(input);
    if (!Number.isFinite(pricePerCredit) || pricePerCredit <= 0) return alert("Enter a valid price greater than zero.");
    if (blockchainStatus?.enabled) {
      try {
        setActionId("tokenize-" + project.id);
        const response = await apiFetch(API_URL + "/blockchain/issuance-intents", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, pricePerCredit }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Could not prepare blockchain issuance.");
        const txHash = await submitBlockchainTransaction(data.transaction);
        const confirmResponse = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
        });
        const confirmed = await confirmResponse.json().catch(() => ({}));
        if (!confirmResponse.ok) throw new Error(confirmed.message || "Issuance was sent but not reconciled. Transaction: " + txHash);
        await Promise.all([refreshData(), fetchBlockchain()]);
        alert("On-chain issuance confirmed. " + txHash);
      } catch (error) { alert(error.message); }
      finally { setActionId(null); }
      return;
    }
    await performAction(project.id, "tokenize", "Credits tokenized and listed at the admin-set price.", { pricePerCredit });
  };

  const updateCreditPrice = async (item) => {
    const input = window.prompt("Current price ₹" + item.pricePerCredit + ". Enter new price per credit:", String(item.pricePerCredit));
    if (input === null) return;
    const pricePerCredit = Number(input);
    if (!Number.isFinite(pricePerCredit) || pricePerCredit <= 0) return alert("Enter a valid price greater than zero.");
    const reason = window.prompt("Reason for price change (optional):") || "";
    try {
      setActionId("price-" + item.tokenId);
      const response = await apiFetch(`${API_URL}/credits/${encodeURIComponent(item.tokenId)}/price`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({pricePerCredit,reason}) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to update price.");
      await refreshData(); alert(data.message);
    } catch (error) { alert(error.message); } finally { setActionId(null); }
  };

  const reviewRetirementRequest = async (request, decision) => {
    const reviewNote = window.prompt(decision === "approve" ? "Approval note (optional):" : "Reason for rejection:");
    if (reviewNote === null) return;
    try {
      setActionId("retirement-review-" + request.id);
      const response = await apiFetch(`${API_URL}/retirement-requests/${request.id}/review`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({decision,reviewNote}) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to review retirement request.");
      await refreshData(); alert(data.message + (data.retirementReference ? "\nReference: " + data.retirementReference : ""));
    } catch (error) { alert(error.message); } finally { setActionId(null); }
  };

  // =====================================================
  // RUN PYTHON EVIDENCE SCREENING
  // =====================================================

  const assessProject = async (id) => {
    try {
      setActionId(`assess-${id}`);

      const response = await apiFetch(`${API_URL}/projects/${id}/assess`, {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.message || "Evidence screening failed.");
      }

      await refreshData();

      const result = data.assessment;
      alert(
        `Screening result: ${result.assessment_status.replaceAll("_", " ")}\n\n` +
        result.recommendations.join("\n") +
        "\n\nThis is a completeness check only. Human review is still required."
      );
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setActionId(null);
    }
  };

  // =====================================================
  // DELETE PROJECT
  // =====================================================

  const handleDelete = async (project) => {
    const id = typeof project === "object" ? project.id : project;
    const name = typeof project === "object" ? project.name : "this project";
    const isAdminCancellation = ["admin", "master_admin"].includes(currentUser?.role);
    let reason = "";
    if (isAdminCancellation) {
      if (!window.confirm(`Cancel "${name}"? It will be removed from the marketplace, active balances will be reversed, and affected accounts will be notified. Completed retirements remain permanent.`)) return;
      reason = window.prompt("Enter the reason for cancelling this project (at least 5 characters):") || "";
      if (reason.trim().length < 5) return alert("Cancellation requires a reason of at least 5 characters.");
    } else if (!window.confirm(`Delete "${name}"? Projects with transaction or review history require administrator cancellation.`)) return;

    try {
      setActionId(`delete-${id}`);
      const response = await apiFetch(`${API_URL}/projects/${id}`, {
        method: "DELETE",
        ...(isAdminCancellation ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) } : {}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to delete or cancel project.");
      await refreshData();
      alert(data.message || "Project removed.");
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setActionId(null);
    }
  };

  // =====================================================
  // BUY CARBON CREDITS
  // =====================================================

  const handleBuyCredits = async (tokenId, availableCredits) => {
    const input = window.prompt(
      `How many carbon credits do you want to buy?\n\nAvailable: ${availableCredits} tCO₂e`
    );

    if (input === null) {
      return;
    }

    const quantity = Number(input);

    if (
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      alert("Please enter a valid positive number.");
      return;
    }

    if (quantity > availableCredits) {
      alert("You cannot buy more credits than are available.");
      return;
    }

    try {
      setActionId(`buy-${tokenId}`);

      if (blockchainStatus?.enabled) {
        const response = await apiFetch(API_URL + "/blockchain/marketplace/transfer-intents", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tokenId, credits: quantity }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Could not request an on-chain transfer.");
        await fetchBlockchain();
        alert("Transfer request created. The seller must open the Blockchain page and sign operation #" + data.transaction.operationId + ". Payment is not processed by this prototype.");
        return;
      }
      const response = await apiFetch(`${API_URL}/marketplace/buy`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenId, credits: quantity }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Failed to purchase credits");
      await refreshData();
      alert(`Purchase successful!\n\nCredits purchased: ${data.creditsPurchased} tCO₂e\nTotal amount: ₹${data.totalAmount}`);
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally {
      setActionId(null);
    }
  };

  // Buyers request retirement; an administrator approves and executes it.
  const handleRetireCredits = async (holding) => {
    const input = window.prompt("Credits to submit for retirement review. Owned: " + holding.creditsOwned + " tCO₂e");
    if (input === null) return;
    const quantity = Number(input);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > Number(holding.creditsOwned)) return alert("Enter a valid quantity within your owned balance.");
    const reason = window.prompt("Reason for retirement (optional):") || "";
    try {
      setActionId("retire-" + holding.tokenId);
      const response = await apiFetch(`${API_URL}/retirement-requests`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({tokenId:holding.tokenId,credits:quantity,reason:reason.trim() || null}) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Failed to submit retirement request.");
      await refreshData(); alert(data.message);
    } catch (error) { alert(error.message); } finally { setActionId(null); }
  };

  // =====================================================
  const executeHolderRetirement = async (request) => {
    try {
      setActionId("retire-chain-" + request.id);
      const response = await apiFetch(API_URL + "/blockchain/retirement-intents/" + request.id);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare retirement.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirm = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const result = await confirm.json().catch(() => ({}));
      if (!confirm.ok) throw new Error(result.message || "Burn sent but not reconciled. Hash: " + txHash);
      await Promise.all([refreshData(), fetchBlockchain()]);
      alert("Retirement confirmed on-chain. " + txHash);
    } catch (error) { alert(error.message); }
    finally { setActionId(null); }
  };

  const executeDelegatedRetirement = async (request) => {
    try {
      setActionId("retire-delegated-" + request.id);
      const response = await apiFetch(API_URL + "/blockchain/retirement-operator-intents/" + request.id, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not prepare delegated retirement.");
      const txHash = await submitBlockchainTransaction(data.transaction);
      const confirm = await apiFetch(API_URL + "/blockchain/operations/" + data.transaction.operationId + "/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash }),
      });
      const result = await confirm.json().catch(() => ({}));
      if (!confirm.ok) throw new Error(result.message || "Burn sent but not reconciled. Hash: " + txHash);
      await Promise.all([refreshData(), fetchBlockchain()]);
      alert("Delegated retirement confirmed. " + txHash);
    } catch (error) { alert(error.message); }
    finally { setActionId(null); }
  };

  // STATUS CLASS
  // =====================================================

  const getStatusClass = (status) => {
    if (status === "Verified") {
      return "verified";
    }

    if (status === "Issued") {
      return "issued";
    }

    if (status === "Tokenized") {
      return "tokenized";
    }

    if (status === "Retired") {
      return "retired";
    }
    if (status === "Cancelled") return "cancelled";

    return "pending";
  };

  // =====================================================
  // LOADING
  // =====================================================

  if (loading) {
    return (
      <div className="app">
        <header>
          <h1>CarbonChain</h1>
          <p>
            Carbon-credit management prototype with simulated issuance and trading
          </p>
        </header>

        <main>
          <div className="empty">
            <h2>Loading CarbonChain...</h2>
            <p>Connecting to the CarbonChain server.</p>
          </div>
        </main>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="app auth-app">
        <header><h1>CarbonChain</h1><p>Environmental projects and carbon-credit management</p></header>
        <main className="auth-main">
          <form className="auth-card" onSubmit={handleAuthSubmit}>
            <h2>{authMode === "login" ? "Welcome back" : "Create your CarbonChain account"}</h2>
            <p>{authMode === "login" ? "Log in to continue to your dashboard." : "Join CarbonChain to register and manage environmental projects."}</p>
            {authMode === "register" && <><label htmlFor="auth-username">Full name</label><input id="auth-username" name="username" value={authData.username} onChange={handleAuthChange} minLength="2" maxLength="50" required /></>}
            <label htmlFor="auth-email">Email address</label>
            <input id="auth-email" type="email" name="email" value={authData.email} onChange={handleAuthChange} autoComplete="email" required />
            <label htmlFor="auth-password">Password</label>
            <input id="auth-password" type="password" name="password" value={authData.password} onChange={handleAuthChange} minLength="8" autoComplete={authMode === "login" ? "current-password" : "new-password"} required />
            {authMode === "register" && <small className="auth-hint">Use at least 8 characters. Passwords are securely hashed before storage.</small>}
            <button className="submit-btn" type="submit" disabled={authSubmitting}>{authSubmitting ? "Please wait..." : authMode === "login" ? "Log in" : "Create account"}</button>
            <button className="auth-switch" type="button" onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}>{authMode === "login" ? "New to CarbonChain? Create an account" : "Already registered? Log in"}</button>
          </form>
        </main>
      </div>
    );
  }
  // =====================================================
  // UI
  // =====================================================

  return (
    <div className="app">

      {/* =================================================
          HEADER
      ================================================= */}

      <header>
        <h1>CarbonChain</h1>

        <p>
          Carbon-credit management prototype with simulated issuance and trading
        </p>
        <div className="demo-user-control">
          <span>Signed in as <strong>{currentUser.username}</strong> ({currentUser.role.replaceAll("_", " ")})</span>
          <button type="button" onClick={handleLogout}>Log out</button>
        </div>
      </header>

      <main>

        {/* =================================================
            DASHBOARD
        ================================================= */}

        <nav className="main-nav" aria-label="Main navigation">
          {[
            ["dashboard", "Dashboard"],
            ["projects", isStaff ? "Project Management" : "My Projects"],
            ["marketplace", "Marketplace"],
            ["portfolio", isStaff ? "Platform Portfolios" : "My Portfolio"],
            ["transactions", "Transactions"],
            ["retirement", "Retirements"],
            ["notifications", `Notifications${unreadNotifications ? ` (${unreadNotifications})` : ""}`],
            ["blockchain", "Blockchain"],
            ...(isStaff ? [["cancellations", "Cancellation Log"]] : []),
            ["blockchain", "Blockchain"],
            ...(isMasterAdmin ? [["accounts", "Accounts"]] : []),
          ].map(([page, label]) => (
            <button key={page} type="button" className={currentPage === page ? "active" : ""} onClick={() => setCurrentPage(page)}>{label}</button>
          ))}
        </nav>
        <h2>{({
          dashboard: isMasterAdmin ? "Master Admin Dashboard" : isStaff ? "Admin Dashboard" : "My Dashboard",
          projects: isStaff ? "Project Management" : "My Environmental Projects",
          marketplace: "Carbon Credit Marketplace",
          portfolio: isStaff ? "Platform Credit Portfolios" : "My Carbon Portfolio",
          transactions: isStaff ? "Platform Trading History" : "My Trading History",
          retirement: "Retirement Management",
          notifications: "Notifications",
          cancellations: "Project Cancellation Log",
          accounts: "Account Management",
          blockchain: "Blockchain & Wallet Governance",
          blockchain: "Blockchain & Wallet Governance",
        })[currentPage]}</h2>

        {currentPage === "blockchain" && (
          <section className="section-card">
            <div className="section-header">
              <h2>Blockchain connection</h2>
              <button type="button" onClick={fetchBlockchain} disabled={blockchainBusy}>Refresh status</button>
            </div>
            <p><strong>Status:</strong> {blockchainStatus?.message || "Checking blockchain configuration..."}</p>
            <p><strong>Mode:</strong> {blockchainStatus?.enabled ? "Enabled" : "Disabled"} · <strong>Network:</strong> {blockchainStatus?.chainId || "Not configured"}</p>
            {blockchainStatus?.contractAddress && <p><strong>Contract:</strong> <code>{blockchainStatus.contractAddress}</code></p>}
            {blockchainStatus?.masterAdmin && <p><strong>Immutable Master Admin:</strong> <code>{blockchainStatus.masterAdmin}</code></p>}
            <p><strong>Linked wallet:</strong> {blockchainStatus?.wallet?.address ? <code>{blockchainStatus.wallet.address}</code> : "No wallet linked"}</p>
            <div className="action-row">
              <button type="button" onClick={connectBlockchainWallet} disabled={blockchainBusy}>Connect / verify wallet</button>
              {blockchainStatus?.wallet && <button type="button" className="secondary" onClick={async()=>{await apiFetch(API_URL+"/blockchain/wallet",{method:"DELETE"});await fetchBlockchain();}} disabled={blockchainBusy}>Unlink wallet</button>}
            </div>
            <p className="muted">Wallet signatures prove ownership. CarbonChain never asks for or stores your seed phrase or private key. A wallet transaction is only sent after MetaMask asks you to approve it.</p>
            {blockchainStatus?.enabled && !blockchainStatus?.connected && <p className="warning">Blockchain mode is enabled, but the configured RPC or contract could not be verified. Do not submit transactions until this is resolved.</p>}
            <hr />
            <div className="section-header"><h3>Transactions awaiting your wallet</h3><button type="button" onClick={fetchBlockchain} disabled={blockchainBusy}>Refresh</button></div>
            {blockchainOperations.length === 0 ? <p>No pending blockchain operations for this account.</p> : (
              <div className="table-wrap"><table><thead><tr><th>Operation</th><th>ID</th><th>Wallet that must sign</th><th>Action</th></tr></thead><tbody>
                {blockchainOperations.map(op=><tr key={op.id}><td>{op.operationType.replaceAll("_"," ")}</td><td>#{op.id}</td><td><code>{op.transaction?.from}</code></td><td><button type="button" onClick={()=>executeBlockchainOperation(op.id)} disabled={blockchainBusy}>Review & sign</button></td></tr>)}
              </tbody></table></div>
            )}
            {isMasterAdmin && (
              <>
                <hr />
                <div className="section-header"><h3>Master Admin contract controls</h3></div>
                <p>Only the immutable Master Admin wallet can delegate or revoke on-chain roles. Admins and Reviewers cannot change this authority.</p>
                <div className="action-row">
                  <button type="button" onClick={()=>setBlockchainPause("pause")} disabled={blockchainBusy || !blockchainStatus?.connected || blockchainStatus?.paused}>Emergency pause</button>
                  <button type="button" onClick={()=>setBlockchainPause("unpause")} disabled={blockchainBusy || !blockchainStatus?.connected || !blockchainStatus?.paused}>Unpause</button>
                </div>
                <h3>Operational role delegation</h3>
                {blockchainRoles.length === 0 ? <p>Connect the Master Admin root wallet and refresh to load verified wallet accounts.</p> : (
                  <div className="table-wrap"><table><thead><tr><th>Account</th><th>Application role</th><th>Wallet</th><th>On-chain permissions</th></tr></thead><tbody>
                    {blockchainRoles.map(account=><tr key={account.id}><td>{account.username}</td><td>{account.role}</td><td>{account.address ? <code>{account.address}</code> : "Not linked"}</td><td>{account.address ? ["ADMIN_ROLE","REVIEWER_ROLE","ISSUER_ROLE","MARKET_OPERATOR_ROLE","RETIREMENT_OPERATOR_ROLE"].map(role=><div key={role} className="role-control"><span>{role.replace("_ROLE","")}</span><button type="button" onClick={()=>changeBlockchainRole(account.id,role,!account.assigned?.[role])} disabled={blockchainBusy || account.role==="master_admin"}>{account.assigned?.[role] ? "Revoke" : "Grant"}</button><strong>{account.assigned?.[role] ? "Active" : "Off"}</strong></div>) : "Wallet verification required"}</td></tr>)}
                  </tbody></table></div>
                )}
              </>
            )}
          </section>
        )}

        {currentPage === "blockchain" && (
          <section className="section-card">
            <div className="section-header"><h2>Blockchain connection</h2><button type="button" onClick={fetchBlockchain} disabled={blockchainBusy}>Refresh</button></div>
            <p><strong>Status:</strong> {blockchainStatus?.message || "Checking configuration..."}</p>
            <p><strong>Mode:</strong> {blockchainStatus?.enabled ? "Enabled" : "Disabled"} · <strong>Chain ID:</strong> {blockchainStatus?.chainId || "Not configured"}</p>
            {blockchainStatus?.contractAddress && <p><strong>Contract:</strong> <code>{blockchainStatus.contractAddress}</code></p>}
            {blockchainStatus?.masterAdmin && <p><strong>Immutable Master Admin:</strong> <code>{blockchainStatus.masterAdmin}</code></p>}
            <p><strong>Verified wallet:</strong> {blockchainStatus?.wallet?.address ? <code>{blockchainStatus.wallet.address}</code> : "Not linked"}</p>
            <div className="action-row">
              <button type="button" onClick={connectBlockchainWallet} disabled={blockchainBusy}>Connect / verify wallet</button>
              {blockchainStatus?.wallet && <button type="button" className="secondary" onClick={async()=>{await apiFetch(API_URL+"/blockchain/wallet",{method:"DELETE"});await fetchBlockchain();}} disabled={blockchainBusy}>Unlink wallet</button>}
            </div>
            <p className="muted">Wallet signatures prove ownership. CarbonChain never asks for or stores seed phrases or private keys. Every transaction is shown in MetaMask before it is sent.</p>
            {blockchainStatus?.enabled && !blockchainStatus?.connected && <p className="warning">Blockchain mode is enabled but RPC or contract verification failed. Do not submit transactions until this is fixed.</p>}
            {blockchainStatus?.wallet && <div className="approval-box">
              <h3>Approve a delegated operator</h3>
              <p>Only approve an operator wallet you trust. This is separate from Master Admin role delegation and can be revoked by the holder.</p>
              <input value={approvalOperatorAddress} onChange={event=>setApprovalOperatorAddress(event.target.value)} placeholder="Operator wallet address" />
              <button type="button" onClick={approveBlockchainOperator} disabled={blockchainBusy || !approvalOperatorAddress.trim()}>Approve operator in wallet</button>
            </div>}
            <hr />
            <div className="section-header"><h3>Transactions awaiting your wallet</h3><button type="button" onClick={fetchBlockchain} disabled={blockchainBusy}>Refresh operations</button></div>
            {blockchainOperations.length === 0 ? <p>No pending operations for this account.</p> : <div className="table-wrap"><table><thead><tr><th>Operation</th><th>ID</th><th>Signing wallet</th><th>Action</th></tr></thead><tbody>
              {blockchainOperations.map(op=><tr key={op.id}><td>{op.operationType.replaceAll("_"," ")}</td><td>#{op.id}</td><td><code>{op.transaction?.from}</code></td><td><button type="button" onClick={()=>executeBlockchainOperation(op.id)} disabled={blockchainBusy}>Review & sign</button></td></tr>)}
            </tbody></table></div>}
            {isMasterAdmin && <>
              <hr /><div className="section-header"><h3>Master Admin contract controls</h3></div>
              <p>Only the immutable Master Admin root wallet can delegate or revoke on-chain roles. Admins and Reviewers cannot alter this authority.</p>
              <div className="action-row">
                <button type="button" onClick={()=>setBlockchainPause("pause")} disabled={blockchainBusy || !blockchainStatus?.connected || blockchainStatus?.paused}>Emergency pause</button>
                <button type="button" onClick={()=>setBlockchainPause("unpause")} disabled={blockchainBusy || !blockchainStatus?.connected || !blockchainStatus?.paused}>Unpause</button>
              </div>
              <h3>Delegate or revoke operational roles</h3>
              {blockchainRoles.length===0 ? <p>Connect the Master Admin root wallet and refresh to load account wallets.</p> : <div className="table-wrap"><table><thead><tr><th>Account</th><th>App role</th><th>Wallet</th><th>On-chain roles</th></tr></thead><tbody>
                {blockchainRoles.map(account=><tr key={account.id}><td>{account.username}</td><td>{account.role}</td><td>{account.address?<code>{account.address}</code>:"Not linked"}</td><td>{account.address?["ADMIN_ROLE","REVIEWER_ROLE","ISSUER_ROLE","MARKET_OPERATOR_ROLE","RETIREMENT_OPERATOR_ROLE"].map(role=><div className="role-control" key={role}><span>{role.replace("_ROLE","")}</span><button type="button" onClick={()=>changeBlockchainRole(account.id,role,!account.assigned?.[role])} disabled={blockchainBusy}>{account.assigned?.[role]?"Revoke":"Grant"}</button><strong>{account.assigned?.[role]?"Active":"Off"}</strong></div>):"Wallet verification required"}</td></tr>)}
              </tbody></table></div>}
            </>}
          </section>
        )}

        {currentPage === "dashboard" && (
        <div className="stats">

          <div className="card">
            <h3>Total Carbon Credits</h3>
            <p>
              {stats.totalCarbonCredits} tCO₂e
            </p>
          </div>

          <div className="card">
            <h3>Verified Projects</h3>
            <p>
              {stats.verifiedProjects}
            </p>
          </div>

          <div className="card">
            <h3>Credits Issued</h3>
            <p>
              {stats.creditsIssued} tCO₂e
            </p>
          </div>

          <div className="card">
            <h3>Credits Tokenized</h3>
            <p>{stats.tokenizedCredits} tCO₂e</p>
          </div>

          <div className="card">
            <h3>Credits Retired</h3>
            <p>
              {stats.creditsRetired} tCO₂e
            </p>
          </div>

          <div className="card">
            <h3>Completed Purchases</h3>
            <p>{stats.completedTransactions || 0}</p>
          </div>

          <div className="card">
            <h3>Trading Volume</h3>
            <p>₹{Number(stats.transactionVolume || 0).toLocaleString("en-IN")}</p>
          </div>

        </div>
        )}


        {currentPage === "accounts" && isMasterAdmin && legacyDemoAccount && (
          <section className="project-section database-control-section">
            <div className="section-header">
              <div><h2>Legacy Demo Account</h2><p>This is the old built-in Demo Buyer record, not a registered user. It is no longer needed for normal CarbonChain operation.</p></div>
              <span className="role-badge">Legacy account</span>
            </div>
            <div className="database-warning">
              <p><strong>{legacyDemoAccount.username}</strong> · Database account ID: {legacyDemoAccount.id}</p>
              <p>Linked records: {legacyDemoReferences ? Object.entries(legacyDemoReferences).map(([key,value])=>key.replace(/_/g," ")+": "+value).join(" · ") : "Loading..."}</p>
              <p>A backup is created first. Only this exact legacy account and its linked personal records are removed. Projects are preserved.</p>
              <button type="button" className="delete-btn" disabled={legacyDemoLoading} onClick={removeLegacyDemoAccount}>{legacyDemoLoading?"Removing...":"Remove legacy Demo Buyer account"}</button>
            </div>
          </section>
        )}

        {currentPage === "accounts" && isMasterAdmin && (
          <section className="admin-users-section">
            <div className="section-header">
              <div><h2>Master Admin: Account Management</h2><p>Only you can grant or remove administrator privileges.</p></div>
              <button type="button" onClick={fetchManagedUsers} disabled={usersLoading}>{usersLoading ? "Refreshing..." : "Refresh Accounts"}</button>
            </div>
            {usersLoading ? <p>Loading registered accounts...</p> : (
              <div className="admin-users-list">
                {managedUsers.map((user) => (
                  <div className="admin-user-row" key={user.id}>
                    <div><strong>{user.username}</strong><small>{user.email}</small></div>
                    <span className={`role-badge role-${user.role}`}>{user.role.replace("_", " ")}</span>
                    {user.role === "master_admin" ? <span className="master-admin-label">Protected master account</span> : (
                      <button type="button" onClick={() => changeUserRole(user, user.role === "admin" ? "user" : "admin")}>
                        {user.role === "admin" ? "Remove Adminship" : "Make Admin"}
                      </button>
                    )}
                  </div>
                ))}
                {managedUsers.length === 0 && <p>No registered accounts found.</p>}
              </div>
            )}
          </section>
        )}


        {currentPage === "accounts" && isMasterAdmin && (
          <section className="project-section database-control-section">
            <div className="section-header">
              <div><h2>Database Control Centre</h2><p className="section-note">Destructive maintenance tools for the local SQLite database. Application source code is never deleted.</p></div>
              <button type="button" onClick={fetchDatabaseOverview} disabled={databaseLoading}>{databaseLoading ? "Refreshing..." : "Refresh Database"}</button>
            </div>
            <div className="stats database-count-grid">
              {databaseOverview && Object.entries(databaseOverview.counts).filter(([key])=>key!=="data_reset_audit").map(([key,value])=>(
                <div className="card" key={key}><h3>{key.replace(/_/g," ")}</h3><p>{Number(value).toLocaleString("en-IN")}</p></div>
              ))}
            </div>
            <div className="database-warning">
              <strong>Safety first</strong>
              <p>Every cleanup creates a timestamped SQLite backup before deleting anything. Deletion runs in a database transaction. If it fails, the database changes are rolled back.</p>
              <p><strong>Projects, credits and evidence</strong> is a linked cleanup bundle. It also removes associated trades, portfolios, retirements, assessments, price history and project audit records to avoid broken references.</p>
            </div>
            <h3>Select data to clear</h3>
            <div className="database-category-list">
              {(databaseOverview?.categories||[]).map(category=>(
                <label className="database-category" key={category.key}>
                  <input type="checkbox" checked={databaseSelection.includes(category.key)} onChange={()=>toggleDatabaseCategory(category.key)}/>
                  <span><strong>{category.label}</strong><small>{category.description}</small></span>
                </label>
              ))}
            </div>
            <div className="project-actions">
              <button type="button" onClick={previewDatabaseCleanup} disabled={databaseLoading||databaseSelection.length===0}>Preview selected cleanup</button>
              <button type="button" onClick={()=>{setDatabaseSelection(["projectData","trading","retirements","notifications","audit","assessments","priceHistory"]);setDatabasePreview(null);setDatabaseResult(null);}}>Development reset (keep all accounts)</button>
              <button type="button" onClick={()=>{setDatabaseSelection(["projectData","trading","retirements","notifications","audit","assessments","priceHistory","otherAccounts"]);setDatabasePreview(null);setDatabaseResult(null);}}>Reset project data and other accounts</button>
            </div>
            {databasePreview&&(
              <div className="database-preview">
                <h3>Cleanup preview</h3>
                <p><strong>{databasePreview.totalRows.toLocaleString("en-IN")} rows</strong> will be deleted across these tables:</p>
                <ul>{Object.entries(databasePreview.counts).map(([table,count])=><li key={table}>{table.replace(/_/g," ")}: <strong>{Number(count).toLocaleString("en-IN")}</strong></li>)}</ul>
                <p>Review the counts carefully before continuing.</p>
                <label>Type <strong>DELETE SELECTED DATA</strong> to confirm</label>
                <input value={databaseConfirmation} onChange={event=>setDatabaseConfirmation(event.target.value)} placeholder="DELETE SELECTED DATA"/>
                <button type="button" className="delete-btn" disabled={databaseLoading||databaseConfirmation!=="DELETE SELECTED DATA"} onClick={runDatabaseCleanup}>{databaseLoading?"Clearing...":"Permanently clear selected data"}</button>
              </div>
            )}
            {databaseResult&&(
              <div className="database-result">
                <h3>Cleanup completed</h3><p>{databaseResult.message}</p>
                <p><strong>Backup created:</strong> {databaseResult.backupFile}</p>
                <ul>{Object.entries(databaseResult.deletedCounts).map(([table,count])=><li key={table}>{table.replace(/_/g," ")}: {Number(count).toLocaleString("en-IN")} deleted</li>)}</ul>
                <button type="button" onClick={async()=>{const response=await apiFetch(API_URL+"/master-admin/database/backups/"+encodeURIComponent(databaseResult.backupFile));if(!response.ok)return alert("Unable to download backup.");const blob=await response.blob();const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=databaseResult.backupFile;link.click();URL.revokeObjectURL(url);}}>Download database backup</button>
              </div>
            )}
            {databaseOverview?.backups?.length>0&&(
              <div className="database-backups"><h3>Recent backups</h3><p>Backups are stored in server/backups. Download one before performing a manual restore.</p>
                {databaseOverview.backups.map(name=><div className="admin-user-row" key={name}><span>{name}</span><button type="button" onClick={async()=>{const response=await apiFetch(API_URL+"/master-admin/database/backups/"+encodeURIComponent(name));if(!response.ok)return alert("Unable to download backup.");const blob=await response.blob();const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=name;link.click();URL.revokeObjectURL(url);}}>Download</button></div>)}
              </div>
            )}
          </section>
        )}

        {/* =================================================
            WORKFLOW
        ================================================= */}

        {currentPage === "dashboard" && (
        <section className="workflow">

          <h2>CarbonChain Workflow</h2>

          <div className="workflow-grid">

            <div>
              1️⃣ Register Environmental Project
            </div>

            <div>
              2️⃣ Submit Environmental Evidence
            </div>

            <div>
              3️⃣ Project review (manual demo verification)
            </div>

            <div>
              4️⃣ Carbon Credit Issuance
            </div>

            <div>
              5️⃣ Tokenized Credit Trading
            </div>

            <div>
              6️⃣ Carbon Credit Retirement
            </div>

          </div>
          <p className="prototype-note">
            The Python service performs preliminary evidence-completeness screening only.
            A qualified human must still review the project. Blockchain integration is planned.
          </p>

        </section>
        )}

        {/* =================================================
            PROJECTS
        ================================================= */}

        {currentPage === "projects" && (
        <section className="project-section">

          <div className="section-header">

            <h2>{isStaff ? "Project Review & Oversight" : "My Environmental Projects"}</h2>

            {!isStaff && (
            <button
              onClick={() => {
                if (showForm) { setShowForm(false); resetForm(); }
                else setShowForm(true);
              }}
            >
              {showForm
                ? "Close Form"
                : "+ Register Project"}
            </button>
            )}

          </div>

          {/* =================================================
              REGISTRATION FORM
          ================================================= */}

          {showForm && (

            <form
              className="project-form"
              onSubmit={handleSubmit}
            >

              <h3>{editingProjectId ? "Edit Environmental Project" : "Register Environmental Project"}</h3>

              <label>
                Project Name
              </label>

              <input
                type="text"
                name="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="Example: Solar Energy Project"
                required
              />

              <label>
                Project Type
              </label>

              <select
                name="type"
                value={formData.type}
                onChange={handleChange}
                required
              >

                <option value="">
                  Select project type
                </option>

                <option value="Renewable Energy">
                  Renewable Energy
                </option>

                <option value="Afforestation">
                  Afforestation
                </option>

                <option value="Waste Management">
                  Waste Management
                </option>

                <option value="Energy Efficiency">
                  Energy Efficiency
                </option>

                <option value="Other">
                  Other
                </option>

              </select>

              <label>
                Project Location
              </label>

              <input
                type="text"
                name="location"
                value={formData.location}
                onChange={handleChange}
                placeholder="Example: Nashik, Maharashtra"
                required
              />

              <label>
                Project Description
              </label>

              <textarea
                name="description"
                value={formData.description}
                onChange={handleChange}
                placeholder="Describe the environmental project"
                required
              />

              <label>
                Estimated Carbon Reduction (tCO₂e)
              </label>

              <input
                type="number"
                name="carbonReduction"
                value={formData.carbonReduction}
                onChange={handleChange}
                placeholder="Example: 100"
                min="0.01"
                step="any"
                required
              />

              <label>
                Environmental Evidence
              </label>

              <textarea
                name="evidence"
                value={formData.evidence}
                onChange={handleChange}
                placeholder="Describe the evidence supporting the environmental impact"
                required
              />

              <button
                type="submit"
                className="submit-btn"
                disabled={submitting}
              >
                {submitting ? (editingProjectId ? "Saving..." : "Registering...") : (editingProjectId ? "Save Changes" : "Submit Project")}
              </button>

            </form>

          )}

          {/* =================================================
              PROJECT LIST
          ================================================= */}

          {projects.length === 0 ? (

            <div className="empty">

              <p>
                No environmental projects registered yet.
              </p>

            </div>

          ) : (

            <div className="project-list">

              {projects.map((project) => (

                <div
                  className="project-card"
                  key={project.id}
                >

                  <div className="project-info">

                    <h3>
                      {project.name}
                    </h3>

                    <p>
                      <strong>
                        Type:
                      </strong>{" "}
                      {project.type}
                    </p>

                    <p>
                      <strong>
                        Location:
                      </strong>{" "}
                      {project.location}
                    </p>

                    <p>
                      {project.description}
                    </p>
                    {isStaff && (
                      <p className="project-owner">
                        <strong>Submitted by:</strong> {project.ownerUsername || "Unassigned"}
                        {project.ownerEmail ? ` (${project.ownerEmail})` : ""}
                      </p>
                    )}

                    <div className="credit-info">

                      <span>
                        Estimated Reduction:{" "}
                        <strong>
                          {project.carbonReduction}
                        </strong>{" "}
                        tCO₂e
                      </span>

                      {project.issuedCredits > 0 && (
                        <span>
                          Issued:{" "}
                          <strong>
                            {project.issuedCredits}
                          </strong>{" "}
                          credits
                        </span>
                      )}

                      {project.tokenizedCredits > 0 && (
                        <span>
                          Tokenized:{" "}
                          <strong>
                            {project.tokenizedCredits}
                          </strong>{" "}
                          credits
                        </span>
                      )}

                      {project.retiredCredits > 0 && (
                        <span>
                          Retired:{" "}
                          <strong>
                            {project.retiredCredits}
                          </strong>{" "}
                          credits
                        </span>
                      )}

                    </div>

                    {project.oracleAssessmentStatus && (
                      <div className="oracle-result">
                        <strong>Python screening:</strong>{" "}
                        <span className={project.oracleAssessmentStatus === "READY_FOR_HUMAN_REVIEW" ? "assessment-ready" : "assessment-incomplete"}>
                          {project.oracleAssessmentStatus.replaceAll("_", " ")}
                        </span>
                        {project.oracleAssessedAt && (
                          <small>
                            Last screened: {new Date(project.oracleAssessedAt).toLocaleString()}
                          </small>
                        )}
                        <small>
                          Screening checks submission completeness only, not real-world carbon impact.
                        </small>
                      </div>
                    )}

                    {/* =================================================
                        PROJECT ACTIONS
                    ================================================= */}

                    <div className="project-actions">

                      {project.status === "Pending Verification" && (
                        <>
                          {(project.ownerId === currentUser.id || isStaff) && <button className="edit-btn" onClick={() => handleEditProject(project)}>Edit Project</button>}
                          {(project.ownerId === currentUser.id || isStaff) && <button
                            className="screen-btn"
                            disabled={actionId === `assess-${project.id}`}
                            onClick={() => assessProject(project.id)}
                          >
                            {actionId === `assess-${project.id}`
                              ? "Screening..."
                              : project.oracleAssessmentStatus
                                ? "Run Screening Again"
                                : "Run Evidence Screening"}
                          </button>}

                          {project.oracleAssessmentStatus === "READY_FOR_HUMAN_REVIEW" && (["reviewer", "admin", "master_admin"].includes(currentUser.role)) && (
                            <button
                              className="verify-btn"
                              disabled={actionId === `verify-${project.id}`}
                              onClick={() =>
                                performAction(
                                  project.id,
                                  "verify",
                                  "Human review marked complete. Project is now eligible for simulated credit issuance."
                                )
                              }
                            >
                              {actionId === `verify-${project.id}`
                                ? "Approving..."
                                : "Approve after Human Review"}
                            </button>
                          )}
                        </>
                      )}

                      {(["reviewer", "admin", "master_admin"].includes(currentUser.role)) && project.status === "Verified" && (

                        <button
                          className="issue-btn"
                          disabled={
                            actionId ===
                            `issue-${project.id}`
                          }
                          onClick={() => issueProjectCredits(project)}
                        >
                          {actionId ===
                          `issue-${project.id}`
                            ? "Issuing..."
                            : "Issue Credits"}
                        </button>

                      )}

                      {isStaff && project.status === "Issued" && (

                        <button
                          className="tokenize-btn"
                          disabled={
                            actionId ===
                            `tokenize-${project.id}`
                          }
                          onClick={() => tokenizeProject(project)}
                        >
                          {actionId ===
                          `tokenize-${project.id}`
                            ? "Tokenizing..."
                            : "Tokenize Credits"}
                        </button>

                      )}

                      {project.status !== "Cancelled" && (project.ownerId === currentUser.id || ["admin", "master_admin"].includes(currentUser.role)) && <button
                        className="delete-btn"
                        disabled={
                          actionId ===
                          `delete-${project.id}`
                        }
                        onClick={() =>
                          handleDelete(project)
                        }
                      >
                        {actionId ===
                        `delete-${project.id}`
                          ? "Processing..."
                          : ["admin", "master_admin"].includes(currentUser.role) ? "Delete / Cancel Project" : "Delete"}
                      </button>}

                    </div>

                  </div>

                  <span
                    className={`status ${getStatusClass(
                      project.status
                    )}`}
                  >
                    {project.status}
                  </span>

                </div>

              ))}

            </div>

          )}

        </section>
        )}

        {/* =================================================
            MARKETPLACE
        ================================================= */}

        {currentPage === "marketplace" && (
        <section className="project-section">

          <div className="section-header">

            <h2>
              Carbon Credit Marketplace
            </h2>

            <button
              onClick={() =>
                setShowMarketplace(
                  !showMarketplace
                )
              }
            >
              {showMarketplace
                ? "Hide Marketplace"
                : "Open Marketplace"}
            </button>

          </div>

          {showMarketplace && (

            marketplace.length === 0 ? (

              <div className="empty">

                <h3>
                  No Tokenized Credits Available
                </h3>

                <p>
                  Verify a project, issue its carbon
                  credits, and tokenize them to make
                  them available here.
                </p>

              </div>

            ) : (

              <div className="project-list">

                {marketplace.map((item) => (

                  <div
                    className="project-card"
                    key={item.tokenId}
                  >

                    <div className="project-info">

                      <h3>
                        {item.name}
                      </h3>

                      <p>
                        <strong>
                          Project Type:
                        </strong>{" "}
                        {item.type}
                      </p>

                      <p>
                        <strong>
                          Location:
                        </strong>{" "}
                        {item.location}
                      </p>

                      <p>
                        <strong>
                          Token ID:
                        </strong>{" "}
                        {item.tokenId}
                      </p>

                      <div className="credit-info">

                        <span>
                          Total Credits:{" "}
                          <strong>
                            {item.totalCredits}
                          </strong>
                        </span>

                        <span>
                          Available:{" "}
                          <strong>
                            {item.availableCredits}
                          </strong>
                        </span>

                        <span>
                          Price: ₹
                          <strong>
                            {item.pricePerCredit}
                          </strong>{" "}
                          / credit
                        </span>

                        <span>
                          Market Value: ₹
                          <strong>
                            {(
                              item.availableCredits *
                              item.pricePerCredit
                            ).toLocaleString("en-IN")}
                          </strong>
                        </span>

                      </div>

                      <div className="project-actions">

                        <button className="tokenize-btn" disabled={actionId === "buy-" + item.tokenId} onClick={() => handleBuyCredits(item.tokenId,item.availableCredits)}>Buy Credits</button>
                        {isStaff && <button className="edit-btn" disabled={actionId === "price-" + item.tokenId} onClick={() => updateCreditPrice(item)}>Change Credit Price</button>}
                        {["admin", "master_admin"].includes(currentUser.role) && <button className="delete-btn" disabled={actionId === "delete-" + item.projectId} onClick={() => handleDelete({id:item.projectId,name:item.name})}>Delete / Cancel Project</button>}

                      </div>

                    </div>

                    <span className="status tokenized">
                      Tokenized
                    </span>

                  </div>

                ))}

              </div>

            )

          )}

        </section>
        )}

        {/* =================================================
            PORTFOLIO
        ================================================= */}

        {currentPage === "portfolio" && !isStaff && (
        <section className="project-section">

          <div className="section-header">

            <h2>
              My Carbon Portfolio
            </h2>

            <button
              onClick={() =>
                setShowPortfolio(
                  !showPortfolio
                )
              }
            >
              {showPortfolio
                ? "Hide Portfolio"
                : "Open Portfolio"}
            </button>

          </div>

          {showPortfolio && (

            <>

              <div className="stats">

                <div className="card">

                  <h3>
                    Credits Owned
                  </h3>

                  <p>
                    {portfolio.totalCredits} tCO₂e
                  </p>

                </div>

                <div className="card">

                  <h3>
                    Total Spent
                  </h3>

                  <p>
                    ₹
                    {Number(
                      portfolio.totalSpent
                    ).toLocaleString("en-IN")}
                  </p>

                </div>

              </div>

              <br />

              {portfolio.holdings.length === 0 ? (

                <div className="empty">

                  <p>
                    You do not own any carbon credits yet.
                  </p>

                </div>

              ) : (

                <div className="project-list">

                  {portfolio.holdings.map(
                    (holding) => (

                      <div
                        className="project-card"
                        key={holding.id}
                      >

                        <div className="project-info">

                          <h3>
                            {holding.name}
                          </h3>

                          <p>
                            <strong>
                              Type:
                            </strong>{" "}
                            {holding.type}
                          </p>

                          <p>
                            <strong>
                              Token ID:
                            </strong>{" "}
                            {holding.tokenId}
                          </p>

                          <div className="credit-info">

                            <span>
                              Credits Owned:{" "}
                              <strong>
                                {holding.creditsOwned}
                              </strong>{" "}
                              tCO₂e
                            </span>

                            <span>
                              Total Spent: ₹
                              <strong>
                                {Number(
                                  holding.totalSpent
                                ).toLocaleString(
                                  "en-IN"
                                )}
                              </strong>
                            </span>

                          </div>

                          <div className="project-actions">
                            <button
                              className="retire-btn"
                              disabled={actionId === `retire-${holding.tokenId}`}
                              onClick={() => handleRetireCredits(holding)}
                            >
                              {actionId === `retire-${holding.tokenId}`
                                ? "Retiring..."
                                : "Request Credit Retirement"}
                            </button>
                          </div>

                        </div>

                      </div>

                    )
                  )}

                </div>

              )}

            </>

          )}

        </section>
        )}

        {currentPage === "portfolio" && isStaff && (
          <section className="project-section admin-portfolio-section">
            <div className="section-header">
              <div>
                <h2>Platform Credit Portfolios</h2>
                <p className="section-note">Read-only overview of credit holdings across registered accounts.</p>
              </div>
              <button type="button" onClick={fetchAdminPortfolio} disabled={adminPortfolioLoading}>
                {adminPortfolioLoading ? "Refreshing..." : "Refresh Portfolios"}
              </button>
            </div>
            <div className="stats">
              <div className="card"><h3>Credits Held</h3><p>{adminPortfolio.totalCredits} tCO₂e</p></div>
              <div className="card"><h3>Total Buyer Spend</h3><p>₹{adminPortfolio.totalSpent.toLocaleString("en-IN")}</p></div>
              <div className="card"><h3>Accounts Holding Credits</h3><p>{adminPortfolio.accountCount}</p></div>
            </div>
            {adminPortfolioLoading ? <div className="empty">Loading platform portfolios...</div> : adminPortfolio.holdings.length === 0 ? (
              <div className="empty">No active credit holdings across accounts.</div>
            ) : (
              <div className="project-list">
                {adminPortfolio.holdings.map((holding) => (
                  <div className="project-card" key={holding.id}>
                    <div className="project-info">
                      <h3>{holding.name}</h3>
                      <p><strong>Account:</strong> {holding.username} ({holding.email})</p>
                      <p><strong>Token ID:</strong> {holding.tokenId}</p>
                      <div className="credit-info">
                        <span>Credits owned: <strong>{holding.creditsOwned}</strong> tCO₂e</span>
                        <span>Total spent: ₹<strong>{Number(holding.totalSpent).toLocaleString("en-IN")}</strong></span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {currentPage === "retirement" && isStaff && (
          <section className="project-section">
            <div className="section-header"><h2>Retirement Requests</h2><button type="button" onClick={fetchRetirementRequests}>Refresh Requests</button></div>
            {retirementRequests.length === 0 ? <div className="empty">No retirement requests found.</div> : (
              <div className="project-list">
                {retirementRequests.map((request) => (
                  <div className="project-card" key={request.id}><div className="project-info">
                    <h3>{request.projectName}</h3>
                    <p><strong>Requested by:</strong> {request.username} ({request.email})</p>
                    <p><strong>Token ID:</strong> {request.tokenId}</p>
                    <p><strong>Credits:</strong> {request.credits} tCO₂e | <strong>Status:</strong> {request.status}</p>
                    {request.reason && <p><strong>Reason:</strong> {request.reason}</p>}
                    {request.reviewNote && <p><strong>Admin note:</strong> {request.reviewNote}</p>}
                    {blockchainStatus?.enabled && request.status === "Approved" && request.blockchainStatus === "AWAITING_HOLDER_TRANSACTION" && (
                      <button type="button" onClick={() => executeHolderRetirement(request)} disabled={actionId === "retire-chain-" + request.id}>Sign on-chain retirement</button>
                    )}
                    {request.status === "Pending" && <div className="project-actions">
                      <button className="verify-btn" onClick={() => reviewRetirementRequest(request,"approve")}>{blockchainStatus?.enabled ? "Approve Request" : "Approve & Retire"}</button>
                      <button className="delete-btn" onClick={() => reviewRetirementRequest(request,"reject")}>Reject Request</button>
                    </div>}
                    {blockchainStatus?.enabled && request.status === "Approved" && request.blockchainStatus === "AWAITING_HOLDER_TRANSACTION" && (
                      <button type="button" onClick={() => executeDelegatedRetirement(request)} disabled={blockchainBusy}>Execute delegated burn (requires holder approval)</button>
                    )}
                  </div></div>
                ))}
              </div>
            )}
          </section>
        )}
        {currentPage === "retirement" && !isStaff && retirementRequests.length > 0 && (
          <section className="project-section">
            <div className="section-header"><h2>My Retirement Requests</h2></div>
            <div className="project-list">
              {retirementRequests.map((request) => (
                <div className="project-card" key={request.id}>
                  <div className="project-info"><h3>{request.projectName}</h3>
                    <p><strong>Credits requested:</strong> {request.credits} tCO₂e</p>
                    <p><strong>Status:</strong> {request.status}</p>
                    {request.reviewNote && <p><strong>Admin note:</strong> {request.reviewNote}</p>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
        {/* =================================================
            RETIREMENT HISTORY
        ================================================= */}

        {currentPage === "retirement" && (
        <section className="project-section">
          <div className="section-header">
            <h2>{isStaff ? "Platform Retirement Ledger" : "My Retirement History"}</h2>
            <span className="section-note">
              {isStaff ? "All retirement records across CarbonChain" : "Permanent records of credits retired by this account"}
            </span>
          </div>

          {retirements.length === 0 ? (
            <div className="empty">
              <p>No credits have been retired yet.</p>
            </div>
          ) : (
            <div className="project-list">
              {retirements.map((record) => (
                <div className="project-card" key={record.id}>
                  <div className="project-info">
                    <h3>{record.projectName}</h3>
                    <p>
                      <strong>Retirement reference:</strong>{" "}
                      {record.retirementReference}
                    </p>
                    <p>
                      <strong>Token ID:</strong> {record.tokenId}
                    </p>
                    <div className="credit-info">
                      <span>
                        Credits retired: <strong>{record.credits}</strong> tCO₂e
                      </span>
                      <span>
                        {isStaff ? "Account:" : "Retired by:"} <strong>{record.username}</strong>
                      </span>
                      <span>
                        Date:{" "}
                        {record.retiredAt
                          ? new Date(record.retiredAt.replace(" ", "T") + "Z").toLocaleString()
                          : "Not available"}
                      </span>
                      {record.reason && (
                        <span>
                          Reason: <strong>{record.reason}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="status retired">Retired</span>
                </div>
              ))}
            </div>
          )}
        </section>
        )}

        {/* =================================================
            TRADE HISTORY
        ================================================= */}

        {currentPage === "transactions" && (
        <section className="project-section">

          <div className="section-header">

            <h2>{isStaff ? "Platform Trading History" : "My Trading History"}</h2>

            <button
              onClick={() =>
                setShowTrades(
                  !showTrades
                )
              }
            >
              {showTrades
                ? "Hide History"
                : "Open History"}
            </button>

          </div>

          {showTrades && (

            trades.length === 0 ? (

              <div className="empty">

                <p>
                  No trading transactions yet.
                </p>

              </div>

            ) : (

              <div className="project-list">

                {trades.map((trade) => (

                  <div
                    className="project-card"
                    key={trade.id}
                  >

                    <div className="project-info">

                      <h3>
                        {trade.projectName}
                      </h3>

                      <p>
                        <strong>Transaction:</strong>{" "}{trade.type}
                      </p>
                      {isStaff && <p><strong>Buyer:</strong> {trade.username || "Unknown account"}</p>}

                      <p>
                        <strong>
                          Token ID:
                        </strong>{" "}
                        {trade.tokenId}
                      </p>

                      <div className="credit-info">

                        <span>
                          Credits:{" "}
                          <strong>
                            {trade.credits}
                          </strong>{" "}
                          tCO₂e
                        </span>

                        <span>
                          Price: ₹
                          <strong>
                            {trade.pricePerCredit}
                          </strong>
                          /credit
                        </span>

                        <span>
                          Total: ₹
                          <strong>
                            {Number(
                              trade.totalAmount
                            ).toLocaleString(
                              "en-IN"
                            )}
                          </strong>
                        </span>

                        <span>
                          {new Date(
                            trade.createdAt
                          ).toLocaleString()}
                        </span>

                      </div>

                    </div>

                  </div>

                ))}

              </div>

            )

          )}

        </section>
        )}

        {currentPage === "cancellations" && isStaff && (
          <section className="project-section">
            <div className="section-header"><h2>Project Cancellation Audit</h2><button type="button" onClick={fetchCancellationRecords}>Refresh Log</button></div>
            {cancellationRecords.length === 0 ? <div className="empty">No projects have been cancelled.</div> : (
              <div className="project-list">
                {cancellationRecords.map((record) => {
                  let snapshot = [];
                  try { snapshot = JSON.parse(record.portfolioSnapshotJson || "[]"); } catch { snapshot = []; }
                  return (
                    <article className="project-card" key={record.id}>
                      <div className="project-info">
                        <h3>{record.projectName}</h3>
                        <p><strong>Cancelled by:</strong> {record.cancelledByUsername}</p>
                        <p><strong>Reason:</strong> {record.reason}</p>
                        <div className="credit-info">
                          <span>Original trade records: <strong>{record.tradeCount}</strong></span>
                          <span>Permanent retirements retained: <strong>{record.retirementCount}</strong></span>
                          <span>Portfolio balances reversed: <strong>{snapshot.length}</strong></span>
                          <span>Date: <strong>{new Date(record.cancelledAt.replace(" ", "T") + "Z").toLocaleString()}</strong></span>
                        </div>
                      </div>
                      <span className="status cancelled">Cancelled</span>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {currentPage === "notifications" && (
          <section className="project-section">
            <div className="section-header"><h2>Account Notifications</h2><button type="button" onClick={fetchNotifications}>Refresh</button></div>
            {notifications.length === 0 ? <div className="empty">You have no notifications.</div> : (
              <div className="project-list">
                {notifications.map((item) => (
                  <article className={`notification-card ${item.isRead ? "read" : "unread"}`} key={item.id}>
                    <div><strong>{item.title}</strong><p>{item.message}</p><small>{new Date(item.createdAt.replace(" ", "T") + "Z").toLocaleString()}</small></div>
                    {!item.isRead && <button type="button" onClick={() => markNotificationRead(item.id)}>Mark as read</button>}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

      </main>

    </div>
  );
}

export default App;