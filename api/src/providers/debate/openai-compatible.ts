import type { JudgeProfile } from '../judge/types.js';
import type { DebateGenerationProvider, DebateProviderRequest, DebateProviderResult } from './types.js';

type ChatCompletionPayload = {
  id?: string;
  choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> | null } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  cost_usd?: number;
};

export class OpenAICompatibleDebateProvider implements DebateGenerationProvider {
  constructor(
    private readonly timeoutMs: number,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  async generate(profile: JudgeProfile, request: DebateProviderRequest): Promise<DebateProviderResult> {
    const response = await this.fetcher(profile.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + profile.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: profile.model,
        temperature: request.temperature ?? 0.4,
        max_tokens: request.maxTokens,
        messages: [
          { role: 'system', content: request.systemPrompt },
          { role: 'user', content: request.userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    if (!response.ok) {
      throw new Error('Debate provider returned HTTP ' + response.status + '.');
    }

    const payload = await response.json() as ChatCompletionPayload;
    const raw = payload.choices?.[0]?.message?.content;
    const content = typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? raw.map((part) => part.text || '').join('\n')
        : '';
    if (!content.trim()) throw new Error('Debate provider returned an empty response.');

    const promptTokens = Number.isInteger(payload.usage?.prompt_tokens) ? payload.usage?.prompt_tokens as number : null;
    const completionTokens = Number.isInteger(payload.usage?.completion_tokens) ? payload.usage?.completion_tokens as number : null;
    const actualCostUsd = typeof payload.cost_usd === 'number' && Number.isFinite(payload.cost_usd) && payload.cost_usd >= 0
      ? payload.cost_usd
      : null;

    return {
      content: content.trim(),
      requestId: payload.id || response.headers.get('x-request-id'),
      promptTokens,
      completionTokens,
      actualCostUsd
    };
  }
}
