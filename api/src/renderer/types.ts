import type { FinalVerdict, ResponseJudgeCard } from './judging.js';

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

export type RendererScene = {
  sceneId: string;
  kind: string;
  title: string;
  shotId: string;
  speakerTeam?: 'A' | 'B' | null;
  sourceTurnId?: string | null;
  moderatorScript?: 'opening' | 'transition' | 'closing' | null;
  durationMs: number;
  transition?: string;
  note?: string;
};

export type RendererInput = {
  title: string;
  teamA: string;
  teamB: string;
  scenes: RendererScene[];
  assets: RendererAsset[];
  captionsEnabled: boolean;
  musicLevel: number;
  preview: boolean;
  responseJudgeCards: ResponseJudgeCard[];
  finalVerdict: FinalVerdict;
};
