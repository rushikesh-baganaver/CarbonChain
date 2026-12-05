# CarbonChain Evidence Screening Oracle

This is the first Python service in the planned Proof-of-Impact Oracle workstream.

## What it currently does

The service performs preliminary submission-completeness checks:

- Confirms basic project details are present.
- Checks that the project description contains enough context for an initial review.
- Checks that an evidence description has been supplied in reasonable detail.
- Confirms that the estimated carbon-reduction value is positive.

A complete submission receives the status `READY_FOR_HUMAN_REVIEW`. An incomplete submission receives `NEEDS_MORE_INFORMATION`.

## Important limitation

This is **not** an environmental measurement or verification system. It does not inspect uploaded documents, satellite images, sensor data, meter readings, or registry records. It cannot prove that a claimed reduction happened, authenticate evidence, certify carbon credits, or authorize issuance.

A successful result means only that the submission has enough written information to be passed to a qualified human reviewer.

## Requirements

- Python 3.10 or newer
- pip

## Install

From the repository root:

```bash
cd oracle
python -m venv .venv
```

Activate the environment:

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
```

Windows Command Prompt:

```bat
.venv\Scripts\activate.bat
```

macOS/Linux:

```bash
source .venv/bin/activate
```

Install packages:

```bash
pip install -r requirements.txt
```

## Run the service

```bash
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Health check:

```text
http://127.0.0.1:8000/health
```

Interactive API documentation:

```text
http://127.0.0.1:8000/docs
```

## Run tests

With the virtual environment activated:

```bash
python -m unittest -v
```

## Example request

Send a POST request to `/assess`:

```json
{
  "project_id": 7,
  "name": "Community Solar Project",
  "project_type": "Renewable Energy",
  "location": "Nashik, Maharashtra",
  "description": "A community solar installation supplying renewable electricity to nearby homes and reducing grid electricity demand.",
  "carbon_reduction": 125.5,
  "evidence": "Monthly generation reports, inverter readings, installation records, and electricity meter summaries are available for review."
}
```

The response includes an assessment ID, individual check results, recommendations, and explicit flags stating that automated verification and credit issuance are not authorized.
