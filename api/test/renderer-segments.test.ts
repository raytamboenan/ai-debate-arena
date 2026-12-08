import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRenderSegments, renderPendingSegments } from '../src/renderer/segments.js';

test('render segment plan covers the timeline with contiguous inclusive frame ranges', () => {
  for (const duration of [1, 4, 5, 899, 900, 901, 904, 1801, 54000]) {
    const plan = buildRenderSegments(duration, 900);
    assert.equal(plan.totalFrames, duration);
    assert.equal(plan.segments[0]?.startFrame, 0);
    assert.equal(plan.segments.at(-1)?.endFrame, duration - 1);
    assert.equal(plan.segments.reduce((sum, segment) => sum + segment.frameCount, 0), duration);
    for (let index = 0; index < plan.segments.length; index += 1) {
      const segment = plan.segments[index]!;
      assert.equal(segment.frameCount, segment.endFrame - segment.startFrame + 1);
      if (index > 0) assert.equal(segment.startFrame, plan.segments[index - 1]!.endFrame + 1);
      if (index < plan.segments.length - 1) assert.equal(segment.frameCount, plan.framesPerChunk);
    }
  }
});

test('render segment planner rejects invalid frame counts and unsafe chunk sizes', () => {
  assert.throws(() => buildRenderSegments(0), /positive integer/);
  assert.throws(() => buildRenderSegments(10, 4), /at least five frames/);
  assert.throws(() => buildRenderSegments(1.5), /positive integer/);
});

test('resume skips completed segments and renders only missing checkpoints in order', async () => {
  const plan = buildRenderSegments(2500, 900);
  const completed = new Map<number, string>([[0, 'cached-0'], [2, 'cached-2']]);
  const rendered: number[] = [];
  const reused: number[] = [];
  const completedHooks: number[] = [];
  const result = await renderPendingSegments(
    plan.segments,
    completed,
    async (segment) => {
      rendered.push(segment.index);
      return 'new-' + segment.index;
    },
    {
      onReused: (segment) => { reused.push(segment.index); },
      onCompleted: (segment) => { completedHooks.push(segment.index); }
    }
  );
  assert.deepEqual(rendered, [1]);
  assert.deepEqual(reused, [0, 2]);
  assert.deepEqual(completedHooks, [1]);
  assert.deepEqual([...result.entries()], [[0, 'cached-0'], [2, 'cached-2'], [1, 'new-1']]);
});

test('failed segment is reported and later segments are not rendered', async () => {
  const plan = buildRenderSegments(1800, 900);
  const started: number[] = [];
  const failed: number[] = [];
  const rendered: number[] = [];
  await assert.rejects(
    renderPendingSegments(
      plan.segments,
      new Map(),
      async (segment) => {
        rendered.push(segment.index);
        if (segment.index === 1) throw new Error('synthetic segment failure');
        return segment.index;
      },
      {
        onStarted: (segment) => { started.push(segment.index); },
        onFailed: (segment) => { failed.push(segment.index); }
      }
    ),
    /synthetic segment failure/
  );
  assert.deepEqual(started, [0, 1]);
  assert.deepEqual(rendered, [0, 1]);
  assert.deepEqual(failed, [1]);
});

test('render duration guardrail rejects debates beyond the configured production limit', async () => {
  const { assertRenderDurationWithinLimit } = await import('../src/renderer/segments.js');
  assert.doesNotThrow(() => assertRenderDurationWithinLimit(108000, 3600, 30));
  assert.throws(
    () => assertRenderDurationWithinLimit(108001, 3600, 30),
    (error: unknown) => Boolean(error && typeof error === 'object' &&
      'code' in error && error.code === 'RENDER_DURATION_LIMIT')
  );
});

test('durable completion callback preserves checkpoints across a worker restart', async () => {
  const plan = buildRenderSegments(1800, 900);
  const checkpoints = new Map<number, string>();
  await assert.rejects(
    renderPendingSegments(
      plan.segments,
      new Map(),
      async (segment) => {
        if (segment.index === 1) throw new Error('worker stopped');
        return 'segment-' + segment.index;
      },
      { onCompleted: (segment, output) => { checkpoints.set(segment.index, output); } }
    ),
    /worker stopped/
  );
  const renderedAfterRestart: number[] = [];
  const resumed = await renderPendingSegments(
    plan.segments,
    checkpoints,
    async (segment) => {
      renderedAfterRestart.push(segment.index);
      return 'segment-' + segment.index;
    }
  );
  assert.deepEqual(renderedAfterRestart, [1]);
  assert.equal(resumed.size, 2);
});

