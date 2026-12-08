import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceModeratorDecision, buildAIDebateVerdict, buildDebateTranscript } from '../src/services/ai-debate.js';
import { OpenAICompatibleDebateProvider } from '../src/providers/debate/openai-compatible.js';
import type { JudgeProfile } from '../src/providers/judge/types.js';

const profile: JudgeProfile = {
  judgeId: 'debate-team-a',
  provider: 'openai-compatible',
  model: 'configured-model',
  modelVersion: 'configured-model-2026-12',
  baseUrl: 'https://provider.example/v1/chat/completions',
  apiKey: 'test-secret-not-for-logs',
  estimatedCostUsd: 0.02
};

const scores = (a: number, b: number) => ({
  logic: { a, b },
  evidence: { a, b },
  rebuttal: { a, b },
  depth: { a, b },
  clarity: { a, b }
});

test('moderator cannot close or call final exchange before five complete rounds', () => {
  assert.deepEqual(enforceModeratorDecision('CLOSE', 4, 5, 10), {
    effectiveDecision: 'CONTINUE',
    overridden: true,
    reason: 'The minimum of five complete paired rounds has not been reached.'
  });
  assert.equal(enforceModeratorDecision('FINAL_EXCHANGE', 3, 5, 10).effectiveDecision, 'CONTINUE');
});

test('moderator can close after the five-round minimum and is capped at ten rounds', () => {
  assert.equal(enforceModeratorDecision('CLOSE', 5, 5, 10).effectiveDecision, 'CLOSE');
  assert.equal(enforceModeratorDecision('FINAL_EXCHANGE', 7, 5, 10).effectiveDecision, 'FINAL_EXCHANGE');
  assert.equal(enforceModeratorDecision('CONTINUE', 10, 5, 10).effectiveDecision, 'CLOSE');
});

test('final verdict stays pending until all five independent judges complete', () => {
  const four = Array.from({ length: 4 }, (_, index) => ({
    judgeId: 'judge-' + (index + 1),
    model: 'model-' + (index + 1),
    scores: scores(18, 14),
    rationale: 'A detailed independent assessment.',
    keyReasons: ['Reason one', 'Reason two', 'Reason three']
  }));
  const pending = buildAIDebateVerdict({
    teamA: { name: 'Team A', side: 'PRO' },
    teamB: { name: 'Team B', side: 'CONTRA' },
    judges: four
  });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.judgeCount, 4);
  assert.equal(pending.winner, null);
});

test('final verdict averages the complete five-judge rubric and determines a winner server-side', () => {
  const judges = Array.from({ length: 5 }, (_, index) => ({
    judgeId: 'judge-' + (index + 1),
    model: 'model-' + (index + 1),
    scores: scores(18, 14),
    rationale: 'Team A supports its central claims and weighs the decisive clash.',
    keyReasons: ['Strong logic', 'Relevant evidence', 'Direct rebuttal']
  }));
  const verdict = buildAIDebateVerdict({
    teamA: { name: 'Team A', side: 'PRO' },
    teamB: { name: 'Team B', side: 'CONTRA' },
    judges
  });
  assert.equal(verdict.status, 'completed');
  assert.equal(verdict.judgeCount, 5);
  assert.equal(verdict.winner, 'A');
  assert.equal(verdict.teamA?.score, 90);
  assert.equal(verdict.teamB?.score, 70);
  assert.equal(verdict.judges.length, 5);
});

test('OpenAI-compatible debate adapter sends server-side credentials and returns usage metadata', async () => {
  const provider = new OpenAICompatibleDebateProvider(1000, async (url, init) => {
    assert.equal(url, profile.baseUrl);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + profile.apiKey);
    const request = JSON.parse(String(init?.body || '{}'));
    assert.equal(request.model, profile.model);
    assert.equal(request.max_tokens, 900);
    assert.match(request.messages[0].content, /neutral debate moderator/);
    return new Response(JSON.stringify({
      id: 'debate-request-01',
      choices: [{ message: { content: '{"decision":"CONTINUE"}' } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
      cost_usd: 0.004
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const result = await provider.generate(profile, {
    systemPrompt: 'You are a neutral debate moderator.',
    userPrompt: 'Review the round.',
    maxTokens: 900,
    temperature: 0.1
  });
  assert.equal(result.content, '{"decision":"CONTINUE"}');
  assert.equal(result.requestId, 'debate-request-01');
  assert.equal(result.promptTokens, 120);
  assert.equal(result.completionTokens, 30);
  assert.equal(result.actualCostUsd, 0.004);
});

test('OpenAI-compatible debate adapter sanitizes HTTP provider errors', async () => {
  const provider = new OpenAICompatibleDebateProvider(1000, async () => new Response('private provider error', { status: 429 }));
  await assert.rejects(provider.generate(profile, {
    systemPrompt: 'system',
    userPrompt: 'user',
    maxTokens: 100
  }), (error: unknown) =>
    error instanceof Error &&
    error.message === 'Debate provider returned HTTP 429.' &&
    !error.message.includes(profile.apiKey)
  );
});

test('moderator and final judges receive a bounded transcript containing every round', () => {
  const turns = Array.from({ length: 20 }, (_, index) => {
    const round = Math.floor(index / 2) + 1;
    const team = index % 2 === 0 ? 'A' : 'B';
    return {
      turn_id: 'turn-' + index,
      sequence_number: index + 1,
      round_number: round,
      stage: round === 1 ? 'opening' as const : 'argument_rebuttal' as const,
      team: team as 'A' | 'B',
      speaker_name: 'Team ' + team,
      side: team === 'A' ? 'PRO' as const : 'CONTRA' as const,
      response: 'START-R' + round + '-' + team + '-' + 'x'.repeat(1800) + '-ENDING-R' + round + '-' + team,
      key_claims: [],
      claims_requiring_verification: [],
      created_at: new Date()
    };
  });
  const transcript = buildDebateTranscript(turns, 10000);
  assert.ok(transcript.length <= 10000);
  for (let round = 1; round <= 10; round += 1) {
    assert.match(transcript, new RegExp('ROUND ' + round + ' ·'));
  }
  assert.match(transcript, /ENDING-R10-B/);
  assert.match(transcript, /Middle section clipped/);
});
