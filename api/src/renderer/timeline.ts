import type { RendererScene } from './types.js';

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;

export function compositionDuration(scenes: RendererScene[]): number {
  return Math.max(1, scenes.reduce((sum, scene) =>
    sum + Math.max(1, Math.ceil(scene.durationMs * FPS / 1000)), 0));
}

export function normalizeScenes(
  scenes: RendererScene[],
  overrides: Record<string, Record<string, unknown>> = {},
  preview = false
): RendererScene[] {
  // A useful preview must show the opening, one active speaker, and a judge reveal.
  // The raw first three scenes often include a listener placeholder instead of the judge card.
  const selected = preview
    ? ['opening', 'speaker', 'judge-reveal', 'verdict']
      .map((kind) => scenes.find((scene) => scene.kind === kind))
      .filter((scene): scene is RendererScene => Boolean(scene))
    : scenes;
  return selected.map((scene) => {
    const patch = overrides[scene.sceneId] || {};
    const duration = Number(patch.durationMs ?? scene.durationMs);
    return {
      ...scene,
      shotId: typeof patch.shotId === 'string' ? patch.shotId : scene.shotId,
      durationMs: Number.isFinite(duration) ? Math.max(1000, Math.min(duration, 600000)) : scene.durationMs,
      transition: typeof patch.transition === 'string' ? patch.transition : scene.transition
    };
  });
}
