import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { buildCaptionCues, toSrt } from './captions.js';
import { validateRenderInput, validateRenderOutputs } from './quality.js';
import { compositionDuration } from './timeline.js';
import type { ListenerReactionAsset, MusicBedAsset, RendererAsset, RendererInput } from './types.js';
import { buildSceneTimeline } from './timeline.js';

export type RenderRequest = Omit<RendererInput, 'assets' | 'listenerReactions' | 'musicBed'> & {
  assets: Array<RendererAsset & { audioSourcePath: string; videoSourcePath?: string }>;
  listenerReactions: Array<Omit<ListenerReactionAsset, 'videoPath'> & { videoSourcePath: string }>;
  musicBed?: Omit<MusicBedAsset, 'audioPath'> & { audioSourcePath: string } | null;
  outputDirectory: string;
};

export async function renderToMp4(
  request: RenderRequest,
  onProgress: (progress: number) => Promise<void> = async () => undefined
): Promise<{ mp4Path: string; srtPath: string; thumbnailPath: string; durationInFrames: number; sizeBytes: number; qualityReport: Awaited<ReturnType<typeof validateRenderOutputs>> }> {
  const temporary = await import('node:fs/promises').then((fs) => fs.mkdtemp(path.join(os.tmpdir(), 'ada-remotion-')));
  const publicDir = path.join(temporary, 'public');
  await mkdir(publicDir, { recursive: true });
  await mkdir(request.outputDirectory, { recursive: true });
  try {
    const assets: RendererAsset[] = [];
    for (let index = 0; index < request.assets.length; index += 1) {
      const asset = request.assets[index]!;
      const audioName = 'audio-' + index + path.extname(asset.audioSourcePath || '.mp3');
      await cp(asset.audioSourcePath, path.join(publicDir, audioName));
      let videoName: string | undefined;
      if (asset.videoSourcePath) {
        videoName = 'avatar-' + index + '.mp4';
        await cp(asset.videoSourcePath, path.join(publicDir, videoName));
      }
      assets.push({
        role: asset.role, turnId: asset.turnId,
        audioPath: audioName, videoPath: videoName,
        durationMs: asset.durationMs, alignment: asset.alignment,
        lipSyncStatus: asset.lipSyncStatus
      });
    }

    const listenerReactions: ListenerReactionAsset[] = [];
    for (let index = 0; index < request.listenerReactions.length; index += 1) {
      const reaction = request.listenerReactions[index]!;
      const videoName = 'listener-' + index + '.mp4';
      await cp(reaction.videoSourcePath, path.join(publicDir, videoName));
      listenerReactions.push({
        team: reaction.team, avatarId: reaction.avatarId, expression: reaction.expression,
        videoPath: videoName, durationMs: reaction.durationMs
      });
    }

    let musicBed: MusicBedAsset | null = null;
    if (request.musicBed) {
      const musicName = 'music-bed' + path.extname(request.musicBed.audioSourcePath || '.mp3');
      await cp(request.musicBed.audioSourcePath, path.join(publicDir, musicName));
      musicBed = { audioPath: musicName, durationMs: request.musicBed.durationMs };
    }

    const scenes = request.scenes;
    const inputProps: RendererInput = {
      title: request.title, teamA: request.teamA, teamB: request.teamB,
      avatarAssignments: request.avatarAssignments,
      scenes, assets, listenerReactions, musicBed, audioMix: request.audioMix,
      captionsEnabled: request.captionsEnabled,
      musicLevel: request.musicLevel, preview: request.preview,
      responseJudgeCards: request.responseJudgeCards,
      finalVerdict: request.finalVerdict
    };
    validateRenderInput({
      scenes, assets, listenerReactions, avatarAssignments: request.avatarAssignments, preview: request.preview
    });
    const entryPoint = path.resolve(process.cwd(), 'src/renderer/index.tsx');
    const serveUrl = await bundle({ entryPoint, publicDir, webpackOverride: (config) => config });
    const composition = await selectComposition({
      serveUrl, id: 'AdaDebateMaster', inputProps
    });
    const durationInFrames = compositionDuration(scenes);
    const mp4Path = path.join(request.outputDirectory, 'preview.mp4'.replace('preview', request.preview ? 'preview' : 'final'));
    await renderMedia({
      composition: { ...composition, durationInFrames },
      serveUrl,
      codec: 'h264',
      audioCodec: 'aac',
      pixelFormat: 'yuv420p',
      outputLocation: mp4Path,
      inputProps,
      concurrency: 2,
      onProgress: async ({ progress }) => onProgress(Math.max(0, Math.min(95, Math.round(progress * 95))))
    });
    const srtPath = path.join(request.outputDirectory, 'captions.srt');
    const sceneTimings = buildSceneTimeline(request.scenes);
    const cues = request.scenes.flatMap((scene, index) => {
      const asset = assets.find((item) => scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing'
        ? item.role === 'moderator' && item.moderatorScript === (scene.moderatorScript || scene.kind)
        : scene.kind === 'speaker' && item.role === scene.speakerTeam && item.turnId === scene.sourceTurnId);
      const offset = sceneTimings[index]?.fromFrame || 0;
      return asset ? buildCaptionCues(asset.alignment).map((cue) => ({ ...cue, startFrame: cue.startFrame + offset })) : [];
    });
    await writeFile(srtPath, toSrt(cues), 'utf8');
    const thumbnailPath = path.join(request.outputDirectory, 'thumbnail.png');
    await renderStill({
      composition: { ...composition, durationInFrames },
      serveUrl,
      output: thumbnailPath,
      frame: Math.min(90, durationInFrames - 1),
      inputProps
    });
    await onProgress(96);
    const qualityReport = await validateRenderOutputs({
      mp4Path,
      thumbnailPath,
      srtPath,
      expectedDurationInFrames: durationInFrames,
      captionsRequired: request.captionsEnabled
    });
    await onProgress(100);
    return { mp4Path, srtPath, thumbnailPath, durationInFrames, sizeBytes: qualityReport.video.sizeBytes, qualityReport };
  } finally {
    const entries = await readdir(temporary).catch(() => []);
    if (entries.length) await rm(temporary, { recursive: true, force: true });
  }
}
