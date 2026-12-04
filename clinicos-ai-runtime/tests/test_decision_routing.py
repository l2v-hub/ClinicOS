import json

import pytest

from clinicos_ai.models.providers import decision


@pytest.fixture
def router(monkeypatch):
    monkeypatch.setenv("AI_TEAM_DECISION_ENDPOINT", "https://example.services.ai.azure.com")
    monkeypatch.setenv("AI_TEAM_DECISION_MODEL", "decision-deployment")
    monkeypatch.setenv("AI_TEAM_DECISION_API_KEY", "example-key")
    monkeypatch.setenv("AI_TEAM_FAST_MODEL", "fast-model")
    monkeypatch.setenv("AI_TEAM_COMPLEX_MODEL", "complex-model")


@pytest.mark.asyncio
@pytest.mark.parametrize(("choice", "probability", "expected"), [
    ("fast", 0.94, "fast-model"),
    ("complex", 0.85, "complex-model"),
    ("fast", 0.5, None),
    ("uncertain", 0.99, None),
])
async def test_routes_only_confident_configured_choices(monkeypatch, router, choice, probability, expected):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def read(self, size):
            return json.dumps({"answers": {"route": {
                "choice": choice, "probabilities": {choice: probability},
            }}}).encode()

        def open(self, request, timeout):
            assert request.full_url == "https://example.services.ai.azure.com/providers/microsoft/v1/systemone"
            assert json.loads(request.data)["state"] == {"question": "Quanti letti?", "has_previous_turns": True}
            return self

    monkeypatch.setattr(decision, "build_opener", lambda *_: Response())
    assert await decision.choose_team_model("Quanti letti?", True, 60) == expected


@pytest.mark.asyncio
async def test_router_error_uses_default(monkeypatch, router):
    def fail(*args):
        raise TimeoutError

    monkeypatch.setattr(decision, "_choose", fail)
    assert await decision.choose_team_model("Quanti letti?", False, 60) is None
