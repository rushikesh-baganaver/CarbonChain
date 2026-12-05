# CarbonChain
### A Carbon Credit Management and Trading Prototype with Proof-of-Impact Verification

CarbonChain is a student project exploring how environmental projects and carbon credits could be managed through a transparent digital workflow.

The prototype currently uses a React frontend, an Express backend, and an SQLite database. It supports project registration and management, a simulated carbon-credit lifecycle, a marketplace, demo buyer portfolios, purchases, and retirement records.

> **Important project status:** This is a local development prototype. The current demo user system is not secure authentication. Credit issuance and trading are simulated in SQLite. The Python evidence-screening service is connected to the Node.js backend. It performs preliminary completeness checks only and does not verify real environmental impact. Solidity smart contracts, blockchain transactions, and MetaMask integration are not implemented yet. This prototype is not a certified carbon registry or a production carbon-credit marketplace.

---

## 1. What CarbonChain is trying to do

The project explores a workflow for managing environmental projects and the carbon credits associated with them:

1. Register an environmental project and describe its evidence.
2. Review and verify the project.
3. Issue a simulated quantity of carbon credits.
4. Tokenize the issued credits in the local database.
5. Make available credits visible in the marketplace.
6. Let demo buyers purchase credits.
7. Let a buyer retire only the credits held in their own demo portfolio.
8. Keep a retirement record for traceability.

Carbon quantities are displayed in **tonnes of carbon dioxide equivalent (tCO₂e)**.

## 2. Current implementation

### Frontend
- React application built with Vite.
- Environmental project registration form.
- Python evidence-screening action with visible assessment status.
- Manual approval step after a passing completeness screen.
- Project status and lifecycle actions.
- Dashboard statistics.
- Carbon-credit marketplace.
- Demo account selector for switching between local test users.
- User-specific buyer portfolios and purchase history.
- Buyer-owned credit retirement action.
- Retirement history view with permanent reference IDs and dates.

### Backend
- Node.js and Express REST API.
- SQLite database using `better-sqlite3`.
- Project registration, Python Oracle screening, human approval, issuance, and tokenization routes.
- Stored Oracle assessment history and latest assessment status on each project.
- Marketplace listing and simulated purchase transactions.
- Demo user records.
- User-scoped portfolio, trade-history, and retirement-history queries.
- Demo account switching in the frontend (not secure authentication).
- Buyer-owned credit retirement.
- Retirement ledger with unique retirement references.
- Project deletion checks that reject deletion when transaction, portfolio, retirement, or evidence-screening history exists.
- Database migrations for selected columns from earlier versions.

### Important limitations
- Demo users are selected by a `userId` value. This is for development only and does not prove a user's identity.
- No password login, sessions, access tokens, or production authorization are implemented.
- Purchases and retirements update the local SQLite database. They are not blockchain transactions.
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
| Smart contracts | Solidity | Planned |
| Blockchain development | Hardhat | Planned |
| Wallet connection | MetaMask | Planned |
| Blockchain network | Ethereum-compatible test network | Planned |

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

The Python evidence-screening service is in `oracle/` and is called by the Express backend. The Solidity contract folder will be added when blockchain development begins.

## 5. Run the project locally

### Requirements
- Node.js 18.17 or newer and npm
- Python 3.10 or newer and pip
- Git

### Start the backend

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
| GET | `/api/users` | List demo users |
| POST | `/api/users` | Create a demo user |
| GET | `/api/projects` | List environmental projects |
| POST | `/api/projects` | Register a project |
| POST | `/api/projects/:id/assess` | Send project information to the Python completeness-screening service |
| GET | `/api/projects/:id/assessments` | Retrieve stored screening history for a project |
| PUT | `/api/projects/:id/verify` | Record manual human approval after a passing screening |
| PUT | `/api/projects/:id/issue` | Issue simulated credits for a verified project |
| PUT | `/api/projects/:id/tokenize` | Create a local token record for issued credits |
| GET | `/api/stats` | Retrieve dashboard statistics |
| GET | `/api/marketplace` | List token records with available credits |
| POST | `/api/marketplace/buy` | Purchase available credits for a demo user |
| GET | `/api/portfolio?userId=1` | Retrieve a demo user's holdings |
| GET | `/api/trades?userId=1` | Retrieve a demo user's trade history |
| POST | `/api/portfolio/retire` | Retire credits owned by a demo user |
| GET | `/api/retirements?userId=1` | Retrieve a demo user's retirement records |
| DELETE | `/api/projects/:id` | Delete a project only when it has no protected history |

### Example retirement request

```json
{
  "userId": 1,
  "tokenId": "CC-1-example",
  "credits": 2,
  "reason": "Voluntary retirement"
}
```

The retirement endpoint checks the buyer's portfolio balance, reduces that balance, and creates a retirement record. The project-wide retirement endpoint has been removed so that a buyer cannot retire credits they do not own.

The `userId` parameter is a demo selector, not authentication. Do not expose this API as a real financial or environmental-credit service without implementing proper identity, authorization, validation, audit, and operational controls.

## 7. Initial Python evidence-screening service

The first Python service is available in the `oracle/` folder. It currently performs basic completeness checks on submitted project information and returns either `READY_FOR_HUMAN_REVIEW` or `NEEDS_MORE_INFORMATION`.

It is a standalone prototype and is not yet connected to the Express backend. A successful result only means the written submission appears complete enough for a human review. It does not prove environmental impact, authenticate evidence, certify credits, or authorize issuance.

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

## 8. Planned blockchain integration

The planned blockchain stage may include:
- Solidity smart contracts for credit lifecycle operations.
- Contract tests and local development using Hardhat.
- A suitable test network.
- Wallet connection through MetaMask.
- On-chain issuance, transfer, and retirement records.
- A link between Oracle verification results and contract permissions.

These features must not be described as implemented until the contracts, tests, and integration are present in the repository and working.

## 9. Automated repository checks

GitHub Actions runs the Python Oracle unit tests, checks backend JavaScript syntax, installs frontend dependencies, and builds the React frontend on pushes and pull requests to `main`.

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
