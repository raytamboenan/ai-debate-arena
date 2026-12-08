import type { CameraMotion, RendererScene } from './types.js';

export type CameraPresentation = {
  objectPosition: string;
  baseScale: number;
  lowerThird: boolean;
  layout: 'full' | 'split' | 'graphic';
};

export function cameraPresentation(scene: RendererScene): CameraPresentation {
  const framing = scene.framing || 'center';
  const objectPosition = framing === 'left' ? '35% 42%'
    : framing === 'right' ? '65% 42%'
      : framing === 'wide' ? '50% 50%' : '50% 40%';
  if (scene.shotId === 'two-shot') {
    return { objectPosition: '50% 40%', baseScale: 1, lowerThird: true, layout: 'split' };
  }
  if (scene.shotId === 'establishing-wide' || scene.shotId === 'round-transition' ||
      scene.shotId === 'judge-reveal' || scene.shotId === 'final-verdict' || scene.shotId === 'closing-wide') {
    return { objectPosition, baseScale: 1, lowerThird: false, layout: 'graphic' };
  }
  return {
    objectPosition: scene.shotId === 'team-a-close' || scene.shotId === 'team-b-close' ? '50% 32%' : objectPosition,
    baseScale: scene.shotId === 'team-a-close' || scene.shotId === 'team-b-close' ? 1.14 : 1.04,
    lowerThird: true,
    layout: 'full'
  };
}

export function cameraTransform(
  frame: number,
  durationInFrames: number,
  motion: CameraMotion = 'static',
  baseScale = 1
): string {
  const denominator = Math.max(1, durationInFrames - 1);
  const progress = Math.max(0, Math.min(1, frame / denominator));
  const scale = motion === 'push-in'
    ? baseScale + 0.055 * progress
    : motion === 'pull-out'
      ? baseScale + 0.055 * (1 - progress)
      : baseScale;
  const pan = motion === 'pan-left'
    ? 24 - 48 * progress
    : motion === 'pan-right'
      ? -24 + 48 * progress
      : 0;
  return 'translate3d(' + pan.toFixed(2) + 'px,0,0) scale(' + scale.toFixed(4) + ')';
}
