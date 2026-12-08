import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { combineChunks, renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { buildCaptionCues, toSrt } from './captions.js';
import { validateRenderInput, validateRenderOutputs } from './quality.js';
import { compositionDuration } from './timeline.js';
import type { ListenerReactionAsset, MusicBedAsset, RendererAsset, RendererInput } from './types.js';
import { buildSceneTimeline } from './timeline.js';
import { buildRenderSegments, renderPendingSegments, type RenderSegment } from './segments.js';

export type RenderSegmentCheckpoint = RenderSegment & {
  videoSourcePath: string;
  audioSourcePath: string;
};

export type RenderSegmentOutput = {
  videoPath: string;
  audioPath: string;
};

export type RenderSegmentOptions = {
  framesPerSegment?: number;
  concurrency?: number;
  offthreadVideoThreads?: number;
  offthreadVideoCacheSizeInBytes?: number;
  timeoutInMilliseconds?: number;
  resumeSegments?: RenderSegmentCheckpoint[];
  onSegmentStarted?: (segment: RenderSegment) => Promise<void>;
  onSegmentCompleted?: (segment: RenderSegment, output: RenderSegmentOutput) => Promise<void>;
  onSegmentReused?: (segment: RenderSegment) => Promise<void>;
  onSegmentFailed?: (segment: RenderSegment, error: Error) => Promise<void>;
};

export type RenderRequest = Omit<RendererInput, 'assets' | 'listenerReactions' | 'musicBed'> & {
  assets: Array<RendererAsset & { audioSourcePath: string; videoSourcePath?: string }>;
  listenerReactions: Array<Omit<ListenerReactionAsset, 'videoPath'> & { videoSourcePath: string }>;
  musicBed?: Omit<MusicBedAsset, 'audioPath'> & { audioSourcePath: string } | null;
  outputDirectory: string;
  segmentOptions?: RenderSegmentOptions;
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
    const mp4Path = path.join(request.outputDirectory, request.preview ? 'preview.mp4' : 'final.mp4');
    const segmentDirectory = path.join(temporary, 'segments');
    await mkdir(segmentDirectory, { recursive: true });
    const segmentPlan = buildRenderSegments(
      durationInFrames,
      request.segmentOptions?.framesPerSegment || 900
    );
    const segmentOutputs = new Map<number, RenderSegmentOutput>();
    for (const checkpoint of request.segmentOptions?.resumeSegments || []) {
      const segment = segmentPlan.segments.find((item) =>
        item.index === checkpoint.index &&
        item.startFrame === checkpoint.startFrame &&
        item.endFrame === checkpoint.endFrame
      );
      if (!segment) continue;
      const videoPath = path.join(segmentDirectory, 'segment-' + String(segment.index).padStart(4, '0') + '.ts');
      const audioPath = path.join(segmentDirectory, 'segment-' + String(segment.index).padStart(4, '0') + '.aac');
      await cp(checkpoint.videoSourcePath, videoPath);
      await cp(checkpoint.audioSourcePath, audioPath);
      segmentOutputs.set(segment.index, { videoPath, audioPath });
    }

    let completedFrames = 0;
    const renderConcurrency = request.segmentOptions?.concurrency || 2;
    const segmentResults = await renderPendingSegments(
      segmentPlan.segments,
      segmentOutputs,
      async (segment) => {
        const suffix = String(segment.index).padStart(4, '0');
        const videoPath = path.join(segmentDirectory, 'segment-' + suffix + '.ts');
        const audioPath = path.join(segmentDirectory, 'segment-' + suffix + '.aac');
        await renderMedia({
          composition: { ...composition, durationInFrames },
          serveUrl,
          codec: 'h264-ts',
          audioCodec: 'aac',
          pixelFormat: 'yuv420p',
          outputLocation: videoPath,
          separateAudioTo: audioPath,
          inputProps,
          frameRange: [segment.startFrame, segment.endFrame],
          compositionStart: 0,
          enforceAudioTrack: true,
          numberOfGifLoops: null,
          forSeamlessAacConcatenation: true,
          concurrency: renderConcurrency,
          offthreadVideoThreads: request.segmentOptions?.offthreadVideoThreads || 2,
          offthreadVideoCacheSizeInBytes: request.segmentOptions?.offthreadVideoCacheSizeInBytes || 268435456,
          timeoutInMilliseconds: request.segmentOptions?.timeoutInMilliseconds || 30000,
          onProgress: async ({ progress }) => {
            const renderedFrames = completedFrames + segment.frameCount * progress;
            await onProgress(Math.max(5, Math.min(82, Math.round(5 + (renderedFrames / durationInFrames) * 77))));
          }
        });
        return { videoPath, audioPath };
      },
      {
        onSegmentStarted: request.segmentOptions?.onSegmentStarted,
        onSegmentCompleted: request.segmentOptions?.onSegmentCompleted,
        onSegmentFailed: request.segmentOptions?.onSegmentFailed,
        onSegmentReused: async (segment) => {
          completedFrames += segment.frameCount;
          await request.segmentOptions?.onSegmentReused?.(segment);
          await onProgress(Math.max(5, Math.min(82, Math.round(5 + (completedFrames / durationInFrames) * 77))));
        },
        onCompleted: async (segment, output) => {
          completedFrames += segment.frameCount;
          await request.segmentOptions?.onSegmentCompleted?.(segment, output);
          await onProgress(Math.max(5, Math.min(82, Math.round(5 + (completedFrames / durationInFrames) * 77))));
        }
      }
    );

    const orderedSegments = segmentPlan.segments.map((segment) => {
      const output = segmentResults.get(segment.index);
      if (!output) throw new Error('A render segment is missing its completed checkpoint.');
      return output;
    });
    await onProgress(84);
    await combineChunks({
      outputLocation: mp4Path,
      videoFiles: orderedSegments.map((segment) => segment.videoPath),
      audioFiles: orderedSegments.map((segment) => segment.audioPath),
      codec: 'h264',
      fps: composition.fps,
      framesPerChunk: segmentPlan.framesPerChunk,
      audioCodec: 'aac',
      preferLossless: false,
      compositionDurationInFrames: durationInFrames,
      onProgress: async ({ totalProgress }) => onProgress(Math.max(84, Math.min(90, Math.round(84 + totalProgress * 6))))
    });
    await onProgress(91);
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
