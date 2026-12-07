export type MediaRole = 'A' | 'B' | 'moderator';

export type MediaVoiceProfile = {
  id: string;
  providerVoiceId: string;
  name: string;
  locale: string;
  language: string;
  style: string;
  roles: Array<'team' | 'moderator'>;
  commercialUseApproved: boolean;
  status: 'available' | 'preview-only';
  previewText: string;
  defaultSpeakingRate: number;
};

export type MediaAvatarProfile = {
  id: string;
  providerAvatarId: string;
  name: string;
  style: string;
  languages: string[];
  previewImageUrl?: string;
  supportedAspectRatios: string[];
  maxClipDurationSeconds: number;
  commercialUseApproved: boolean;
  status: 'available' | 'preview-only';
};

export type TTSProviderConfig = {
  provider: string;
  model: string;
  modelVersion: string;
  baseUrl: string;
  apiKey: string;
  costPer1000CharsUsd: number;
};

export type AvatarProviderConfig = {
  provider: string;
  model: string;
  modelVersion: string;
  baseUrl: string;
  apiKey: string;
  costPerMinuteUsd: number;
};

export type WordAlignment = {
  text: string;
  startMs: number;
  endMs: number;
};

export type TTSResult = {
  audio: Buffer;
  contentType: 'audio/mpeg' | 'audio/wav';
  durationMs: number;
  alignment: WordAlignment[];
  requestId: string | null;
  actualCostUsd: number | null;
};

export type AvatarResult = {
  video: Buffer;
  contentType: 'video/mp4';
  durationMs: number;
  lipSyncStatus: 'verified' | 'unverified';
  requestId: string | null;
  actualCostUsd: number | null;
};

export interface TTSProvider {
  synthesize(input: {
    model: string;
    voiceId: string;
    locale: string;
    text: string;
    speakingRate: number;
  }): Promise<TTSResult>;
}

export interface AvatarProvider {
  renderSpeechClip(input: {
    model: string;
    avatarId: string;
    locale: string;
    audio: Buffer;
    audioContentType: string;
    durationMs: number;
    aspectRatio: '16:9';
  }): Promise<AvatarResult>;
}

export type MediaGenerationRequest = {
  role: MediaRole;
  turnId?: string;
  moderatorScript?: 'opening' | 'transition' | 'closing';
  speakingRate?: number;
};

export type MediaGenerationJobPayload = {
  jobId: string;
  ownerId: string;
};
