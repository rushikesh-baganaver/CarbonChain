import { useEffect, useState } from "react";
import "./App.css";
import WalletConnection from "./components/WalletConnection.jsx";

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
  const [blockchainGovernance, setBlockchainGovernance] = useState({ rootUserId: null, permissions: [], delegations: [] });
  const [governanceLoading, setGovernanceLoading] = useState(false);
  const [blockchainAudit, setBlockchainAudit] = useState([]);
  const [blockchainTransactions, setBlockchainTransactions] = useState([]);
  const [blockchainStatus, setBlockchainStatus] = useState(null);
  const [walletGovernanceAudit, setWalletGovernanceAudit] = useState([]);
  const [masterAdminWallet, setMasterAdminWallet] = useState(null);
  const [reconciliationSummary, setReconciliationSummary] = useState(null);
  const [reconciliationLoading, setReconciliationLoading] = useState(false);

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

  const fetchBlockchainGovernance = async () => {
    try {
      setGovernanceLoading(true);
      const response = await apiFetch(API_URL + "/master-admin/blockchain/governance");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to load blockchain governance.");
      setBlockchainGovernance({
        rootUserId: data.rootUserId ?? null,
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        delegations: Array.isArray(data.delegations) ? data.delegations : []
      });
      const [auditResponse, txResponse, statusResponse, walletAuditResponse, walletResponse] = await Promise.all([
        apiFetch(API_URL + "/master-admin/blockchain/audit?limit=100"),
        apiFetch(API_URL + "/blockchain/transactions?limit=100"),
        apiFetch(API_URL + "/blockchain/status"),
        apiFetch(API_URL + "/master-admin/blockchain/wallet-audit?limit=100"),
        apiFetch(API_URL + "/wallet")
      ]);
      const [auditData, txData, statusData, walletAuditData, walletData] = await Promise.all([
        auditResponse.json().catch(() => ({})),
        txResponse.json().catch(() => ({})),
        statusResponse.json().catch(() => ({})),
        walletAuditResponse.json().catch(() => ({})),
        walletResponse.json().catch(() => ({}))
      ]);
      if (auditResponse.ok) setBlockchainAudit(Array.isArray(auditData.audit) ? auditData.audit : []);
      if (txResponse.ok) setBlockchainTransactions(Array.isArray(txData.transactions) ? txData.transactions : []);
      if (statusResponse.ok) setBlockchainStatus(statusData);
      if (walletAuditResponse.ok) setWalletGovernanceAudit(Array.isArray(walletAuditData.audit) ? walletAuditData.audit : []);
      if (walletResponse.ok) setMasterAdminWallet(walletData.masterAdminWallet || null);
    } catch (error) { alert(error.message); }
    finally { setGovernanceLoading(false); }
  };

  const reconcileBlockchainTransactions = async () => {
    setReconciliationLoading(true);
    try {
      const response = await apiFetch(API_URL + "/master-admin/blockchain/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Blockchain receipt reconciliation failed.");
      setReconciliationSummary(data.summary || null);
      await fetchBlockchainGovernance();
    } catch (error) {
      alert(error.message);
    } finally {
      setReconciliationLoading(false);
    }
  };

  const grantBlockchainPermission = async (user, permission) => {
    try {
      const response = await apiFetch(API_URL + "/master-admin/blockchain/delegations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, permission })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to delegate blockchain permission.");
      await fetchBlockchainGovernance();
    } catch (error) { alert(error.message); }
  };

  const revokeBlockchainPermission = async (delegation) => {
    if (!window.confirm("Revoke this blockchain permission immediately? The account will no longer be authorized for future operations using it.")) return;
    try {
      const response = await apiFetch(API_URL + "/master-admin/blockchain/delegations/" + delegation.id, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to revoke permission.");
      await fetchBlockchainGovernance();
    } catch (error) { alert(error.message); }
  };

  const changeAccountRole = async (user, role) => {
    const labels = { user: "standard user", reviewer: "reviewer", admin: "administrator" };
    if (!window.confirm("Change " + user.username + "'s role to " + labels[role] + "? Any blockchain permissions that no longer fit will be revoked.")) return;
    try {
      const response = await apiFetch(API_URL + "/admin/users/" + user.id + "/role", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to update account role.");
      await Promise.all([fetchManagedUsers(), fetchBlockchainGovernance()]);
      alert(data.message);
    } catch (error) { alert(error.message); }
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
    if (currentUser?.role === "master_admin") fetchManagedUsers();
    else setManagedUsers([]);
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser?.role === "master_admin" && currentPage === "accounts") { fetchDatabaseOverview(); fetchLegacyDemoAccount(); fetchBlockchainGovernance(); }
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

  const registerProjectOnChain = async (project) => {
    if (!window.ethereum) return alert("MetaMask was not detected. Install or unlock MetaMask first.");
    if (!window.confirm("Prepare an on-chain registration for this project? MetaMask will ask you to review and sign a blockchain transaction. Gas fees apply.")) return;
    try {
      setActionId("chain-register-" + project.id);
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      const from = accounts?.[0];
      if (!from) throw new Error("Connect the wallet linked to your CarbonChain account.");
      const preparedResponse = await apiFetch(`${API_URL}/projects/${project.id}/blockchain-registration/prepare`, { method:"POST" });
      const preparedData = await preparedResponse.json().catch(() => ({}));
      if (!preparedResponse.ok) throw new Error(preparedData.message || "Could not prepare blockchain registration.");
      const tx = preparedData.transaction;
      const chainHex = await window.ethereum.request({ method:"eth_chainId" });
      if (from.toLowerCase() !== tx.from.toLowerCase()) throw new Error("MetaMask account does not match your linked CarbonChain wallet.");
      if (Number.parseInt(chainHex,16) !== Number(tx.chainId)) throw new Error("Switch MetaMask to the configured CarbonChain network.");
      const transactionHash = await window.ethereum.request({ method:"eth_sendTransaction", params:[{ from, to:tx.contractAddress, data:tx.data }] });
      const submittedResponse = await apiFetch(`${API_URL}/projects/${project.id}/blockchain-registration/submitted`, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ transactionHash })
      });
      const submitted = await submittedResponse.json().catch(() => ({}));
      if (!submittedResponse.ok) throw new Error("Transaction was sent (" + transactionHash + ") but CarbonChain could not verify its submission: " + (submitted.message || "unknown error") + ". Keep the hash for support.");
      await refreshData();
      alert("Project registration transaction submitted and recorded.\nTransaction: " + transactionHash + "\nThis is not yet a confirmed registration. Wait for blockchain confirmations.");
    } catch (error) {
      alert(error?.code === 4001 ? "You rejected the MetaMask transaction." : error.message);
    } finally { setActionId(null); }
  };

  const checkProjectBlockchainRegistration = async (project) => {
    try {
      setActionId("chain-status-" + project.id);
      const response = await apiFetch(`${API_URL}/projects/${project.id}/blockchain-registration/status`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not read the project registration from blockchain.");
      await refreshData();
      alert(data.status === "CONFIRMED"
        ? "Blockchain registration confirmed. On-chain token ID: " + data.tokenId
        : "The project registration is not yet visible as confirmed on-chain. Check again after the transaction is mined.");
    } catch (error) { alert(error.message); }
    finally { setActionId(null); }
  };

  const submitProjectLifecycleTransaction = async (project, kind, amount = null) => {
    if (!window.ethereum) return alert("MetaMask was not detected. Install or unlock MetaMask first.");
    const label = kind === "verification" ? "record human verification on-chain" : "issue ERC-1155 carbon credits on-chain";
    if (!window.confirm("Prepare to " + label + "? MetaMask will show the transaction for review. Gas fees apply.")) return;
    const prefix = kind === "verification" ? "blockchain-verification" : "blockchain-issuance";
    try {
      setActionId("chain-" + kind + "-" + project.id);
      const accounts = await window.ethereum.request({ method:"eth_requestAccounts" });
      const from = accounts?.[0];
      if (!from) throw new Error("Connect the wallet linked to your CarbonChain account.");
      const preparedResponse = await apiFetch(`${API_URL}/projects/${project.id}/${prefix}/prepare`, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(kind === "issuance" ? {amount} : {})
      });
      const prepared = await preparedResponse.json().catch(() => ({}));
      if (!preparedResponse.ok) throw new Error(prepared.message || "Could not prepare blockchain transaction.");
      const tx = prepared.transaction;
      const chainHex = await window.ethereum.request({ method:"eth_chainId" });
      if (from.toLowerCase() !== tx.from.toLowerCase()) throw new Error("MetaMask account does not match your linked CarbonChain wallet.");
      if (Number.parseInt(chainHex,16) !== Number(tx.chainId)) throw new Error("Switch MetaMask to the configured CarbonChain network.");
      const transactionHash = await window.ethereum.request({ method:"eth_sendTransaction", params:[{from,to:tx.contractAddress,data:tx.data}] });
      const submittedResponse = await apiFetch(`${API_URL}/projects/${project.id}/${prefix}/submitted`, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({transactionHash})
      });
      const submitted = await submittedResponse.json().catch(() => ({}));
      if (!submittedResponse.ok) throw new Error("Transaction was sent (" + transactionHash + ") but CarbonChain could not verify its submission: " + (submitted.message || "unknown error") + ". Keep the hash for support.");
      await refreshData();
      alert((kind === "verification" ? "Verification" : "Credit issuance") + " transaction submitted.\nTransaction: " + transactionHash + "\nApplication status changes only after the Master Admin reconciliation validates the confirmed contract event.");
    } catch (error) {
      alert(error?.code === 4001 ? "You rejected the MetaMask transaction." : error.message);
    } finally { setActionId(null); }
  };

  const verifyProjectOnChain = async (project) => submitProjectLifecycleTransaction(project,"verification");

  const issueProjectCredits = async (project) => {
    const input = window.prompt("Enter whole-number ERC-1155 credits to issue. Estimated reduction: " + project.carbonReduction + " tCO₂e", String(Math.floor(Number(project.carbonReduction))));
    if (input === null) return;
    const credits = Number(input);
    if (!Number.isSafeInteger(credits) || credits <= 0) return alert("Enter a valid whole-number credit quantity. Fractional ERC-1155 units are not supported by the current contract.");
    await submitProjectLifecycleTransaction(project,"issuance",String(credits));
  };

  const tokenizeProject = async (project) => {
    const input = window.prompt("Set initial selling price per credit (₹).", "500");
    if (input === null) return;
    const pricePerCredit = Number(input);
    if (!Number.isFinite(pricePerCredit) || pricePerCredit <= 0) return alert("Enter a valid price greater than zero.");
    await performAction(project.id, "tokenize", "A simulated marketplace listing was created. This does not transfer ERC-1155 tokens on-chain.", { pricePerCredit });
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

      const response = await apiFetch(
        `${API_URL}/marketplace/buy`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
              tokenId,
            credits: quantity,
          }),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.message || "Failed to purchase credits"
        );
      }

      await refreshData();

      alert(
        `Purchase successful!\n\nCredits purchased: ${data.creditsPurchased} tCO₂e\nTotal amount: ₹${data.totalAmount}`
      );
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
            On-chain project registration, verification and issuance with a simulated marketplace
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
          On-chain project registration, verification and issuance with a simulated marketplace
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
            ["wallet", "Wallet"],
            ["retirement", "Retirements"],
            ["notifications", `Notifications${unreadNotifications ? ` (${unreadNotifications})` : ""}`],
            ...(isStaff ? [["cancellations", "Cancellation Log"]] : []),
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
          wallet: "Wallet Connection",
          retirement: "Retirement Management",
          notifications: "Notifications",
          cancellations: "Project Cancellation Log",
          accounts: "Account Management",
        })[currentPage]}</h2>

        {currentPage === "wallet" && <WalletConnection />}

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
            <h3>Simulated Marketplace Listings</h3>
            <p>{stats.tokenizedCredits} tCO₂e</p>
          </div>

          <div className="card">
            <h3>Simulated Retirements</h3>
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
              <div><h2>Master Admin: Account Management</h2><p>Only the protected Master Admin root can assign User, Reviewer and Admin roles or delegate blockchain permissions.</p></div>
              <button type="button" onClick={fetchManagedUsers} disabled={usersLoading}>{usersLoading ? "Refreshing..." : "Refresh Accounts"}</button>
            </div>
            {usersLoading ? <p>Loading registered accounts...</p> : (
              <div className="admin-users-list">
                {managedUsers.map((user) => (
                  <div className="admin-user-row" key={user.id}>
                    <div><strong>{user.username}</strong><small>{user.email}</small></div>
                    <span className={`role-badge role-${user.role}`}>{user.role.replace("_", " ")}</span>
                    {user.id === blockchainGovernance.rootUserId || user.role === "master_admin" ? (
                      <span className="master-admin-label">Protected Master Admin root</span>
                    ) : (
                      <div className="project-actions">
                        <select aria-label={"Role for " + user.username} value={user.role} onChange={(event) => changeAccountRole(user, event.target.value)}>
                          <option value="user">User</option>
                          <option value="reviewer">Reviewer</option>
                          <option value="admin">Admin</option>
                        </select>
                      </div>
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
              <div><h2>Blockchain Governance</h2><p className="section-note">Master Admin is the root authority. Admins and Reviewers receive only individually delegated permissions.</p></div>
              <button type="button" onClick={fetchBlockchainGovernance} disabled={governanceLoading}>{governanceLoading ? "Refreshing..." : "Refresh Governance"}</button>
            </div>
            <div className="database-warning">
              <strong>Root authority protected</strong>
              <p>Root account ID: {blockchainGovernance.rootUserId ?? "Not established yet"}. Only this Master Admin can grant or revoke operational blockchain permissions. No delegated permission can administer roles or change the root account.</p>
              <p>Revocation blocks future application-authorized operations. It cannot reverse a transaction already broadcast or confirmed on a public blockchain.</p>
              <p><strong>On-chain Master Admin wallet:</strong> {masterAdminWallet ? <code>{masterAdminWallet.walletAddress} (Chain ID {masterAdminWallet.chainId})</code> : "Not linked yet. Link a wallet from the Wallet page to establish the root wallet."}</p>
              <p><strong>On-chain boundary:</strong> application delegations do not automatically grant Solidity roles. Wallet ownership is now verified with a short-lived signed challenge, but transaction signing and contract-role synchronization remain separate steps.</p>
            </div>
            <h3>Delegated permissions</h3>
            {governanceLoading ? <p>Loading governance records...</p> : blockchainGovernance.delegations.length === 0 ? (
              <div className="empty">No blockchain permissions have been delegated.</div>
            ) : (
              <div className="project-list">
                {blockchainGovernance.delegations.map((delegation) => (
                  <article className="project-card" key={delegation.id}>
                    <div className="project-info">
                      <h3>{delegation.username} <span className={`role-badge role-${delegation.role}`}>{delegation.role}</span></h3>
                      <p><strong>Permission:</strong> {delegation.permission.replaceAll("_", " ")}</p>
                      <p><strong>Granted by:</strong> {delegation.grantedByName} | <strong>Granted:</strong> {delegation.grantedAt}</p>
                      {delegation.revokedAt && <p><strong>Revoked:</strong> {delegation.revokedAt}</p>}
                    </div>
                    {!delegation.revokedAt && <button type="button" className="delete-btn" onClick={() => revokeBlockchainPermission(delegation)}>Revoke immediately</button>}
                  </article>
                ))}
              </div>
            )}
            <h3>Grant a permission</h3>
            <div className="project-list">
              {managedUsers.filter(user => ["admin", "reviewer"].includes(user.role) && user.id !== blockchainGovernance.rootUserId).map(user => (
                <article className="project-card" key={user.id}>
                  <div className="project-info">
                    <h3>{user.username} <span className={`role-badge role-${user.role}`}>{user.role}</span></h3>
                    <p>{user.email}</p>
                    <div className="project-actions">
                      {blockchainGovernance.permissions.map(permission => {
                        const active = blockchainGovernance.delegations.some(item => item.userId === user.id && item.permission === permission && !item.revokedAt);
                        return <button key={permission} type="button" disabled={active || governanceLoading} onClick={() => grantBlockchainPermission(user, permission)}>
                          {active ? "Granted: " + permission.replaceAll("_", " ") : "Grant: " + permission.replaceAll("_", " ")}
                        </button>;
                      })}
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <h3>Blockchain connection and emergency status</h3>
            <div className="stats">
              <div className="card"><h3>Integration</h3><p>{blockchainStatus?.enabled ? "Enabled" : "Disabled"}</p></div>
              <div className="card"><h3>RPC connection</h3><p>{blockchainStatus?.connected ? "Connected" : "Not connected"}</p></div>
              <div className="card"><h3>Network</h3><p>{blockchainStatus?.network || "Not configured"}</p></div>
              <div className="card"><h3>Writes</h3><p>{blockchainStatus?.writesEnabled ? "Enabled" : "Disabled"}</p></div>
            </div>
            <p className="section-note">{blockchainStatus?.message || "Blockchain status has not been checked."}</p>
            <h3>On-chain transaction monitor</h3>
            <div className="database-warning">
              <p>Receipt reconciliation is read-only. It checks submitted transaction hashes against the configured RPC and updates local status only after the required on-chain confirmations.</p>
              <button type="button" onClick={reconcileBlockchainTransactions} disabled={reconciliationLoading || !blockchainStatus?.connected}>
                {reconciliationLoading ? "Checking receipts..." : "Reconcile submitted transactions"}
              </button>
              {reconciliationSummary && <p><strong>Last check:</strong> {reconciliationSummary.checked} checked, {reconciliationSummary.pending} pending, {reconciliationSummary.awaitingConfirmations} awaiting confirmations, {reconciliationSummary.confirmed} confirmed, {reconciliationSummary.failed} failed, {reconciliationSummary.skipped} skipped.</p>}
            </div>
            {blockchainTransactions.length === 0 ? <div className="empty">No blockchain transaction records yet.</div> : (
              <div className="project-list">
                {blockchainTransactions.map(tx => (
                  <article className="project-card" key={tx.id}>
                    <div className="project-info">
                      <h3>{tx.operation.replaceAll("_", " ")} <span className={`role-badge role-${tx.status.toLowerCase()}`}>{tx.status}</span></h3>
                      <p><strong>Project:</strong> {tx.projectId ?? "N/A"} | <strong>Chain:</strong> {tx.chainId ?? "Not assigned"}</p>
                      <p><strong>Transaction hash:</strong> {tx.transactionHash || "Not submitted"}</p>
                      <p><strong>Created:</strong> {tx.createdAt}</p>
                      {tx.errorMessage && <p><strong>Failure:</strong> {tx.errorMessage}</p>}
                    </div>
                  </article>
                ))}
              </div>
            )}
            <h3>Wallet governance audit</h3>
            {walletGovernanceAudit.length === 0 ? <div className="empty">No wallet-linking events recorded yet.</div> : (
              <div className="project-list">
                {walletGovernanceAudit.map(entry => (
                  <article className="project-card" key={entry.id}>
                    <div className="project-info">
                      <h3>{entry.action.replaceAll("_", " ")}</h3>
                      <p><strong>Wallet:</strong> <code>{entry.walletAddress}</code></p>
                      <p><strong>Actor:</strong> {entry.actorName || "Deleted account"} | <strong>Chain:</strong> {entry.chainId}</p>
                      <p><strong>When:</strong> {entry.createdAt}</p>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <h3>Governance audit history</h3>
            {blockchainAudit.length === 0 ? <div className="empty">No governance changes recorded yet.</div> : (
              <div className="project-list">
                {blockchainAudit.map(entry => (
                  <article className="project-card" key={entry.id}>
                    <div className="project-info">
                      <h3>{entry.action.replaceAll("_", " ")}</h3>
                      <p><strong>Actor:</strong> {entry.actorName || "Deleted account"} | <strong>Target:</strong> {entry.targetName || "N/A"}</p>
                      <p><strong>Permission:</strong> {entry.permission || "Account role"}</p>
                      <p><strong>When:</strong> {entry.createdAt}</p>
                    </div>
                  </article>
                ))}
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

                    {(project.blockchainRegistrationStatus || project.blockchainVerificationStatus || project.blockchainIssuanceStatus) && (
                      <div className="oracle-result">
                        <strong>Blockchain lifecycle:</strong>
                        {project.blockchainRegistrationStatus && <small>Registration: {project.blockchainRegistrationStatus.replaceAll("_"," ")}</small>}
                        {project.blockchainVerificationStatus && <small>Human verification: {project.blockchainVerificationStatus.replaceAll("_"," ")}</small>}
                        {project.blockchainIssuanceStatus && <small>Credit issuance: {project.blockchainIssuanceStatus.replaceAll("_"," ")}</small>}
                        {project.blockchainTokenId && <small>On-chain token ID: {project.blockchainTokenId}</small>}
                      </div>
                    )}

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

                      {project.status === "Pending Verification" && isStaff && (!project.blockchainRegistrationTx || project.blockchainRegistrationStatus === "FAILED") && (
                        <button className="screen-btn" disabled={actionId === `chain-register-${project.id}`} onClick={() => registerProjectOnChain(project)}>
                          {actionId === `chain-register-${project.id}` ? "Waiting for MetaMask..." : "Register on Blockchain"}
                        </button>
                      )}
                      {project.blockchainRegistrationTx && (
                        <button className="screen-btn" disabled={actionId === `chain-status-${project.id}`} onClick={() => checkProjectBlockchainRegistration(project)}>
                          {actionId === `chain-status-${project.id}` ? "Checking chain..." : project.blockchainRegistrationStatus === "CONFIRMED" ? "Refresh Blockchain Record" : "Check Blockchain Confirmation"}
                        </button>
                      )}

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

                          {project.oracleAssessmentStatus === "READY_FOR_HUMAN_REVIEW" && project.blockchainRegistrationStatus === "CONFIRMED" && project.blockchainVerificationStatus !== "SUBMITTED" && (["reviewer", "admin", "master_admin"].includes(currentUser.role)) && (
                            <button
                              className="verify-btn"
                              disabled={actionId === `chain-verification-${project.id}`}
                              onClick={() => verifyProjectOnChain(project)}
                            >
                              {actionId === `chain-verification-${project.id}`
                                ? "Waiting for MetaMask..."
                                : "Record Verification On-Chain"}
                            </button>
                          )}
                        </>
                      )}

                      {(["reviewer", "admin", "master_admin"].includes(currentUser.role)) && project.status === "Verified" && project.blockchainIssuanceStatus !== "SUBMITTED" && (

                        <button
                          className="issue-btn"
                          disabled={
                            actionId ===
                            `chain-issuance-${project.id}`
                          }
                          onClick={() => issueProjectCredits(project)}
                        >
                          {actionId ===
                          `chain-issuance-${project.id}`
                            ? "Issuing..."
                            : "Issue Credits On-Chain"}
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
                            : "Create Marketplace Listing (Simulated)"}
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
                    {request.status === "Pending" && <div className="project-actions">
                      <button className="verify-btn" onClick={() => reviewRetirementRequest(request,"approve")}>Approve & Retire</button>
                      <button className="delete-btn" onClick={() => reviewRetirementRequest(request,"reject")}>Reject Request</button>
                    </div>}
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