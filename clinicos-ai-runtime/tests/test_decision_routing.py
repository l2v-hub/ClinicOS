import json
import os
import unittest
from unittest.mock import patch

from clinicos_ai.models.providers import decision


class DecisionRoutingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "AI_TEAM_DECISION_ENDPOINT": "https://example.services.ai.azure.com",
            "AI_TEAM_DECISION_MODEL": "decision-deployment",
            "AI_TEAM_DECISION_API_KEY": "example-key",
            "AI_TEAM_FAST_MODEL": "fast-model",
            "AI_TEAM_COMPLEX_MODEL": "complex-model",
        }))

    async def test_routes_only_confident_configured_choices(self):
        for choice, probability, expected in (
            ("fast", 0.94, "fast-model"),
            ("complex", 0.85, "complex-model"),
            ("fast", 0.5, None),
            ("uncertain", 0.99, None),
        ):
            with self.subTest(choice=choice, probability=probability):
                self._check_choice = choice
                self._check_probability = probability
                with patch.object(decision, "build_opener", return_value=self):
                    model = await decision.choose_team_model("Quanti letti?", True, 60)
                self.assertEqual(model, expected)

    def open(self, request, timeout):
        self.assertEqual(request.full_url, "https://example.services.ai.azure.com/providers/microsoft/v1/systemone")
        self.assertEqual(json.loads(request.data)["state"],
                         {"question": "Quanti letti?", "has_previous_turns": True})
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    def read(self, size):
        return json.dumps({"answers": {"route": {
            "choice": self._check_choice, "probabilities": {self._check_choice: self._check_probability},
        }}}).encode()

    async def test_router_error_uses_default(self):
        with patch.object(decision, "_choose", side_effect=TimeoutError):
            self.assertIsNone(await decision.choose_team_model("Quanti letti?", False, 60))
