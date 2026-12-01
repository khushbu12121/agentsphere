"""Prompt regression evals: plan output schema + tool choice + grounded answer checks."""
import json
from pathlib import Path

import pytest

DATASET = json.loads((Path(__file__).resolve().parents[2] / "evals" / "prompt-regression.json").read_text())


@pytest.mark.parametrize("case", DATASET["cases"], ids=[c["id"] for c in DATASET["cases"]])
def test_eval_case(client, case):
    tools = [{"key": t, "name": t, "description": ""} for t in case["tools"]]
    plan_res = client.post("/v1/generate", json={"provider": "demo", "mode": "plan", "system_prompt": case.get("system_prompt", "You are helpful."), "user_input": case["input"], "tools": tools})
    assert plan_res.status_code == 200
    plan = json.loads(plan_res.json()["text"])  # output schema check
    assert set(plan) == {"thought", "tool_calls"}
    assert isinstance(plan["tool_calls"], list) and len(plan["tool_calls"]) <= 5
    chosen = [c["tool"] for c in plan["tool_calls"]]
    assert all(t in case["tools"] for t in chosen), "planner used a tool outside the allowlist"
    for t in case["expect_tools"]:
        assert t in chosen
    for t in case.get("forbid_tools", []):
        assert t not in chosen
    if "answer_contains" in case or "answer_not_contains" in case:
        ans = client.post("/v1/generate", json={"provider": "demo", "mode": "answer", "system_prompt": case.get("system_prompt", "You are helpful."), "user_input": case["input"],
                                                 "knowledge": case.get("knowledge", []), "tool_results": case.get("tool_results", [])}).json()["text"]
        for s in case.get("answer_contains", []):
            assert s.lower() in ans.lower(), f"missing '{s}' in: {ans}"
        for s in case.get("answer_not_contains", []):
            assert s.lower() not in ans.lower()
