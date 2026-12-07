import React from 'react';
import { Audio, Composition, OffthreadVideo, Sequence, AbsoluteFill, interpolate, staticFile, useCurrentFrame } from 'remotion';
import type { RendererAsset, RendererInput, RendererScene } from './types.js';
import { buildCaptionCues } from './captions.js';
import { FPS, WIDTH, HEIGHT, compositionDuration } from './timeline.js';

const SceneFrame: React.FC<{ input: RendererInput; scene: RendererScene; asset?: RendererAsset }> = ({ input, scene, asset }) => {
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [0, 12], [0, 1], { extrapolateRight: 'clamp' });
  const activeTeam = scene.speakerTeam === 'A' ? input.teamA : scene.speakerTeam === 'B' ? input.teamB : 'AI DEBATE ARENA';
  const isSpeaker = scene.kind === 'speaker' || scene.kind === 'listener';
  const cues = asset && input.captionsEnabled && (scene.kind === 'speaker' || scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') ? buildCaptionCues(asset.alignment) : [];
  return <AbsoluteFill style={{ background: 'linear-gradient(140deg,#080e1d 0%,#101d36 55%,#17243a 100%)', color: '#fff', fontFamily: 'Arial, sans-serif', opacity: fade }}>
    {asset?.videoPath && isSpeaker
      ? <OffthreadVideo src={staticFile(asset.videoPath)} muted style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', opacity: 0.88 }} />
      : null}
    <AbsoluteFill style={{ background: 'linear-gradient(90deg,rgba(4,8,18,.82),rgba(4,8,18,.18))' }} />
    {input.preview && scene.kind === 'speaker' && asset?.lipSyncStatus !== 'verified'
      ? <div style={{ position: 'absolute', top: 82, right: 112, zIndex: 10, padding: '12px 18px', borderRadius: 8, background: 'rgba(126, 77, 24, .92)', color: '#fff', fontSize: 20, letterSpacing: 2 }}>LIP-SYNC NOT VERIFIED · PREVIEW</div>
      : null}
    <div style={{ position: 'absolute', left: 112, top: 82, fontSize: 26, letterSpacing: 8, color: '#9db8e8' }}>AI DEBATE ARENA</div>
    <div style={{ position: 'absolute', left: 112, top: 270, maxWidth: 1500 }}>
      <div style={{ fontSize: 30, color: '#83a8e8', letterSpacing: 4, marginBottom: 26 }}>{scene.kind.toUpperCase().replaceAll('-', ' ')}</div>
      <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.08 }}>{scene.kind === 'verdict' ? 'THE FINAL VERDICT' : activeTeam}</div>
      <div style={{ fontSize: 38, color: '#c5d1e4', marginTop: 24 }}>{input.title}</div>
      {scene.kind === 'judge-reveal' ? <div style={{ fontSize: 30, marginTop: 48, color: '#dce6f5' }}>Judge evaluation · {scene.note || 'Scores unavailable'}</div> : null}
      {scene.kind === 'verdict' ? <div style={{ fontSize: 32, marginTop: 48, color: '#dce6f5' }}>{input.finalWinner || 'Final jury result unavailable'}</div> : null}
    </div>
    {asset?.audioPath && (scene.kind === 'speaker' || scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') ? <Audio src={staticFile(asset.audioPath)} /> : null}
    {cues.map((cue, index) => <Sequence key={index} from={cue.startFrame} durationInFrames={cue.durationInFrames}>
      <div style={{ position: 'absolute', bottom: 86, left: 180, right: 180, textAlign: 'center', fontSize: 42, lineHeight: 1.2, fontWeight: 700, textShadow: '0 3px 12px #000', background: 'rgba(0,0,0,.62)', padding: '18px 28px', borderRadius: 14 }}>{cue.text}</div>
    </Sequence>)}
    <div style={{ position: 'absolute', bottom: 46, right: 76, fontSize: 22, color: '#9db8e8' }}>{input.teamA} VS {input.teamB}</div>
  </AbsoluteFill>;
};

const DebateComposition: React.FC<RendererInput> = (input) => {
  let cursor = 0;
  return <AbsoluteFill style={{ backgroundColor: '#080e1d' }}>
    {input.scenes.map((scene) => {
      const duration = Math.max(1, Math.ceil(scene.durationMs * FPS / 1000));
      const from = cursor;
      cursor += duration;
      const asset = input.assets.find((item) => scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing'
        ? item.role === 'moderator' && item.moderatorScript === (scene.moderatorScript || scene.kind)
        : item.turnId === (scene.sourceTurnId || null) && item.role === scene.speakerTeam);
      return <Sequence key={scene.sceneId} from={from} durationInFrames={duration}>
        <SceneFrame input={input} scene={scene} asset={asset} />
      </Sequence>;
    })}
  </AbsoluteFill>;
};

export const RemotionRoot: React.FC = () => <Composition
  id="AdaDebateMaster"
  component={DebateComposition}
  durationInFrames={300}
  fps={FPS}
  width={WIDTH}
  height={HEIGHT}
  defaultProps={{
    title: 'AI Debate Arena', teamA: 'Team A', teamB: 'Team B',
    scenes: [{ sceneId: 'opening', kind: 'opening', title: 'Arena opening', shotId: 'establishing-wide', durationMs: 10000 }],
    assets: [], captionsEnabled: true, musicLevel: 0, preview: true
  } as RendererInput}
  calculateMetadata={({ props }) => ({ durationInFrames: compositionDuration(props.scenes) })}
/>;

export default RemotionRoot;
