import type { CameraMotion, ListenerReactionExpression, RendererScene, SceneTransition } from './types.js';

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const DEFAULT_TRANSITION_FRAMES = 12;

export type SceneTiming = {
  sceneId: string;
  fromFrame: number;
  durationInFrames: number;
  endFrame: number;
  transitionInFrames: number;
  transitionOutFrames: number;
  transitionIn: SceneTransition;
  transitionOut: SceneTransition;
};

function sceneFrames(scene: RendererScene): number {
  return Math.max(1, Math.ceil(scene.durationMs * FPS / 1000));
}

function transitionFrames(transition: string | undefined, durationInFrames: number): number {
  if (transition === 'cross-dissolve') return Math.min(DEFAULT_TRANSITION_FRAMES, Math.floor(durationInFrames / 3));
  if (transition === 'fade-black') return Math.min(6, Math.floor(durationInFrames / 4));
  return 0;
}

function normalizedTransition(value: string | undefined): SceneTransition {
  return value === 'cross-dissolve' || value === 'fade-black' ? value : 'cut';
}

export function buildSceneTimeline(scenes: RendererScene[]): SceneTiming[] {
  let previousEnd = 0;
  return scenes.map((scene, index) => {
    const durationInFrames = sceneFrames(scene);
    const transitionIn = index === 0 ? 'cut' : normalizedTransition(scene.transition);
    const transitionInFrames = index === 0 ? 0 : transitionFrames(transitionIn, durationInFrames);
    const gapFrames = transitionIn === 'fade-black' ? 12 : 0;
    const fromFrame = index === 0
      ? 0
      : transitionIn === 'cross-dissolve'
        ? Math.max(0, previousEnd - transitionInFrames)
        : previousEnd + gapFrames;
    const endFrame = fromFrame + durationInFrames;
    previousEnd = endFrame;
    return {
      sceneId: scene.sceneId,
      fromFrame,
      durationInFrames,
      endFrame,
      transitionInFrames,
      transitionOutFrames: 0,
      transitionIn,
      transitionOut: 'cut' as SceneTransition
    };
  }).map((timing, index, all) => {
    const next = all[index + 1];
    if (!next) return timing;
    return {
      ...timing,
      transitionOut: next.transitionIn,
      transitionOutFrames: next.transitionInFrames
    };
  });
}

export function compositionDuration(scenes: RendererScene[]): number {
  const timeline = buildSceneTimeline(scenes);
  return Math.max(1, timeline[timeline.length - 1]?.endFrame || 0);
}

const SHOT_IDS = new Set([
  'establishing-wide', 'team-a-medium', 'team-b-medium',
  'team-a-close', 'team-b-close', 'listener-reaction', 'two-shot',
  'argument-overlay', 'judge-reveal', 'round-transition',
  'final-verdict', 'closing-wide'
]);
const CAMERA_MOTIONS = new Set<CameraMotion>(['static', 'push-in', 'pull-out', 'pan-left', 'pan-right']);
const REACTIONS = new Set<ListenerReactionExpression>(['attentive', 'thinking', 'skeptical', 'confident']);
const FRAMINGS = new Set(['center', 'left', 'right', 'wide']);

export function normalizeScenes(
  scenes: RendererScene[],
  overrides: Record<string, Record<string, unknown>> = {},
  preview = false
): RendererScene[] {
  // Keep one listener beat in the preview so camera and reaction assets can be checked early.
  const selected = preview
    ? ['opening', 'speaker', 'listener', 'judge-reveal', 'verdict']
      .map((kind) => scenes.find((scene) => scene.kind === kind))
      .filter((scene): scene is RendererScene => Boolean(scene))
    : scenes;
  return selected.map((scene) => {
    const patch = overrides[scene.sceneId] || {};
    const duration = Number(patch.durationMs ?? scene.durationMs);
    const shotId = typeof patch.shotId === 'string' && SHOT_IDS.has(patch.shotId) ? patch.shotId : scene.shotId;
    const transitionValue = typeof patch.transition === 'string' ? patch.transition : scene.transition;
    const transition = normalizedTransition(transitionValue);
    const cameraMotionValue = typeof patch.cameraMotion === 'string' ? patch.cameraMotion : scene.cameraMotion;
    const framingValue = typeof patch.framing === 'string' ? patch.framing : scene.framing;
    const reactionValue = typeof patch.reaction === 'string' ? patch.reaction : scene.reaction;
    return {
      ...scene,
      shotId: SHOT_IDS.has(shotId) ? shotId : 'establishing-wide',
      durationMs: Number.isFinite(duration) ? Math.max(1000, Math.min(duration, 600000)) : scene.durationMs,
      transition,
      cameraMotion: CAMERA_MOTIONS.has(cameraMotionValue as CameraMotion) ? cameraMotionValue as CameraMotion : defaultCameraMotion(shotId),
      framing: FRAMINGS.has(framingValue || '') ? framingValue as RendererScene['framing'] : 'center',
      reaction: REACTIONS.has(reactionValue as ListenerReactionExpression) ? reactionValue as ListenerReactionExpression : 'attentive',
      overlayText: typeof patch.overlayText === 'string' ? patch.overlayText.slice(0, 180) : scene.overlayText
    };
  });
}

export function defaultCameraMotion(shotId: string): CameraMotion {
  if (shotId === 'team-a-close' || shotId === 'team-b-close' || shotId === 'argument-overlay') return 'push-in';
  if (shotId === 'listener-reaction') return 'static';
  if (shotId === 'establishing-wide' || shotId === 'closing-wide') return 'pull-out';
  return 'push-in';
}
