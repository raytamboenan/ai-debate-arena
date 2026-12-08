import type { RendererScene } from './types.js';
import type { SceneTiming } from './timeline.js';
import { FPS } from './timeline.js';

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

export type VoiceActivityRange = {
  startFrame: number;
  endFrame: number;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

const msToFrames = (milliseconds: number) =>
  Math.max(0, Math.round(clamp(milliseconds, 0, 30000) * FPS / 1000));

export function resolveAudioMixSettings(
  settings?: Partial<AudioMixSettings>,
  legacyMusicLevel = 0
): AudioMixSettings {
  return {
    musicEnabled: settings?.musicEnabled !== false,
    musicLevel: clamp(settings?.musicLevel ?? legacyMusicLevel / 100, 0, 1),
    voiceLevel: clamp(settings?.voiceLevel ?? 1, 0, 1.5),
    duckingEnabled: settings?.duckingEnabled !== false,
    duckingDepth: clamp(settings?.duckingDepth ?? 0.75, 0, 0.95),
    attackMs: clamp(settings?.attackMs ?? 250, 0, 5000),
    releaseMs: clamp(settings?.releaseMs ?? 650, 0, 10000),
    fadeInMs: clamp(settings?.fadeInMs ?? 1200, 0, 10000),
    fadeOutMs: clamp(settings?.fadeOutMs ?? 1800, 0, 10000)
  };
}

export function buildVoiceActivityRanges(
  scenes: RendererScene[],
  timeline: SceneTiming[]
): VoiceActivityRange[] {
  const speechKinds = new Set(['speaker', 'opening', 'transition', 'closing']);
  return scenes.flatMap((scene, index) => {
    if (!speechKinds.has(scene.kind)) return [];
    const timing = timeline[index];
    if (!timing) return [];
    return [{ startFrame: timing.fromFrame, endFrame: timing.endFrame }];
  });
}

function duckingEnvelopeAtFrame(
  frame: number,
  ranges: VoiceActivityRange[],
  attackFrames: number,
  releaseFrames: number
): number {
  let envelope = 0;
  for (const range of ranges) {
    let value = 0;
    if (frame >= range.startFrame && frame < range.endFrame) {
      value = 1;
    } else if (attackFrames > 0 && frame >= range.startFrame - attackFrames && frame < range.startFrame) {
      value = (frame - (range.startFrame - attackFrames)) / attackFrames;
    } else if (releaseFrames > 0 && frame >= range.endFrame && frame < range.endFrame + releaseFrames) {
      value = 1 - (frame - range.endFrame) / releaseFrames;
    }
    envelope = Math.max(envelope, clamp(value, 0, 1));
  }
  return envelope;
}

export function musicVolumeAtFrame(
  frame: number,
  durationInFrames: number,
  settings: AudioMixSettings,
  voiceRanges: VoiceActivityRange[]
): number {
  if (!settings.musicEnabled || settings.musicLevel <= 0 || durationInFrames <= 0) return 0;
  const fadeInFrames = msToFrames(settings.fadeInMs);
  const fadeOutFrames = msToFrames(settings.fadeOutMs);
  const fadeIn = fadeInFrames > 0 ? clamp(frame / fadeInFrames, 0, 1) : 1;
  const fadeOut = fadeOutFrames > 0 ? clamp((durationInFrames - frame) / fadeOutFrames, 0, 1) : 1;
  const duckEnvelope = settings.duckingEnabled
    ? duckingEnvelopeAtFrame(frame, voiceRanges, msToFrames(settings.attackMs), msToFrames(settings.releaseMs))
    : 0;
  const duckGain = 1 - settings.duckingDepth * duckEnvelope;
  return clamp(settings.musicLevel * Math.min(fadeIn, fadeOut) * duckGain, 0, 1);
}

export function voiceVolumeAtFrame(
  frame: number,
  durationInFrames: number,
  transitionInFrames: number,
  transitionOutFrames: number,
  voiceLevel: number
): number {
  const incoming = transitionInFrames > 0 ? clamp(frame / transitionInFrames, 0, 1) : 1;
  const outgoing = transitionOutFrames > 0
    ? clamp((durationInFrames - frame) / transitionOutFrames, 0, 1)
    : 1;
  return clamp(voiceLevel, 0, 1.5) * Math.min(incoming, outgoing);
}
