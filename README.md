# CarbonChain
### A Blockchain-Based Carbon Credit Trading Platform with Proof-of-Impact Verification

CarbonChain is a proposed blockchain-based platform designed to support transparent carbon credit management and trading through environmental project verification, smart contracts, and Proof-of-Impact Oracles.

The platform aims to connect environmental projects with a transparent carbon credit lifecycle, from project registration and evidence submission to verification, credit issuance, trading, and retirement.

> **Project status:** Prototype under development. The current implementation includes a React frontend, an Express backend, and SQLite-based project management. Blockchain integration and the Python Proof-of-Impact Oracle are planned components of the architecture and should not be considered production-ready.

---

## 1. Project Overview

Carbon credit systems can face challenges involving transparency, verification, traceability, and double counting.

CarbonChain explores how blockchain technology and an oracle-assisted verification process can help address these challenges.

The platform is designed around the following workflow:

1. Environmental project registration
2. Environmental evidence submission
3. Proof-of-Impact Oracle verification
4. Carbon credit issuance
5. Tokenized carbon credit trading
6. Carbon credit retirement

## 2. Key Features

### Currently Implemented

- Environmental project registration
- Project listing and management
- Project verification through the backend API
- Dashboard statistics
- SQLite database integration
- Project deletion
- Carbon credit marketplace interface

### Planned Features

- Python-based Proof-of-Impact Oracle
- Automated environmental evidence assessment
- Solidity smart contracts
- Carbon credit tokenization
- Blockchain-based credit issuance
- Token transfers and trading
- Carbon credit retirement on the blockchain
- MetaMask wallet integration
- Transaction and verification history

## 3. Technology Stack

| Component | Technology |
|---|---|
| Frontend | React.js |
| Frontend tooling | Vite |
| Programming language | JavaScript |
| Backend | Node.js, Express.js |
| Database | SQLite |
| Database library | better-sqlite3 |
| Blockchain | Ethereum-compatible network (planned) |
| Smart contracts | Solidity (planned) |
| Development framework | Hardhat (planned) |
| Wallet | MetaMask (planned) |
| Oracle | Python (planned) |
| Version control | Git and GitHub |

## 4. Project Structure

```text
CarbonChain/
│
├── client/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.jsx
│   ├── package.json
│   └── vite.config.js
│
├── server/
│   ├── server.js
│   ├── package.json
│   └── package-lock.json
│
├── .gitignore
├── package.json
└── package-lock.json
```

Additional directories for the Python oracle and Solidity smart contracts will be incorporated as those components are developed.

## 5. Installation and Setup

### Prerequisites

Install the following:

- Node.js
- npm
- Git

### Step 1: Clone the Repository

```bash
git clone https://github.com/rushikesh-baganaver/CarbonChain.git
```

Navigate to the project directory:

```bash
cd CarbonChain
```

### Step 2: Configure the Backend

Open a terminal:

```bash
cd server
npm install
```

Start the backend server:

```bash
node server.js
```

The backend API runs at:

```text
http://localhost:5000
```

### Step 3: Configure the Frontend

Open a second terminal:

```bash
cd client
npm install
```

Start the React development server:

```bash
npm run dev
```

Open the frontend in your browser:

```text
http://localhost:5173
```

Keep both terminals running while using the application.

## 6. Backend API

The current backend provides the following endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | API health check |
| GET | `/api/projects` | Retrieve environmental projects |
| GET | `/api/stats` | Retrieve dashboard statistics |
| POST | `/api/projects` | Register a new project |
| PUT | `/api/projects/:id/verify` | Verify a project |
| DELETE | `/api/projects/:id` | Delete a project |

The backend uses SQLite to store project information.

## 7. Proof-of-Impact Oracle

The proposed Proof-of-Impact Oracle is intended to assess environmental evidence before carbon credits are issued.

Its proposed workflow is:

```text
Environmental Evidence
         |
         v
Evidence Collection
         |
         v
Integrity and Consistency Checks
         |
         v
Proof-of-Impact Verification
         |
         v
Verification Decision
         |
    +----+----+
    |         |
 VERIFIED   REJECTED
    |         |
    v         v
Credit      No Credit
Issuance    Issuance
```

The oracle is intended to evaluate evidence integrity, consistency, and sufficiency. Its verification decisions will be connected to smart contract operations in a later development stage.

## 8. Expected Outcomes

CarbonChain aims to provide:

- Improved transparency in carbon credit management.
- Traceable carbon credit lifecycle operations.
- Evidence-based environmental project verification.
- Reduced opportunities for duplicate credit issuance.
- Smart-contract-based credit management.
- A framework for more accountable carbon credit trading.

## 9. Project Limitations

The current prototype uses local development infrastructure and test data.

It does not represent a certified carbon registry, independently validated environmental measurement system, or production carbon credit marketplace.

Actual carbon credit issuance and environmental impact claims require appropriate independent verification and compliance with applicable standards.

## 10. Contributors

- Rushikesh Baganaver
- Nikhil More
- Mohammad Sahil
- Samiksha Gawali

## 11. License

This project is currently under development. A license will be added when the project distribution terms are finalized.

---

**CarbonChain**  
*Towards transparent, traceable, and accountable carbon credit management.*