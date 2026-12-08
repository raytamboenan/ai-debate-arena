import test from "node:test";
import assert from "node:assert/strict";
import { __test } from "./index.js";

test("moderator cannot close before the five-round minimum", () => {
  assert.equal(__test.effectiveDecision("CLOSE", 1, 10), "CONTINUE");
  assert.equal(__test.effectiveDecision("FINAL_EXCHANGE", 4, 10), "CONTINUE");
});

test("moderator decisions are honored after the minimum", () => {
  assert.equal(__test.effectiveDecision("CLOSE", 5, 10), "CLOSE");
  assert.equal(__test.effectiveDecision("FINAL_EXCHANGE", 6, 10), "FINAL_EXCHANGE");
  assert.equal(__test.effectiveDecision("CONTINUE", 10, 10), "CLOSE");
});

test("team sides remain opposite", () => {
  const match = { team_a_side: "PRO" };
  assert.equal(__test.sideForTeam(match, "A"), "PRO");
  assert.equal(__test.sideForTeam(match, "B"), "CONTRA");
  assert.equal(__test.sideForTeam({ team_a_side: "CONTRA" }, "B"), "PRO");
});

test("model JSON parser extracts a JSON object", () => {
  assert.deepEqual(__test.parseModelJson("{\"decision\":\"CLOSE\"}"), { decision: "CLOSE" });
});

test("judge scores require all five valid rubric values", () => {
  const scores = { logic: 18, evidence: 17, rebuttal: 16, depth: 19, clarity: 15 };
  assert.deepEqual(__test.validateJudgeScores(scores), scores);
  assert.equal(__test.totalScore(scores), 85);
  assert.throws(() => __test.validateJudgeScores({ logic: 20 }), /must be between 0 and 20/);
  assert.throws(() => __test.validateJudgeScores({ ...scores, clarity: 21 }), /must be between 0 and 20/);
});

test("engine readiness stays closed until free bindings and session secret exist", () => {
  const disabled = __test.engineConfiguration({});
  assert.equal(disabled.enabled, false);
  assert.ok(disabled.reasons.length >= 4);

  const enabled = __test.engineConfiguration({
    AI_ENABLED: "true",
    AI_MODEL: "@cf/google/gemma-4-26b-a4b-it",
    AI: { run() {} },
    DEBATE_QUEUE: { send() {} },
    SESSION_SIGNING_SECRET: "test-secret"
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.finalJudgeCount, 5);
  assert.equal(enabled.minRounds, 5);
  assert.equal(enabled.maxRounds, 10);
  assert.equal(enabled.estimatedMaxCostUsd, 0);
});
