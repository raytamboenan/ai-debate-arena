import type { FinalVerdict, ResponseJudgeCard } from './judging.js';

export type ListenerReactionExpression = 'attentive' | 'thinking' | 'skeptical' | 'confident';
export type CameraMotion = 'static' | 'push-in' | 'pull-out' | 'pan-left' | 'pan-right';
export type SceneTransition = 'cut' | 'cross-dissolve' | 'fade-black';

export type RendererAsset = {
  turnId: string | null;
  role: 'A' | 'B' | 'moderator';
  moderatorScript?: 'opening' | 'transition' | 'closing' | null;
  audioPath: string;
  videoPath?: string;
  durationMs: number;
  alignment: Array<{ text: string; startMs: number; endMs: number }>;
  lipSyncStatus?: 'verified' | 'unverified' | null;
};

export type ListenerReactionAsset = {
  team: 'A' | 'B';
  avatarId: string;
  expression: ListenerReactionExpression;
  videoPath: string;
  durationMs: number;
};

export type MusicBedAsset = {
  audioPath: string;
  durationMs: number;
};

export type AudioMixSettings = {
  musicEnabled: boolean;
  musicLevel: number;
  voiceLevel: number;
  duckingEnabled: boolean;
  duckingDepth: number;
  attackMs: number;
  releaseMs: number;
  fadeInMs: number;
  fadeOutMs: number;
};

export type RendererScene = {
  sceneId: string;
  kind: string;
  title: string;
  shotId: string;
  speakerTeam?: 'A' | 'B' | null;
  sourceTurnId?: string | null;
  moderatorScript?: 'opening' | 'transition' | 'closing' | null;
  durationMs: number;
  transition?: SceneTransition | string;
  reaction?: ListenerReactionExpression;
  framing?: 'center' | 'left' | 'right' | 'wide';
  cameraMotion?: CameraMotion;
  overlayText?: string;
  note?: string;
};

export type RendererInput = {
  title: string;
  teamA: string;
  teamB: string;
  avatarAssignments: { A: string; B: string };
  scenes: RendererScene[];
  assets: RendererAsset[];
  listenerReactions: ListenerReactionAsset[];
  musicBed?: MusicBedAsset | null;
  audioMix?: AudioMixSettings;
  captionsEnabled: boolean;
  musicLevel: number;
  preview: boolean;
  responseJudgeCards: ResponseJudgeCard[];
  finalVerdict: FinalVerdict;
};
