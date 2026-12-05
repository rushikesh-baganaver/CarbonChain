from datetime import datetime, timezone
from uuid import uuid4

from fastapi import FastAPI
from pydantic import BaseModel, Field


app = FastAPI(
    title="CarbonChain Proof-of-Impact Oracle",
    description=(
        "A preliminary evidence-completeness screening service. "
        "It does not independently verify environmental impact."
    ),
    version="0.1.0",
)


class ProjectEvidence(BaseModel):
    project_id: int = Field(gt=0)
    name: str = Field(min_length=1)
    project_type: str = Field(min_length=1)
    location: str = Field(min_length=1)
    description: str = Field(min_length=1)
    carbon_reduction: float = Field(gt=0)
    evidence: str = Field(min_length=1)


def assess_project(project: ProjectEvidence) -> dict:
    """Run transparent completeness checks, not environmental verification."""
    details_complete = all(
        value.strip()
        for value in (
            project.name,
            project.project_type,
            project.location,
        )
    )
    description_has_context = len(project.description.strip()) >= 30
    evidence_has_detail = len(project.evidence.strip()) >= 60
    reduction_is_positive = project.carbon_reduction > 0

    checks = [
        {
            "name": "project_details_complete",
            "passed": details_complete,
            "explanation": (
                "Project name, type, and location are present."
                if details_complete
                else "Provide the project name, type, and location."
            ),
        },
        {
            "name": "description_has_context",
            "passed": description_has_context,
            "explanation": (
                "The project description contains sufficient context for an initial review."
                if description_has_context
                else "Add more detail to the project description (at least 30 characters)."
            ),
        },
        {
            "name": "evidence_has_detail",
            "passed": evidence_has_detail,
            "explanation": (
                "An evidence description has been provided for human review."
                if evidence_has_detail
                else "Add a more detailed evidence description (at least 60 characters)."
            ),
        },
        {
            "name": "reduction_is_positive",
            "passed": reduction_is_positive,
            "explanation": (
                "The estimated carbon-reduction value is greater than zero."
                if reduction_is_positive
                else "Provide a positive estimated carbon-reduction value."
            ),
        },
    ]

    all_checks_passed = all(check["passed"] for check in checks)
    recommendations = [
        check["explanation"] for check in checks if not check["passed"]
    ]

    if all_checks_passed:
        recommendations.append(
            "Send the project and its supporting documents to a qualified human reviewer."
        )

    return {
        "assessment_id": str(uuid4()),
        "project_id": project.project_id,
        "assessed_at": datetime.now(timezone.utc).isoformat(),
        "assessment_status": (
            "READY_FOR_HUMAN_REVIEW"
            if all_checks_passed
            else "NEEDS_MORE_INFORMATION"
        ),
        "checks": checks,
        "recommendations": recommendations,
        "automated_verification": False,
        "credit_issuance_authorized": False,
        "notice": (
            "This service checks submission completeness only. It does not prove "
            "carbon reductions, validate evidence authenticity, certify credits, "
            "or authorize credit issuance."
        ),
    }


@app.get("/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "service": "CarbonChain Evidence Screening Oracle",
        "mode": "preliminary_completeness_screening",
    }


@app.post("/assess")
def assess(project: ProjectEvidence) -> dict:
    return assess_project(project)
