import { z } from 'zod';
import type {
  AvatarProvider,
  AvatarProviderConfig,
  AvatarResult,
  TTSProvider,
  TTSProviderConfig,
  TTSResult,
  WordAlignment
} from './types.js';

const alignmentSchema = z.array(z.object({
  text: z.string().min(1).max(500),
  startMs: z.number().int().min(0),
  endMs: z.number().int().positive()
}).strict()).min(1).max(30000);

const ttsResponseSchema = z.object({
  audioBase64: z.string().min(16).max(80_000_000),
  contentType: z.enum(['audio/mpeg', 'audio/wav']),
  durationMs: z.number().int().positive().max(60 * 60 * 1000),
  alignment: alignmentSchema,
  requestId: z.string().max(240).optional(),
  actualCostUsd: z.number().nonnegative().nullable().optional()
}).strict();

const avatarResponseSchema = z.object({
  videoBase64: z.string().min(16).max(160_000_000),
  contentType: z.literal('video/mp4'),
  durationMs: z.number().int().positive().max(60 * 60 * 1000),
  lipSyncStatus: z.enum(['verified', 'unverified']),
  requestId: z.string().max(240).optional(),
  actualCostUsd: z.number().nonnegative().nullable().optional()
}).strict();

function validateAlignment(alignment: WordAlignment[], durationMs: number): void {
  let previousEnd = 0;
  for (const item of alignment) {
    if (item.startMs < previousEnd || item.endMs <= item.startMs || item.endMs > durationMs) {
      throw new Error('Media provider returned invalid or overlapping word-alignment timing.');
    }
    previousEnd = item.endMs;
  }
}

async function postJson(
  url: string,
  apiKey: string,
  timeoutMs: number,
  body: Record<string, unknown>,
  label: string
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    throw new Error(label + ' provider request failed or timed out.');
  }
  if (!response.ok) {
    throw new Error(label + ' provider returned HTTP ' + response.status + '.');
  }
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(label + ' provider must return the documented JSON response contract.');
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(label + ' provider returned invalid JSON.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(label + ' provider returned an invalid response.');
  }
  return payload as Record<string, unknown>;
}

export class HttpJsonTTSProvider implements TTSProvider {
  constructor(
    private readonly config: TTSProviderConfig,
    private readonly timeoutMs: number,
    private readonly fetchJson = postJson
  ) {}

  async synthesize(input: {
    model: string;
    voiceId: string;
    locale: string;
    text: string;
    speakingRate: number;
  }): Promise<TTSResult> {
    const payload = await this.fetchJson(this.config.baseUrl, this.config.apiKey, this.timeoutMs, {
      model: input.model,
      voiceId: input.voiceId,
      locale: input.locale,
      text: input.text,
      speakingRate: input.speakingRate,
      outputFormat: 'mp3',
      includeWordAlignment: true
    }, 'TTS');
    const parsed = ttsResponseSchema.safeParse(payload);
    if (!parsed.success) throw new Error('TTS provider response did not match the required audio and alignment contract.');
    const audio = Buffer.from(parsed.data.audioBase64, 'base64');
    if (audio.length < 8 || audio.toString('base64').replace(/=+$/, '') !== parsed.data.audioBase64.replace(/=+$/, '')) {
      throw new Error('TTS provider returned invalid base64 audio.');
    }
    validateAlignment(parsed.data.alignment, parsed.data.durationMs);
    return {
      audio,
      contentType: parsed.data.contentType,
      durationMs: parsed.data.durationMs,
      alignment: parsed.data.alignment,
      requestId: parsed.data.requestId || null,
      actualCostUsd: parsed.data.actualCostUsd ?? null
    };
  }
}

export class HttpJsonAvatarProvider implements AvatarProvider {
  constructor(
    private readonly config: AvatarProviderConfig,
    private readonly timeoutMs: number,
    private readonly fetchJson = postJson
  ) {}

  async renderSpeechClip(input: {
    model: string;
    avatarId: string;
    locale: string;
    audio: Buffer;
    audioContentType: string;
    durationMs: number;
    aspectRatio: '16:9';
  }): Promise<AvatarResult> {
    const payload = await this.fetchJson(this.config.baseUrl, this.config.apiKey, this.timeoutMs, {
      model: input.model,
      avatarId: input.avatarId,
      locale: input.locale,
      audioBase64: input.audio.toString('base64'),
      audioContentType: input.audioContentType,
      audioDurationMs: input.durationMs,
      aspectRatio: input.aspectRatio,
      outputFormat: 'mp4',
      requireLipSync: true
    }, 'Avatar');
    const parsed = avatarResponseSchema.safeParse(payload);
    if (!parsed.success) throw new Error('Avatar provider response did not match the required MP4 and lip-sync contract.');
    const video = Buffer.from(parsed.data.videoBase64, 'base64');
    if (video.length < 16 || video.toString('base64').replace(/=+$/, '') !== parsed.data.videoBase64.replace(/=+$/, '')) {
      throw new Error('Avatar provider returned invalid base64 video.');
    }
    if (Math.abs(parsed.data.durationMs - input.durationMs) > 1500) {
      throw new Error('Avatar provider output duration does not match the source speech audio.');
    }
    return {
      video,
      contentType: parsed.data.contentType,
      durationMs: parsed.data.durationMs,
      lipSyncStatus: parsed.data.lipSyncStatus,
      requestId: parsed.data.requestId || null,
      actualCostUsd: parsed.data.actualCostUsd ?? null
    };
  }
}

export function validateWordAlignment(alignment: WordAlignment[], durationMs: number): void {
  validateAlignment(alignment, durationMs);
}
