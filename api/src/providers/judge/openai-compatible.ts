import { z } from 'zod';
import type {
  EvaluationContext,
  JudgeProfile,
  JudgeProvider,
  JudgeProviderResult,
  JudgeScores
} from './types.js';

const scoreSchema = z.object({
  logic: z.number().int().min(0).max(20),
  evidence: z.number().int().min(0).max(20),
  rebuttal: z.number().int().min(0).max(20),
  depth: z.number().int().min(0).max(20),
  clarity: z.number().int().min(0).max(20)
}).strict();

const outputSchema = z.object({
  scores: scoreSchema,
  rationale: z.string().trim().min(8).max(3000)
}).strict();

type ChatCompletionPayload = {
  id?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
};

function buildPrompt(context: EvaluationContext): string {
  const prior = context.previousTurns.length
    ? context.previousTurns.map((turn) =>
        'TURN ' + turn.round + ' · ' + turn.stage + ' · TEAM ' + turn.team +
        ' (' + turn.teamName + ', ' + turn.side + ')\n' + turn.response
      ).join('\n\n')
    : 'No prior responses. This is the opening response.';

  return [
    'Evaluate exactly one debate response as one independent judge.',
    'Return only a JSON object with keys scores and rationale.',
    'scores must contain integer values 0 through 20 for logic, evidence, rebuttal, depth, and clarity.',
    'Do not include a total. The server calculates the total.',
    'Do not mention or infer other judges, their scores, or their rationales.',
    'Score the speaker response only, not the opponent or the match winner.',
    'Apply the same standard to PRO and CONTRA.',
    'An opening statement cannot lose rebuttal points for not answering future arguments.',
    'A new argument is allowed, but it does not erase material opponent arguments already in the prior transcript.',
    'Do not invent facts, citations, or evidence. Distinguish unsupported claims from proven falsehoods.',
    'Use concise, specific rationale grounded in the supplied text.',
    '',
    'MOTION: ' + context.topic,
    'ADDITIONAL CONTEXT: ' + (context.additionalContext || 'None supplied.'),
    'CURRENT SPEAKER: Team ' + context.speakerTeam + ' · ' + context.speakerName,
    'POSITION: ' + context.speakerSide,
    'ROUND: ' + context.round,
    'STAGE: ' + context.stage,
    '',
    'RUBRIC:',
    'logic (0-20): coherence, consistency, definitions, and reasoning.',
    'evidence (0-20): relevance and quality of support, accuracy, and careful treatment of unverifiable claims.',
    'rebuttal (0-20): response to material opponent arguments already presented in prior turns.',
    'depth (0-20): development, strategic prioritization, and non-repetitive substance.',
    'clarity (0-20): clarity, relevance of impact to the motion, and persuasive force.',
    '',
    'PRIOR TRANSCRIPT (chronological; no future turns):',
    prior,
    '',
    'CURRENT RESPONSE TO EVALUATE:',
    context.response
  ].join('\n');
}

export class OpenAICompatibleJudgeProvider implements JudgeProvider {
  constructor(
    private readonly timeoutMs: number,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  async evaluateResponse(profile: JudgeProfile, context: EvaluationContext): Promise<JudgeProviderResult> {
    const response = await this.fetcher(profile.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + profile.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: profile.model,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content: 'You are a rigorous, independent debate response evaluator. Follow the requested JSON schema exactly.'
          },
          { role: 'user', content: buildPrompt(context) }
        ]
      }),
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    if (!response.ok) {
      throw new Error('Judge provider returned HTTP ' + response.status + '.');
    }

    const payload = await response.json() as ChatCompletionPayload;
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error('Judge provider returned an empty response.');

    let decoded: unknown;
    try {
      decoded = JSON.parse(content);
    } catch {
      throw new Error('Judge provider did not return valid JSON.');
    }

    const parsed = outputSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new Error('Judge provider returned scores outside the required rubric schema.');
    }

    const scores: JudgeScores = parsed.data.scores;
    const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
    return {
      scores,
      total,
      rationale: parsed.data.rationale,
      requestId: payload.id || response.headers.get('x-request-id'),
      actualCostUsd: null
    };
  }
}
