import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAICompatibleJudgeProvider } from '../src/providers/judge/openai-compatible.js';
import type { EvaluationContext, JudgeProfile } from '../src/providers/judge/types.js';

const profile: JudgeProfile = {
  judgeId: 'judge-1',
  provider: 'openai-compatible',
  model: 'configured-model',
  modelVersion: 'configured-model-2026-12',
  baseUrl: 'https://provider.example/v1/chat/completions',
  apiKey: 'test-secret-not-for-logs',
  estimatedCostUsd: 0.01
};

const context: EvaluationContext = {
  matchId: 'match-01',
  topic: 'Should AI be regulated?',
  additionalContext: '',
  turnId: 'turn-02',
  round: 1,
  stage: 'Argument exchange',
  speakerTeam: 'B',
  speakerName: 'Team B',
  speakerSide: 'CONTRA',
  responseVersion: 1,
  response: 'A reasoned response.',
  previousTurns: [{
    turnId: 'turn-01',
    round: 1,
    stage: 'Opening statement',
    team: 'A',
    teamName: 'Team A',
    side: 'PRO',
    response: 'Prior argument only.'
  }]
};

test('OpenAI-compatible judge adapter validates scores and computes total server-side', async () => {
  const valid = {
    scores: { logic: 18, evidence: 17, rebuttal: 16, depth: 15, clarity: 14 },
    rationale: 'The response is coherent and engages the earlier argument.'
  };
  const provider = new OpenAICompatibleJudgeProvider(1000, async (_url, init) => {
    const request = JSON.parse(String(init?.body || '{}'));
    assert.equal(request.model, profile.model);
    const prompt = request.messages.map((item: { content: string }) => item.content).join('\n');
    assert.match(prompt, /Prior argument only/);
    assert.doesNotMatch(prompt, /future response/i);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + profile.apiKey);
    return new Response(JSON.stringify({
      id: 'provider-request-01',
      choices: [{ message: { content: JSON.stringify(valid) } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  const result = await provider.evaluateResponse(profile, context);
  assert.equal(result.total, 80);
  assert.equal(result.requestId, 'provider-request-01');
  assert.equal(result.scores.logic, 18);
  assert.equal(result.actualCostUsd, null);
});

test('OpenAI-compatible judge adapter rejects out-of-range scores', async () => {
  const provider = new OpenAICompatibleJudgeProvider(1000, async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          scores: { logic: 21, evidence: 10, rebuttal: 10, depth: 10, clarity: 10 },
          rationale: 'Invalid score should be rejected.'
        })
      }
    }]
  }), { status: 200 }));

  await assert.rejects(provider.evaluateResponse(profile, context), /required rubric schema/);
});

test('OpenAI-compatible judge adapter reports provider HTTP failures without exposing credentials', async () => {
  const provider = new OpenAICompatibleJudgeProvider(1000, async () => new Response('provider error', { status: 429 }));
  await assert.rejects(provider.evaluateResponse(profile, context), (error: unknown) =>
    error instanceof Error && error.message === 'Judge provider returned HTTP 429.' &&
    !error.message.includes(profile.apiKey)
  );
});
