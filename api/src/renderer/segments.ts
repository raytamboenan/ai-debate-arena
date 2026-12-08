export type RenderSegment = {
  index: number;
  startFrame: number;
  endFrame: number;
  frameCount: number;
};

export type RenderSegmentPlan = {
  framesPerChunk: number;
  totalFrames: number;
  segments: RenderSegment[];
};

export type RenderSegmentHooks<T> = {
  onStarted?: (segment: RenderSegment) => Promise<void> | void;
  onCompleted?: (segment: RenderSegment, output: T) => Promise<void> | void;
  onReused?: (segment: RenderSegment, output: T) => Promise<void> | void;
  onFailed?: (segment: RenderSegment, error: Error) => Promise<void> | void;
};

export function buildRenderSegments(
  durationInFrames: number,
  targetFramesPerChunk = 900
): RenderSegmentPlan {
  if (!Number.isSafeInteger(durationInFrames) || durationInFrames < 1) {
    throw new Error('Render duration must be a positive integer number of frames.');
  }
  if (!Number.isSafeInteger(targetFramesPerChunk) || targetFramesPerChunk < 5) {
    throw new Error('Render segment size must be an integer of at least five frames.');
  }

  const chunkCount = Math.ceil(durationInFrames / targetFramesPerChunk);
  const framesPerChunk = Math.ceil(durationInFrames / chunkCount);
  const segments: RenderSegment[] = [];

  for (let index = 0; index < chunkCount; index += 1) {
    const startFrame = index * framesPerChunk;
    const endFrame = Math.min(durationInFrames - 1, startFrame + framesPerChunk - 1);
    if (startFrame > endFrame) break;
    segments.push({
      index,
      startFrame,
      endFrame,
      frameCount: endFrame - startFrame + 1
    });
  }

  const totalFrames = segments.reduce((sum, segment) => sum + segment.frameCount, 0);
  if (totalFrames !== durationInFrames || segments.some((segment, index) =>
    index > 0 && segment.startFrame !== segments[index - 1]!.endFrame + 1
  )) {
    throw new Error('Render segment plan is not contiguous or does not cover the full timeline.');
  }

  return { framesPerChunk, totalFrames, segments };
}

export async function renderPendingSegments<T>(
  segments: RenderSegment[],
  completedSegments: Map<number, T>,
  render: (segment: RenderSegment) => Promise<T>,
  hooks: RenderSegmentHooks<T> = {}
): Promise<Map<number, T>> {
  const results = new Map(completedSegments);

  for (const segment of segments) {
    if (results.has(segment.index)) {
      await hooks.onReused?.(segment, results.get(segment.index)!);
      continue;
    }

    try {
      await hooks.onStarted?.(segment);
      const output = await render(segment);
      await hooks.onCompleted?.(segment, output);
      results.set(segment.index, output);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      await hooks.onFailed?.(segment, failure);
      throw failure;
    }
  }

  if (results.size !== segments.length) {
    throw new Error('Not all render segments have a completed checkpoint.');
  }
  return results;
}

export function assertRenderDurationWithinLimit(
  durationInFrames: number,
  maxDurationSeconds: number,
  fps = 30
): void {
  if (!Number.isSafeInteger(durationInFrames) || durationInFrames < 1 ||
      !Number.isFinite(maxDurationSeconds) || maxDurationSeconds < 1 ||
      !Number.isFinite(fps) || fps < 1) {
    throw new Error('Render duration limit inputs are invalid.');
  }
  if (durationInFrames > maxDurationSeconds * fps) {
    throw Object.assign(
      new Error('This debate exceeds the configured maximum render duration of ' + maxDurationSeconds + ' seconds.'),
      { statusCode: 413, code: 'RENDER_DURATION_LIMIT' }
    );
  }
}
