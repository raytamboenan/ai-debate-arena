import type { RendererAsset } from './types.js';
export type CaptionCue = { startFrame: number; durationInFrames: number; text: string };
export function buildCaptionCues(alignment: RendererAsset['alignment'], fps = 30, maxWords = 8): CaptionCue[] {
  if (!Array.isArray(alignment) || !Number.isInteger(fps) || fps < 1) return [];
  const words = alignment.filter((item) => typeof item.text === 'string' && item.text.trim() && Number.isFinite(item.startMs) && Number.isFinite(item.endMs) && item.startMs >= 0 && item.endMs > item.startMs).slice().sort((a, b) => a.startMs - b.startMs);
  const cues: CaptionCue[] = [];
  for (let index = 0; index < words.length;) {
    const group = words.slice(index, index + maxWords);
    const startMs = group[0]?.startMs ?? 0;
    const endMs = group[group.length - 1]?.endMs ?? startMs;
    if (endMs > startMs) cues.push({ startFrame: Math.floor(startMs * fps / 1000), durationInFrames: Math.max(1, Math.ceil((endMs - startMs) * fps / 1000)), text: group.map((word) => word.text.trim()).join(' ') });
    index += maxWords;
  }
  return cues;
}
export function toSrt(cues: CaptionCue[], fps = 30): string {
  const time = (frame: number) => { const ms = Math.round(frame * 1000 / fps); const h = Math.floor(ms / 3600000); const m = Math.floor((ms % 3600000) / 60000); const s = Math.floor((ms % 60000) / 1000); return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0'); };
  return cues.map((cue, index) => (index + 1) + '\\n' + time(cue.startFrame) + ' --> ' + time(cue.startFrame + cue.durationInFrames) + '\\n' + cue.text).join('\\n\\n') + (cues.length ? '\\n' : '');
}
