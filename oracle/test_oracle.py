import unittest

from main import ProjectEvidence, assess_project


class OracleAssessmentTests(unittest.TestCase):
    def make_project(self, **overrides):
        data = {
            "project_id": 7,
            "name": "Community Solar Project",
            "project_type": "Renewable Energy",
            "location": "Nashik, Maharashtra",
            "description": (
                "A community solar installation supplying renewable electricity "
                "to nearby homes and reducing grid electricity demand."
            ),
            "carbon_reduction": 125.5,
            "evidence": (
                "Monthly generation reports, inverter readings, installation "
                "records, and electricity meter summaries are available for review."
            ),
        }
        data.update(overrides)
        return ProjectEvidence(**data)

    def test_complete_submission_is_sent_for_human_review(self):
        result = assess_project(self.make_project())

        self.assertEqual(result["assessment_status"], "READY_FOR_HUMAN_REVIEW")
        self.assertTrue(all(check["passed"] for check in result["checks"]))
        self.assertFalse(result["automated_verification"])
        self.assertFalse(result["credit_issuance_authorized"])

    def test_short_evidence_needs_more_information(self):
        result = assess_project(self.make_project(evidence="Some documents exist."))

        self.assertEqual(result["assessment_status"], "NEEDS_MORE_INFORMATION")
        self.assertFalse(result["checks"][2]["passed"])

    def test_short_description_needs_more_information(self):
        result = assess_project(self.make_project(description="Solar project."))

        self.assertEqual(result["assessment_status"], "NEEDS_MORE_INFORMATION")
        self.assertFalse(result["checks"][1]["passed"])

    def test_non_positive_reduction_is_rejected_by_input_model(self):
        with self.assertRaises(ValueError):
            self.make_project(carbon_reduction=0)


if __name__ == "__main__":
    unittest.main()
