import React from 'react';
import {
  Audio, Composition, Loop, OffthreadVideo, Sequence, AbsoluteFill,
  interpolate, staticFile, useCurrentFrame
} from 'remotion';
import type { ListenerReactionAsset, RendererAsset, RendererInput, RendererScene } from './types.js';
import { buildCaptionCues } from './captions.js';
import { cameraPresentation, cameraTransform } from './camera.js';
import { SCORE_RUBRIC } from './judging.js';
import { FPS, WIDTH, HEIGHT, buildSceneTimeline, compositionDuration } from './timeline.js';
import { buildVoiceActivityRanges, musicVolumeAtFrame, resolveAudioMixSettings, voiceVolumeAtFrame } from './audio-mix.js';

const background = 'linear-gradient(140deg,#080e1d 0%,#101d36 55%,#17243a 100%)';
const panel = {
  background: 'rgba(8, 15, 31, .82)',
  border: '1px solid rgba(157, 184, 232, .24)',
  borderRadius: 18,
  padding: '22px 24px',
  minWidth: 0
} as const;

function teamName(input: RendererInput, team: 'A' | 'B'): string {
  return team === 'A' ? input.teamA : input.teamB;
}

function reactionFor(
  input: RendererInput,
  team: 'A' | 'B',
  expression: ListenerReactionAsset['expression']
): ListenerReactionAsset | undefined {
  const avatarId = input.avatarAssignments[team];
  return input.listenerReactions.find((item) =>
    item.team === team && item.avatarId === avatarId && item.expression === expression
  );
}

const ResponseJudgeReveal: React.FC<{ input: RendererInput; scene: RendererScene }> = ({ input, scene }) => {
  const card = input.responseJudgeCards.find((item) => item.turnId === scene.sourceTurnId);
  const completedCount = card?.completedCount || 0;
  const judgeSlots = Array.from({ length: 5 }, (_, index) => card?.judges[index] || null);
  return <AbsoluteFill style={{ background, color: '#fff', fontFamily: 'Arial, sans-serif', padding: '64px 88px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ fontSize: 24, letterSpacing: 7, color: '#9db8e8' }}>AI DEBATE ARENA</div>
      <div style={{ fontSize: 20, letterSpacing: 3, color: '#9db8e8' }}>RESPONSE-LEVEL REVIEW</div>
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end', marginTop: 46, marginBottom: 30 }}>
      <div>
        <div style={{ color: '#83a8e8', fontSize: 23, letterSpacing: 4, marginBottom: 12 }}>
          TURN {card?.round || '—'} · TEAM {card?.speakerTeam || scene.speakerTeam || '—'}
        </div>
        <div style={{ fontSize: 48, fontWeight: 800, lineHeight: 1.05 }}>Five independent judges</div>
        <div style={{ fontSize: 25, color: '#c5d1e4', marginTop: 12 }}>
          {card?.speakerName || (scene.speakerTeam === 'A' ? input.teamA : input.teamB)} · {card?.stage || scene.title}
        </div>
      </div>
      <div style={{ textAlign: 'right', minWidth: 260 }}>
        <div style={{ fontSize: 19, color: '#9db8e8', letterSpacing: 3 }}>
          {completedCount === 5 ? 'FIVE-JUDGE AVERAGE' : 'PROVISIONAL AVERAGE'}
        </div>
        <div style={{ fontSize: 64, fontWeight: 800, lineHeight: 1.05, marginTop: 8 }}>
          {card?.averageScore == null ? '—' : card.averageScore.toFixed(1)}
          <span style={{ fontSize: 24, color: '#9db8e8', fontWeight: 500 }}> / 100</span>
        </div>
        <div style={{ fontSize: 19, color: '#c5d1e4', marginTop: 8 }}>{completedCount}/5 judges completed</div>
      </div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 16, height: 510 }}>
      {judgeSlots.map((judge, index) => <div key={judge?.judgeId || 'pending-' + index} style={{ ...panel, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <strong style={{ fontSize: 23 }}>{judge?.name || 'Judge ' + (index + 1)}</strong>
          <span style={{ fontSize: 14, letterSpacing: 1.5, color: judge?.status === 'completed' ? '#8fe0bd' : '#f2c47b' }}>
            {judge?.status ? judge.status.toUpperCase() : 'PENDING'}
          </span>
        </div>
        <div style={{ color: '#9db8e8', fontSize: 16, minHeight: 42, overflow: 'hidden' }}>
          {judge?.model || 'Awaiting evaluation'}
        </div>
        <div style={{ fontSize: 40, fontWeight: 800, color: judge?.total == null ? '#71819c' : '#fff' }}>
          {judge?.total == null ? '—' : judge.total}
          <span style={{ fontSize: 17, color: '#9db8e8', fontWeight: 500 }}> / 100</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 10px', fontSize: 15, color: '#c5d1e4' }}>
          {SCORE_RUBRIC.map((criterion) => <React.Fragment key={criterion.key}>
            <span>{criterion.label}</span>
            <strong>{judge?.scores ? judge.scores[criterion.key] : '—'}</strong>
          </React.Fragment>)}
        </div>
        <div style={{ borderTop: '1px solid rgba(157,184,232,.2)', paddingTop: 12, marginTop: 'auto', fontSize: 16, lineHeight: 1.35, color: '#dce6f5', maxHeight: 112, overflow: 'hidden' }}>
          {judge?.rationale || judge?.error || (judge?.status === 'completed' ? 'No rationale was supplied.' : 'No completed evaluation for this judge yet.')}
        </div>
        <div style={{ fontSize: 13, color: '#8194b4', letterSpacing: 1.5 }}>
          {judge?.source === 'manual' ? 'MANUAL ENTRY' : judge?.source === 'ai' ? 'AI EVALUATION' : 'NOT SUBMITTED'}
        </div>
      </div>)}
    </div>
    <div style={{ position: 'absolute', bottom: 32, left: 88, right: 88, display: 'flex', justifyContent: 'space-between', color: '#8194b4', fontSize: 16 }}>
      <span>{input.title}</span>
      <span>{input.teamA} VS {input.teamB}</span>
    </div>
  </AbsoluteFill>;
};

const FinalVerdictReveal: React.FC<{ input: RendererInput }> = ({ input }) => {
  const verdict = input.finalVerdict;
  const ready = verdict.status === 'completed' && verdict.winner !== null;
  const winnerLabel = !ready
    ? 'FINAL VERDICT PENDING'
    : verdict.winner === 'DRAW'
      ? 'DRAW · NO CLEAR WINNER'
      : verdict.winner === 'A'
        ? 'WINNER · TEAM A'
        : 'WINNER · TEAM B';
  const judgeSlots = Array.from({ length: 5 }, (_, index) => verdict.judges[index] || null);
  return <AbsoluteFill style={{ background, color: '#fff', fontFamily: 'Arial, sans-serif', padding: '54px 84px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ fontSize: 24, letterSpacing: 7, color: '#9db8e8' }}>AI DEBATE ARENA</div>
      <div style={{ fontSize: 20, letterSpacing: 3, color: '#9db8e8' }}>FINAL JURY DECISION</div>
    </div>
    <div style={{ textAlign: 'center', marginTop: 30 }}>
      <div style={{ color: ready ? '#8fe0bd' : '#f2c47b', fontSize: 22, letterSpacing: 5 }}>{winnerLabel}</div>
      <div style={{ fontSize: 54, fontWeight: 800, marginTop: 10 }}>
        {ready && verdict.winner === 'A' ? verdict.teamA.name
          : ready && verdict.winner === 'B' ? verdict.teamB.name
            : ready ? 'The debate is evenly matched' : 'Awaiting all five final judges'}
      </div>
      <div style={{ color: '#c5d1e4', fontSize: 20, marginTop: 8 }}>
        {verdict.judgeCount}/5 final judges completed · {input.title}
      </div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 1fr', alignItems: 'center', gap: 22, marginTop: 26 }}>
      <div style={{ ...panel, textAlign: 'center', borderColor: ready && verdict.winner === 'A' ? '#8fe0bd' : 'rgba(157,184,232,.24)' }}>
        <div style={{ fontSize: 21, color: '#9db8e8', letterSpacing: 3 }}>TEAM A</div>
        <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{verdict.teamA.name}</div>
        <div style={{ fontSize: 58, fontWeight: 800, marginTop: 6 }}>
          {verdict.teamA.score == null ? '—' : verdict.teamA.score.toFixed(1)}
          <span style={{ fontSize: 21, color: '#9db8e8', fontWeight: 500 }}> / 100</span>
        </div>
      </div>
      <div style={{ textAlign: 'center', color: '#8194b4', fontSize: 24, letterSpacing: 3 }}>VS</div>
      <div style={{ ...panel, textAlign: 'center', borderColor: ready && verdict.winner === 'B' ? '#8fe0bd' : 'rgba(157,184,232,.24)' }}>
        <div style={{ fontSize: 21, color: '#9db8e8', letterSpacing: 3 }}>TEAM B</div>
        <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{verdict.teamB.name}</div>
        <div style={{ fontSize: 58, fontWeight: 800, marginTop: 6 }}>
          {verdict.teamB.score == null ? '—' : verdict.teamB.score.toFixed(1)}
          <span style={{ fontSize: 21, color: '#9db8e8', fontWeight: 500 }}> / 100</span>
        </div>
      </div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginTop: 18 }}>
      {verdict.criteria.map((criterion) => <div key={criterion.key} style={{ ...panel, padding: '12px 14px', textAlign: 'center' }}>
        <div style={{ color: '#9db8e8', fontSize: 15, letterSpacing: 1.2 }}>{criterion.label.toUpperCase()}</div>
        <div style={{ fontSize: 21, fontWeight: 700, marginTop: 7 }}>
          {criterion.scoreA == null ? '—' : criterion.scoreA.toFixed(1)}
          <span style={{ color: '#8194b4', fontSize: 15 }}> : </span>
          {criterion.scoreB == null ? '—' : criterion.scoreB.toFixed(1)}
        </div>
      </div>)}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginTop: 16 }}>
      {judgeSlots.map((judge, index) => <div key={judge?.judgeId || 'final-pending-' + index} style={{ ...panel, padding: '14px 16px', minHeight: 175 }}>
        <div style={{ fontSize: 20, fontWeight: 700 }}>{judge?.name || 'Judge ' + (index + 1)}</div>
        <div style={{ fontSize: 14, color: '#9db8e8', marginTop: 4, minHeight: 18 }}>{judge?.model || 'Awaiting final score'}</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 12, fontSize: 22, fontWeight: 800 }}>
          <span>{judge?.scoreA == null ? '—' : judge.scoreA}</span>
          <span style={{ color: '#8194b4', fontSize: 15, alignSelf: 'center' }}>VS</span>
          <span>{judge?.scoreB == null ? '—' : judge.scoreB}</span>
        </div>
        <div style={{ color: judge?.completed ? '#8fe0bd' : '#f2c47b', fontSize: 13, letterSpacing: 1.2, marginTop: 5 }}>
          {judge?.winner === 'DRAW' ? 'DRAW' : judge?.winner ? 'TEAM ' + judge.winner : 'PENDING'}
        </div>
        <div style={{ borderTop: '1px solid rgba(157,184,232,.2)', marginTop: 9, paddingTop: 8, color: '#c5d1e4', fontSize: 13, lineHeight: 1.3, maxHeight: 55, overflow: 'hidden' }}>
          {judge?.rationale || (judge?.completed ? 'No rationale was supplied.' : 'Final rationale not available.')}
        </div>
      </div>)}
    </div>
    <div style={{ position: 'absolute', bottom: 22, left: 84, right: 84, display: 'flex', justifyContent: 'space-between', color: '#8194b4', fontSize: 15 }}>
      <span>FINAL SCORE · FIVE INDEPENDENT JUDGES</span>
      <span>{input.teamA} VS {input.teamB}</span>
    </div>
  </AbsoluteFill>;
};

const SceneFrame: React.FC<{
  input: RendererInput;
  scene: RendererScene;
  asset?: RendererAsset;
  listenerReaction?: ListenerReactionAsset;
  transitionInFrames: number;
  transitionOutFrames: number;
}> = ({ input, scene, asset, listenerReaction, transitionInFrames, transitionOutFrames }) => {
  const frame = useCurrentFrame();
  const durationInFrames = Math.max(1, Math.ceil(scene.durationMs * FPS / 1000));
  const fadeIn = transitionInFrames > 0
    ? interpolate(frame, [0, transitionInFrames], [0, 1], { extrapolateRight: 'clamp' })
    : 1;
  const fadeOut = transitionOutFrames > 0
    ? interpolate(frame, [durationInFrames - transitionOutFrames, durationInFrames], [1, 0], { extrapolateLeft: 'clamp' })
    : 1;
  const sceneOpacity = Math.min(fadeIn, fadeOut);
  const audioVolume = (localFrame: number) => voiceVolumeAtFrame(
    localFrame,
    durationInFrames,
    transitionInFrames,
    transitionOutFrames,
    input.audioMix?.voiceLevel ?? 1
  );

  if (scene.kind === 'judge-reveal') {
    return <AbsoluteFill style={{ opacity: sceneOpacity }}>
      <ResponseJudgeReveal input={input} scene={scene} />
    </AbsoluteFill>;
  }
  if (scene.kind === 'verdict') {
    return <AbsoluteFill style={{ opacity: sceneOpacity }}>
      <FinalVerdictReveal input={input} />
    </AbsoluteFill>;
  }

  const activeTeam = scene.speakerTeam || 'A';
  const activeTeamName = teamName(input, activeTeam);
  const presentation = cameraPresentation(scene);
  const transform = cameraTransform(frame, durationInFrames, scene.cameraMotion, presentation.baseScale);
  const videoStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    objectPosition: presentation.objectPosition,
    transform,
    transformOrigin: 'center center'
  };
  const captionsAllowed = scene.kind === 'speaker' && input.captionsEnabled;
  const cues = asset && captionsAllowed ? buildCaptionCues(asset.alignment) : [];
  const hasSpeakerVideo = scene.kind === 'speaker' && asset?.videoPath;
  const isNarration = scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing';

  if (scene.kind === 'listener') {
    const listenerTeam = scene.speakerTeam || 'B';
    const expression = scene.reaction || 'attentive';
    return <AbsoluteFill style={{ background, color: '#fff', fontFamily: 'Arial, sans-serif', opacity: sceneOpacity }}>
      {listenerReaction?.videoPath
        ? <Loop durationInFrames={durationInFrames}>
            <OffthreadVideo src={staticFile(listenerReaction.videoPath)} muted style={videoStyle} />
          </Loop>
        : <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', background: 'radial-gradient(circle at 50% 38%,#263d61 0%,#101a2d 52%,#080e1d 100%)' }}>
            <div style={{ textAlign: 'center', padding: 60 }}>
              <div style={{ color: '#f2c47b', fontSize: 20, letterSpacing: 5 }}>REACTION CLIP REQUIRED</div>
              <div style={{ fontSize: 52, fontWeight: 800, marginTop: 18 }}>{teamName(input, listenerTeam)}</div>
              <div style={{ color: '#b9c8df', fontSize: 23, marginTop: 12 }}>Upload an approved {expression} reaction clip for the assigned avatar</div>
            </div>
          </AbsoluteFill>}
      <AbsoluteFill style={{ background: 'linear-gradient(90deg,rgba(4,8,18,.64),rgba(4,8,18,.05) 65%,rgba(4,8,18,.3))' }} />
      <div style={{ position: 'absolute', left: 104, top: 78, color: '#9db8e8', fontSize: 23, letterSpacing: 6 }}>AI DEBATE ARENA · LISTENER CUTAWAY</div>
      <div style={{ position: 'absolute', left: 104, bottom: 92 }}>
        <div style={{ fontSize: 20, color: '#9db8e8', letterSpacing: 4 }}>TEAM {listenerTeam} · {expression.toUpperCase()}</div>
        <div style={{ fontSize: 48, fontWeight: 800, marginTop: 10 }}>{teamName(input, listenerTeam)}</div>
        <div style={{ color: '#d1dced', fontSize: 20, marginTop: 8 }}>Listening to the opposing argument</div>
      </div>
    </AbsoluteFill>;
  }

  if (scene.kind === 'speaker' && scene.shotId === 'two-shot') {
    const otherTeam: 'A' | 'B' = activeTeam === 'A' ? 'B' : 'A';
    return <AbsoluteFill style={{ background, color: '#fff', fontFamily: 'Arial, sans-serif', opacity: sceneOpacity }}>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
        <div style={{ position: 'relative', overflow: 'hidden', background: '#101d36' }}>
          {asset?.videoPath ? <OffthreadVideo src={staticFile(asset.videoPath)} muted style={videoStyle} /> : null}
          <div style={{ position: 'absolute', left: 34, bottom: 36, fontSize: 26, fontWeight: 700 }}>{activeTeamName}</div>
        </div>
        <div style={{ position: 'relative', overflow: 'hidden', background: '#17243a' }}>
          {listenerReaction?.videoPath
            ? <Loop durationInFrames={durationInFrames}><OffthreadVideo src={staticFile(listenerReaction.videoPath)} muted style={videoStyle} /></Loop>
            : <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#b9c8df', fontSize: 30 }}>{teamName(input, otherTeam)} · reaction pending</div>}
          <div style={{ position: 'absolute', left: 34, bottom: 36, fontSize: 26, fontWeight: 700 }}>{teamName(input, otherTeam)}</div>
        </div>
      </div>
      <div style={{ position: 'absolute', left: 88, top: 64, color: '#9db8e8', fontSize: 22, letterSpacing: 6 }}>AI DEBATE ARENA · TWO-SHOT</div>
      {asset?.audioPath ? <Audio src={staticFile(asset.audioPath)} volume={audioVolume} allowAmplification /> : null}
      {cues.map((cue, index) => <Sequence key={index} from={cue.startFrame} durationInFrames={cue.durationInFrames}>
        <div style={{ position: 'absolute', bottom: 105, left: 180, right: 180, textAlign: 'center', fontSize: 38, fontWeight: 700, background: 'rgba(0,0,0,.68)', padding: '16px 26px', borderRadius: 14 }}>{cue.text}</div>
      </Sequence>)}
    </AbsoluteFill>;
  }

  return <AbsoluteFill style={{ background, color: '#fff', fontFamily: 'Arial, sans-serif', opacity: sceneOpacity }}>
    {hasSpeakerVideo
      ? <OffthreadVideo src={staticFile(asset!.videoPath!)} muted style={videoStyle} />
      : null}
    <AbsoluteFill style={{
      background: scene.kind === 'speaker'
        ? 'linear-gradient(90deg,rgba(4,8,18,.84),rgba(4,8,18,.16) 72%,rgba(4,8,18,.25))'
        : 'linear-gradient(140deg,rgba(4,8,18,.88),rgba(16,29,54,.78))'
    }} />
    {input.preview && scene.kind === 'speaker' && asset?.lipSyncStatus !== 'verified'
      ? <div style={{ position: 'absolute', top: 82, right: 112, zIndex: 10, padding: '12px 18px', borderRadius: 8, background: 'rgba(126, 77, 24, .92)', color: '#fff', fontSize: 20, letterSpacing: 2 }}>LIP-SYNC NOT VERIFIED · PREVIEW</div>
      : null}
    <div style={{ position: 'absolute', left: 112, top: 82, fontSize: 26, letterSpacing: 8, color: '#9db8e8' }}>AI DEBATE ARENA</div>
    {scene.kind === 'speaker'
      ? <div style={{ position: 'absolute', left: 112, bottom: 142, maxWidth: 900 }}>
          <div style={{ fontSize: 25, color: '#83a8e8', letterSpacing: 5, marginBottom: 16 }}>TEAM {activeTeam} · {scene.title.toUpperCase()}</div>
          <div style={{ fontSize: 66, fontWeight: 800, lineHeight: 1.04 }}>{activeTeamName}</div>
          <div style={{ color: '#d0dced', fontSize: 24, marginTop: 15 }}>{input.title}</div>
        </div>
      : <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 100 }}>
          <div style={{ color: '#83a8e8', fontSize: 24, letterSpacing: 7 }}>{isNarration ? 'MODERATOR · VOICE ONLY' : 'AI DEBATE ARENA'}</div>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.06, marginTop: 24 }}>{scene.title}</div>
          <div style={{ color: '#c5d1e4', fontSize: 30, marginTop: 22 }}>{input.teamA} VS {input.teamB}</div>
          {scene.kind === 'opening' ? <div style={{ color: '#9db8e8', fontSize: 22, marginTop: 30, letterSpacing: 4 }}>THE FLOOR IS OPEN</div> : null}
        </div>}
    {scene.shotId === 'argument-overlay'
      ? <div style={{ position: 'absolute', right: 88, top: 230, width: 520, padding: 28, borderRadius: 16, border: '1px solid rgba(157,184,232,.42)', background: 'rgba(8,15,31,.86)' }}>
          <div style={{ color: '#9db8e8', fontSize: 18, letterSpacing: 4 }}>KEY ARGUMENT</div>
          <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.2, marginTop: 12 }}>{scene.overlayText || scene.title}</div>
        </div>
      : null}
    {asset?.audioPath && (scene.kind === 'speaker' || isNarration)
      ? <Audio src={staticFile(asset.audioPath)} volume={audioVolume} allowAmplification />
      : null}
    {cues.map((cue, index) => <Sequence key={index} from={cue.startFrame} durationInFrames={cue.durationInFrames}>
      <div style={{ position: 'absolute', bottom: 68, left: 180, right: 180, textAlign: 'center', fontSize: 40, lineHeight: 1.2, fontWeight: 700, textShadow: '0 3px 12px #000', background: 'rgba(0,0,0,.68)', padding: '18px 28px', borderRadius: 14 }}>{cue.text}</div>
    </Sequence>)}
    <div style={{ position: 'absolute', bottom: 36, right: 76, fontSize: 20, color: '#9db8e8' }}>{input.teamA} VS {input.teamB}</div>
  </AbsoluteFill>;
};

const MusicBedTrack: React.FC<{ input: RendererInput; durationInFrames: number }> = ({ input, durationInFrames }) => {
  const musicBed = input.musicBed;
  if (!musicBed?.audioPath) return null;
  const settings = resolveAudioMixSettings(input.audioMix, input.musicLevel);
  if (!settings.musicEnabled || settings.musicLevel <= 0) return null;
  const timeline = buildSceneTimeline(input.scenes);
  const voiceRanges = buildVoiceActivityRanges(input.scenes, timeline);
  const volume = (frame: number) => musicVolumeAtFrame(frame, durationInFrames, settings, voiceRanges);
  return <Audio src={staticFile(musicBed.audioPath)} loop volume={volume} />;
};

const DebateComposition: React.FC<RendererInput> = (input) => {
  const timeline = buildSceneTimeline(input.scenes);
  const durationInFrames = compositionDuration(input.scenes);
  return <AbsoluteFill style={{ backgroundColor: '#080e1d' }}>
    <MusicBedTrack input={input} durationInFrames={durationInFrames} />
    {input.scenes.map((scene, index) => {
      const timing = timeline[index]!;
      const asset = input.assets.find((item) => scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing'
        ? item.role === 'moderator' && item.moderatorScript === (scene.moderatorScript || scene.kind)
        : scene.kind === 'speaker' && item.turnId === (scene.sourceTurnId || null) && item.role === scene.speakerTeam);
      const listenerTeam: 'A' | 'B' | null = scene.kind === 'listener'
        ? scene.speakerTeam || null
        : scene.kind === 'speaker' && scene.shotId === 'two-shot' && scene.speakerTeam
          ? scene.speakerTeam === 'A' ? 'B' : 'A'
          : null;
      const listenerReaction = listenerTeam
        ? reactionFor(input, listenerTeam, scene.reaction || 'attentive')
        : undefined;
      return <Sequence key={scene.sceneId} from={timing.fromFrame} durationInFrames={timing.durationInFrames}>
        <SceneFrame
          input={input}
          scene={scene}
          asset={asset}
          listenerReaction={listenerReaction}
          transitionInFrames={timing.transitionInFrames}
          transitionOutFrames={timing.transitionOutFrames}
        />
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
    avatarAssignments: { A: '', B: '' },
    scenes: [{ sceneId: 'opening', kind: 'opening', title: 'Arena opening', shotId: 'establishing-wide', durationMs: 10000 }],
    assets: [], listenerReactions: [], musicBed: null, audioMix: {
      musicEnabled: true, musicLevel: 0, voiceLevel: 1, duckingEnabled: true,
      duckingDepth: 0.75, attackMs: 250, releaseMs: 650, fadeInMs: 1200, fadeOutMs: 1800
    }, captionsEnabled: true, musicLevel: 0, preview: true,
    responseJudgeCards: [],
    finalVerdict: {
      status: 'pending', requiredJudgeCount: 5, judgeCount: 0, winner: null,
      teamA: { name: 'Team A', score: null }, teamB: { name: 'Team B', score: null },
      criteria: SCORE_RUBRIC.map((item) => ({ key: item.key, label: item.label, scoreA: null, scoreB: null })),
      judges: []
    }
  } as RendererInput}
  calculateMetadata={({ props }) => ({ durationInFrames: compositionDuration(props.scenes) })}
/>;

export default RemotionRoot;
