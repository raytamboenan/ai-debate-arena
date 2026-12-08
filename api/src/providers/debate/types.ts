import type { JudgeProfile } from '../judge/types.js';

export type DebateProviderRequest = {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens: number;
};

export type DebateProviderResult = {
  content: string;
  requestId: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  actualCostUsd: number | null;
};

export interface DebateGenerationProvider {
  generate(profile: JudgeProfile, request: DebateProviderRequest): Promise<DebateProviderResult>;
}
