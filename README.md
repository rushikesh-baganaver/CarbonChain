# CarbonChain
### A Carbon Credit Management and Trading Prototype with Proof-of-Impact Verification

CarbonChain is a student project exploring how environmental projects and carbon credits could be managed through a transparent digital workflow.

The prototype uses a React frontend, an Express backend, SQLite, a Python evidence-screening service, and an ERC-1155/Hardhat blockchain module on the active feature branch. The application includes account and project workflows, preliminary evidence screening, staff review, a simulated marketplace, wallet ownership verification, Master Admin-governed blockchain operations, on-chain credit transfers and retirement workflows.

> **Important project status:** This is an academic development prototype, not a production carbon registry or certified carbon-credit marketplace. The PR #4 baseline contains an ERC-1155 contract, MetaMask transaction workflows, wallet verification, delegated role governance, issuance, marketplace transfers and retirement. The separate `feature/integrated-lifecycle-reconciliation` branch now adds Master Admin-governed on-chain project registration, one-time human-verification digests, project-to-token-ID mapping, and backend transaction-intent/receipt reconciliation for those lifecycle steps. This integration is under CI and end-to-end validation; neither draft PR has been merged. Blockchain activation remains disabled by default, and no public testnet or mainnet deployment has been performed. The Python service performs preliminary completeness screening only; it does not independently verify environmental impact. The browser currently stores the bearer session token in local storage, so authentication is not production-grade. Email verification, password reset, payment settlement/escrow, external-chain event indexing, and an independent security audit remain outstanding.

---

## 1. What CarbonChain is trying to do

The project explores a workflow for managing environmental projects and the carbon credits associated with them:

1. Register an environmental project and describe its evidence.
2. Review and verify the project.
3. Issue a simulated quantity of carbon credits.
4. An administrator tokenizes the issued credits and sets the initial price per credit.
5. Make tokenized, available credits visible in the marketplace.
6. Let registered buyers purchase credits at the current administrator-set price.
7. Let a buyer submit a retirement request for credits in their portfolio.
8. An administrator approves or rejects the request; approval executes retirement and removes the credits from circulation.
9. Keep permanent retirement and administrative audit records for traceability.

Carbon quantities are displayed in **tonnes of carbon dioxide equivalent (tCO₂e)**.

## 2. Current implementation

### Frontend
- React application built with Vite.
- Account registration, login, session restoration, and logout.
- Environmental project registration and editing while a project is pending verification.
- Python evidence-screening action with visible assessment status.
- Manual approval step after a passing completeness screen.
- Project status and lifecycle actions.
- Role-specific dashboards for normal users, administrators, and the master administrator.
- Personal dashboard statistics for users and platform-wide statistics for staff.
- Dedicated navigation pages for the dashboard, project management, marketplace, portfolios, transactions, retirement activity, notifications, and master-admin account management.
- Carbon-credit marketplace and personal buyer portfolio for normal users.
- Staff project-review queue with submitter details, platform portfolio overview, and platform-wide trade and retirement ledgers.
- Master-administrator-only registered-account management and admin promotion/demotion.
- Buyer-submitted retirement requests and an admin review queue for approval or rejection.
- Retirement history view with permanent reference IDs and dates.
- Admin-set initial and updated credit prices, with a price-change audit history.
- Admin-controlled credit issuance quantity and tokenization.

### Backend
- Node.js and Express REST API.
- SQLite database using `better-sqlite3`.
- Account registration, login, current-session, and logout routes.
- User-owned project registration and pending edits; staff project edits with audit logging; Python Oracle screening; reviewer approval; admin-controlled issuance and tokenization.
- Stored Oracle assessment history and latest assessment status on each project.
- Marketplace listings backed by project-owner seller inventory, administrator-controlled pricing, and simulated purchases that transfer credits from seller portfolios to buyer portfolios.
- Retirement request submission, admin approval/rejection, and permanent retirement execution.
- Administrative project-edit and credit-price audit logs.
- Password hashes created with Node.js scrypt and expiring, hashed session tokens.
- Role checks for reviewer/admin-only evidence screening, approval, and issuance.
- User-scoped project, portfolio, trade-history, and retirement-history access for normal users; both buyer and seller receive corresponding BUY/SELL trade-history records.
- Platform-wide project, statistics, portfolio, trade-history, and retirement-ledger views for staff; registered-account management remains master-administrator-only.
- Retirement can only be executed by an administrator after a buyer submits a request.
- Retirement ledger with unique retirement references and admin review records.
- Administrator project cancellation from both project management and marketplace pages, with marketplace delisting, compensating portfolio-balance entries, affected-account notifications, and a permanent cancellation audit. Completed retirement records remain permanent.
- Normal users can delete only their own projects without protected history. Admins and the master administrator can cancel any project, including tokenized marketplace projects; cancellation reverses active credit balances, preserves original trades and completed retirements, and records audit and notification history.
- Database migrations for selected columns from earlier versions.

### Important limitations
- The browser stores the bearer session token in local storage. For production, move to secure HttpOnly cookies, add CSRF protections, rate limiting, email verification, password reset, monitoring, and a security review.
- The first registered account is assigned the protected `master_admin` role. Every later public registration receives the `user` role. Only the master administrator can promote users to `admin` or demote admins back to `user`. Normal users receive personal dashboards; admins receive platform-wide project-review and transaction dashboards; the master administrator also receives account and role management.
- Legacy projects without an owner and the original demo buyer's portfolio, trade, and retirement records are assigned to the first registered account created after this migration.
- In prototype mode, purchases update SQLite balances. When blockchain mode is explicitly enabled, the app uses ERC-1155 wallet transfers and reconciles confirmed receipts. No INR payment or escrow is processed on-chain or by this prototype.
- The Python service screens submission completeness and passes suitable submissions to a human reviewer. The human approval action is still manual. No automated measurement or independent verification of environmental impact is implemented.
- Project evidence is stored as text in the current project form; automated document, image, satellite, or sensor evidence assessment is not implemented.
- The prototype's statistics and sample project values are demonstration data, not independently verified environmental claims.

## 3. Technology stack

| Component | Technology | Current status |
|---|---|---|
| Frontend | React | Implemented |
| Frontend tooling | Vite | Implemented |
| Backend | Node.js, Express | Implemented |
| Database | SQLite, better-sqlite3 | Implemented |
| Version control | Git, GitHub | Used |
| Evidence-screening service | Python, FastAPI | Integrated preliminary completeness screening |
| Smart contracts | Solidity, OpenZeppelin ERC-1155 | Implemented, not deployed |
| Blockchain development | Hardhat | Contract and test suite added; latest recorded CI run passed |
| Wallet connection | Injected EVM wallet / MetaMask | Wallet verification and transaction UI implemented |
| Blockchain network | EVM-compatible RPC | Not configured or deployed |

## 4. Project structure

```text
CarbonChain/
├── client/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── server/
│   ├── server.js
│   ├── package.json
│   └── package-lock.json
├── oracle/
│   ├── main.py
│   ├── requirements.txt
│   ├── test_oracle.py
│   └── README.md
├── .gitignore
├── package.json
└── package-lock.json
```

The Python evidence-screening service is in `oracle/`. The ERC-1155 contract and Hardhat suite are in `blockchain/`. The Express blockchain adapter, wallet-verification routes, transaction intents and receipt reconciliation are in `server/blockchain.js` and `server/blockchain-routes.js`.

## 5. Run the project locally

### Requirements
- Node.js 22 or newer and npm
- Python 3.10 or newer and pip
- Git

### Configure and start the backend

Create `server/.env` if you need to configure the Oracle URL or bootstrap a reviewer/admin account:

```env
ORACLE_URL=http://127.0.0.1:8000
```

Never commit real secrets to GitHub.

Open a terminal in the project folder:

```bash
cd server
npm install
npm start
```

The API runs at:

```text
http://localhost:5000
```

### Start the Python evidence-screening service

Open a second terminal in the project folder:

```bash
cd oracle
py -m venv .venv
.venv\\Scripts\\activate
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Keep this terminal running. The Express backend calls the Oracle at `http://127.0.0.1:8000` by default. You can override this with the `ORACLE_URL` environment variable.

### Remove the temporary Nikhil account (existing local database only)

If the local database contains the temporary registered account named `Nikhil`, stop the backend and run this once from the `server` directory:

```bash
npm run delete-nikhil-account
```

The script displays the matching account and requires the exact confirmation `DELETE NIKHIL`. It deletes that account and its sessions, while preserving its projects and buyer history for transfer to the first remaining or newly registered account. It refuses to delete a master administrator and aborts if the matching account is ambiguous. Back up `server/carbonchain.db` before running it. If other registered accounts remain, the earliest one becomes the master administrator; if none remain, the next account registered becomes the master administrator.

### Start the frontend

Open another terminal in the project folder:

```bash
cd client
npm install
npm run dev
```

Vite displays the local frontend address in the terminal, normally:

```text
http://localhost:5173
```

Keep both terminals running while using the application.

## 6. Backend API reference

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | API health check |
| POST | `/api/auth/register` | Register a normal user account |
| POST | `/api/auth/login` | Log in and create a session |
| GET | `/api/auth/me` | Retrieve the current signed-in account |
| POST | `/api/auth/logout` | Revoke the current session |
| GET | `/api/admin/users` | List registered accounts (master administrator only) |
| PATCH | `/api/admin/users/:id/role` | Promote a user to admin or demote an admin to user (master administrator only) |
| GET | `/api/admin/portfolio` | View platform-wide credit holdings (admin/master administrator only) |
| GET | `/api/projects` | List projects owned by the signed-in user (reviewers/admins can view all) |
| POST | `/api/projects` | Register a project for the signed-in user |
| PUT | `/api/projects/:id` | Users edit their own pending projects; staff can edit any project and create an administrative audit record |
| POST | `/api/projects/:id/assess` | Send project information to the Python completeness-screening service |
| GET | `/api/projects/:id/assessments` | Retrieve stored screening history for a project |
| PUT | `/api/projects/:id/verify` | Reviewer/admin approval after a passing screening |
| PUT | `/api/projects/:id/issue` | Reviewer/admin issuance of an administrator-approved quantity of simulated credits |
| PUT | `/api/projects/:id/tokenize` | Admin tokenization with required initial price per credit |
| PATCH | `/api/credits/:tokenId/price` | Change a credit price (admin/reviewer/master administrator only) |
| GET | `/api/credits/:tokenId/price-history` | View the recorded price-change history |
| GET | `/api/retirement-requests` | List the signed-in user's requests or all requests for staff |
| POST | `/api/retirement-requests` | Submit a buyer retirement request |
| PATCH | `/api/retirement-requests/:id/review` | Approve and execute or reject a retirement request (staff only) |
| GET | `/api/stats` | Retrieve dashboard statistics |
| GET | `/api/marketplace` | List token records with available credits |
| POST | `/api/marketplace/buy` | Purchase available credits for the signed-in user |
| GET | `/api/portfolio` | Retrieve the signed-in user's holdings |
| GET | `/api/trades` | Retrieve the signed-in user's trade history |
| POST | `/api/portfolio/retire` | Disabled; direct retirement is rejected in favour of admin-reviewed requests |
| GET | `/api/retirements` | Retrieve the signed-in user's retirement records |
| DELETE | `/api/projects/:id` | Users delete their own projects without protected history; admins/master admin cancel any project with portfolio reversals, notifications, and audit history |
| GET | `/api/notifications` | Retrieve the signed-in account's notifications |
| PATCH | `/api/notifications/:id/read` | Mark one of the signed-in account's notifications as read |
| GET | `/api/admin/project-cancellations` | View the project cancellation audit (admin/master administrator only) |\n| POST | `/api/blockchain/projects/:projectId/registration-intents` | Prepare a Master Admin/delegated registrar project-registration transaction |\n| POST | `/api/blockchain/projects/:projectId/verification-intents` | Prepare a Master Admin/delegated verifier transaction that records the human-review digest |

### Example authenticated retirement request body

```json
{
  "tokenId": "CC-1-example",
  "credits": 2,
  "reason": "Voluntary retirement"
}
```

Send the session token in the `Authorization: Bearer <token>` header. The server derives the user identity from the session rather than trusting a client-supplied `userId`. A retirement request checks the signed-in buyer's portfolio balance but does not immediately reduce it. An administrator must approve the request; only then are credits deducted and a permanent retirement record created. Rejected requests leave the buyer's portfolio unchanged.

## 7. Python evidence-screening service

The first Python service is available in the `oracle/` folder. It currently performs basic completeness checks on submitted project information and returns either `READY_FOR_HUMAN_REVIEW` or `NEEDS_MORE_INFORMATION`.

The Express backend sends pending project data to this service and stores each assessment in SQLite. A successful result only means the written submission appears complete enough for a human review. It does not prove environmental impact, authenticate evidence, certify credits, or authorize issuance.

See [oracle/README.md](oracle/README.md) for setup, API, and test instructions.

The longer-term Proof-of-Impact Oracle may include evidence integrity checks, measurement review, and independent verification workflows.

Proposed high-level flow:

```text
Environmental project and evidence
              |
              v
       Evidence collection
              |
              v
   Integrity and consistency checks
              |
              v
    Proof-of-Impact assessment
              |
              v
       Verification decision
          /         \
         /           \
    Accepted        Rejected
       |                |
       v                v
Eligible for        No credit
credit issuance     issuance
```

This is a proposed design, not a description of an implemented Python service. The Oracle still needs to be designed, developed, tested, and connected to the backend.

## 8. Blockchain integration status

The PR #4 baseline contains an integrated ERC-1155 operations workflow. The reconciliation work branch extends it with project lifecycle integration, which remains under validation:

- ERC-1155 project-batch token contract with whole-credit token quantities.
- One immutable Master Admin root. Only this address can delegate or revoke operational roles or pause/unpause the contract.
- Operational roles for Admin, Reviewer, Issuer, Market Operator and Retirement Operator. On-chain role delegation is separate from application account roles.
- Wallet ownership verification using short-lived signed challenges. The server never receives or stores wallet private keys.
- Master Admin role-change transaction intents and a UI to grant/revoke roles from the root wallet.
- The Master Admin sets the exact verified issuance cap for each project on-chain. A delegated issuer can mint only that exact quantity, once, to the verified project-owner wallet. SQLite token balances are created only after the expected `CreditsIssued` event is confirmed.
- ERC-1155 marketplace transfer intents. Seller wallet signatures are supported; delegated operators require both Master Admin role delegation and the holder's explicit ERC-1155 approval.
- Retirement approval followed by a holder-signed burn, or a delegated burn requiring holder approval. Portfolio and retirement records are changed only after the expected `CreditsRetired` event is confirmed.
- Transaction hashes, chain IDs, block numbers and event log indexes are persisted for reconciliation.
- Emergency pause/unpause controls and a pending-operation wallet UI.

### Lifecycle reconciliation currently in progress

The PR #4 baseline did not register project references or record human-verification hashes on-chain. The reconciliation branch now adds these contract methods and corresponding backend transaction intents. The older PR #1 code is being used as a reference, not copied wholesale, because its contract, role and database interfaces differ. The combined workflow still needs CI, local-chain end-to-end testing and external-event indexing. Do not merge either draft PR until those checks are complete.

### Still not deployed or production-ready

Blockchain activation remains **off by default**. No RPC endpoint, network, contract address or wallet has been configured, and no public testnet or mainnet transaction has been sent. The backend checks chain ID, contract code, contract root and receipt events when configured.

The marketplace transfers ownership only. It does not provide paid escrow, INR settlement, refunds, dispute handling or payment-provider integration. The demo price and trade ledger are not proof that money changed hands. The contract and backend have not yet passed a full independent security audit. ERC-1155 credits currently use whole-number units.

Before testnet use: reconcile project registration and human verification, complete local-chain end-to-end tests, add external ERC-1155 event indexing with reorg-safe reconciliation, review Master Admin wallet recovery/custody, run dependency and security reviews, and only then consider a separately approved testnet deployment. Verify deployed bytecode and the immutable Master Admin address before configuring the server. Never place a wallet private key or seed phrase in the server or repository.

## 9. Automated repository checks

GitHub Actions checks the Python Oracle, backend JavaScript syntax and backend tests, compiles/tests the Solidity contract, and builds the React frontend.

## 10. Project limitations and responsible use

CarbonChain is an academic prototype for exploring system design. It does not issue certified carbon credits, independently measure environmental impact, or replace recognized carbon standards and registries.

Real-world credit claims require credible measurement, reporting, independent verification, safeguards against double counting, and compliance with applicable standards and laws.

## 11. Contributors

- Rushikesh Baganaver
- Nikhil More
- Torati Ganga Vinod
- Mohammad Sahil
- Samiksha Gawali

---

**CarbonChain**  
*Towards transparent, traceable, and accountable carbon-credit management.*
