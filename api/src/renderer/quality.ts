import { stat } from 'node:fs/promises';
import type { ListenerReactionAsset, ListenerReactionExpression } from './types.js';

export async function validateRenderedFile(path: string): Promise<{ sizeBytes: number }> {
  const info = await stat(path);
  if (!info.isFile() || info.size < 1024) throw new Error('Rendered MP4 is empty or too small to be valid.');
  return { sizeBytes: info.size };
}

export function validateRenderInput(input: {
  scenes: Array<{
    sceneId: string;
    durationMs: number;
    kind: string;
    sourceTurnId?: string | null;
    speakerTeam?: 'A' | 'B' | null;
    moderatorScript?: 'opening' | 'transition' | 'closing' | null;
    reaction?: ListenerReactionExpression;
  }>;
  assets: Array<{
    role: 'A' | 'B' | 'moderator';
    turnId: string | null;
    moderatorScript?: 'opening' | 'transition' | 'closing' | null;
    audioPath: string;
    videoPath?: string;
    lipSyncStatus?: 'verified' | 'unverified' | null;
  }>;
  listenerReactions?: ListenerReactionAsset[];
  avatarAssignments?: { A: string; B: string };
  preview: boolean;
}): void {
  if (!input.scenes.length) throw new Error('The render timeline has no scenes.');
  if (input.scenes.length > (input.preview ? 8 : 1000)) throw new Error('The render timeline exceeds the allowed scene count.');
  if (input.scenes.some((scene) => !scene.sceneId || !Number.isFinite(scene.durationMs) || scene.durationMs <= 0)) throw new Error('The render timeline contains invalid scene timing.');
  for (const scene of input.scenes) {
    if (scene.kind === 'speaker') {
      const asset = input.assets.find((item) => item.role === scene.speakerTeam && item.turnId === scene.sourceTurnId);
      if (!asset || !asset.audioPath || !asset.videoPath) throw new Error('A speaker scene is missing its matching audio or avatar asset.');
      if (!input.preview && asset.lipSyncStatus !== 'verified') {
        throw new Error('A final render requires verified lip-sync for every speaker avatar asset.');
      }
    }
    if (scene.kind === 'listener' && !input.preview) {
      const team = scene.speakerTeam;
      const avatarId = team ? input.avatarAssignments?.[team] : '';
      const expression = scene.reaction || 'attentive';
      const asset = input.listenerReactions?.find((item) =>
        item.team === team && item.avatarId === avatarId && item.expression === expression && Boolean(item.videoPath)
      );
      if (!asset) throw new Error('A final render requires a matching uploaded listener reaction clip for the assigned avatar and expression.');
    }
    if (scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') {
      const script = scene.moderatorScript || scene.kind;
      const asset = input.assets.find((item) => item.role === 'moderator' && item.turnId === null && item.moderatorScript === script);
      if (!asset) throw new Error('A moderator narration scene is missing its voice-only audio asset.');
    }
  }
}
