export const SCORE_RUBRIC = [
  { key: 'logic', label: 'Logic' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'rebuttal', label: 'Rebuttal' },
  { key: 'depth', label: 'Depth' },
  { key: 'clarity', label: 'Clarity' }
] as const;

export type RubricKey = typeof SCORE_RUBRIC[number]['key'];
export type ResponseScores = Record<RubricKey, number>;
export type VerdictWinner = 'A' | 'B' | 'DRAW' | null;

export type ResponseJudge = {
  judgeId: string;
  name: string;
  model: string;
  source: string;
  status: string;
  scores: ResponseScores | null;
  total: number | null;
  rationale: string | null;
  error: string | null;
};

export type ResponseJudgeCard = {
  turnId: string;
  round: number;
  stage: string;
  speakerTeam: 'A' | 'B';
  speakerName: string;
  status: string;
  requiredJudgeCount: 5;
  completedCount: number;
  averageScore: number | null;
  judges: ResponseJudge[];
};

export type FinalJudge = {
  judgeId: string;
  name: string;
  model: string;
  completed: boolean;
  scoreA: number | null;
  scoreB: number | null;
  winner: VerdictWinner;
  rationale: string | null;
};

export type ResponseEvaluationSnapshot = {
  responseHash?: unknown;
  status?: unknown;
  judges?: unknown[];
};

export function resolveResponseEvaluation(
  expectedResponseHash: string,
  databaseBatch: { responseHash: string; status: string; judges: unknown[] } | null | undefined,
  snapshotEvaluation: ResponseEvaluationSnapshot | null | undefined
): ResponseEvaluationSnapshot | undefined {
  if (databaseBatch && databaseBatch.responseHash === expectedResponseHash) {
    return { status: databaseBatch.status, judges: databaseBatch.judges };
  }
  if (snapshotEvaluation &&
      (typeof snapshotEvaluation.responseHash !== 'string' ||
       !snapshotEvaluation.responseHash ||
       snapshotEvaluation.responseHash === expectedResponseHash)) {
    return snapshotEvaluation;
  }
  return undefined;
}

export type FinalVerdict = {
  status: 'completed' | 'pending';
  requiredJudgeCount: 5;
  judgeCount: number;
  winner: VerdictWinner;
  teamA: { name: string; score: number | null };
  teamB: { name: string; score: number | null };
  criteria: Array<{ key: RubricKey; label: string; scoreA: number | null; scoreB: number | null }>;
  judges: FinalJudge[];
};

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function score(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 20
    ? value
    : null;
}

function responseScores(value: unknown): ResponseScores | null {
  const source = record(value);
  if (!source) return null;
  const values = {} as ResponseScores;
  for (const item of SCORE_RUBRIC) {
    const parsed = score(source[item.key]);
    if (parsed === null) return null;
    values[item.key] = parsed;
  }
  return values;
}

function pairedScores(value: unknown): Record<RubricKey, { a: number; b: number }> | null {
  const source = record(value);
  if (!source) return null;
  const values = {} as Record<RubricKey, { a: number; b: number }>;
  for (const item of SCORE_RUBRIC) {
    const pair = record(source[item.key]);
    if (!pair) return null;
    const a = score(pair.a);
    const b = score(pair.b);
    if (a === null || b === null) return null;
    values[item.key] = { a, b };
  }
  return values;
}

function responseTotal(scores: ResponseScores): number {
  return SCORE_RUBRIC.reduce((sum, item) => sum + scores[item.key], 0);
}

function pairedTotal(scores: Record<RubricKey, { a: number; b: number }>, team: 'a' | 'b'): number {
  return SCORE_RUBRIC.reduce((sum, item) => sum + scores[item.key][team], 0);
}

function judgeName(judgeId: string, index: number, suppliedName?: unknown): string {
  if (typeof suppliedName === 'string' && suppliedName.trim()) return suppliedName.trim();
  const numbered = judgeId.match(/(?:manual-)?judge-(\d+)$/i);
  return numbered ? 'Judge ' + numbered[1] : judgeId || 'Judge ' + (index + 1);
}

function teamWinner(scoreA: number, scoreB: number): VerdictWinner {
  return scoreA === scoreB ? 'DRAW' : scoreA > scoreB ? 'A' : 'B';
}

export function buildResponseJudgeCard(
  turn: {
    id: string;
    round?: number;
    stage?: string;
    team: 'A' | 'B';
  },
  evaluation: { status?: unknown; judges?: unknown } | null | undefined,
  speakerName: string
): ResponseJudgeCard {
  const sourceJudges = Array.isArray(evaluation?.judges) ? evaluation.judges : [];
  const judges = sourceJudges.slice(0, 5).map((value, index): ResponseJudge => {
    const item = record(value) || {};
    const judgeId = text(item.judgeId, 'judge-' + (index + 1));
    const scores = responseScores(item.scores);
    const suppliedStatus = text(item.status, 'pending');
    const status = suppliedStatus === 'completed' && !scores ? 'invalid' : suppliedStatus;
    const total = status === 'completed' && scores ? responseTotal(scores) : null;
    const provider = text(item.provider, '');
    const model = text(item.model, provider || (item.source === 'manual' ? 'Manual entry' : 'Model not recorded'));
    return {
      judgeId,
      name: judgeName(judgeId, index, item.name),
      model,
      source: text(item.source, provider ? 'ai' : 'manual'),
      status,
      scores,
      total,
      rationale: typeof item.rationale === 'string' && item.rationale.trim() ? item.rationale.trim() : null,
      error: typeof item.error === 'string' && item.error.trim()
        ? item.error.trim()
        : typeof item.error_message === 'string' && item.error_message.trim()
          ? item.error_message.trim()
          : null
    };
  });
  const completed = judges.filter((judge) => judge.status === 'completed' && judge.total !== null);
  const averageScore = completed.length
    ? completed.reduce((sum, judge) => sum + (judge.total || 0), 0) / completed.length
    : null;
  return {
    turnId: turn.id,
    round: Number.isFinite(turn.round) ? Number(turn.round) : 0,
    stage: text(turn.stage, 'Debate response'),
    speakerTeam: turn.team,
    speakerName,
    status: text(evaluation?.status, 'not-requested'),
    requiredJudgeCount: 5,
    completedCount: completed.length,
    averageScore,
    judges
  };
}

export function buildFinalVerdict(snapshot: {
  teamA?: { name?: unknown };
  teamB?: { name?: unknown };
  judges?: unknown;
}): FinalVerdict {
  const sourceJudges = Array.isArray(snapshot.judges) ? snapshot.judges : [];
  const judges = sourceJudges.slice(0, 5).map((value, index): FinalJudge => {
    const item = record(value) || {};
    const judgeId = text(item.judgeId, 'final-judge-' + (index + 1));
    const scores = pairedScores(item.scores);
    const completed = item.completed === true && scores !== null;
    const scoreA = completed && scores ? pairedTotal(scores, 'a') : null;
    const scoreB = completed && scores ? pairedTotal(scores, 'b') : null;
    return {
      judgeId,
      name: judgeName(judgeId, index, item.name),
      model: text(item.model, 'Model not recorded'),
      completed,
      scoreA,
      scoreB,
      winner: completed && scoreA !== null && scoreB !== null ? teamWinner(scoreA, scoreB) : null,
      rationale: typeof item.notes === 'string' && item.notes.trim() ? item.notes.trim() : null
    };
  });
  const completed = judges.filter((judge) => judge.completed && judge.scoreA !== null && judge.scoreB !== null);
  const ready = sourceJudges.length === 5 && judges.length === 5 && completed.length === 5;
  const averageA = ready
    ? completed.reduce((sum, judge) => sum + (judge.scoreA || 0), 0) / 5
    : null;
  const averageB = ready
    ? completed.reduce((sum, judge) => sum + (judge.scoreB || 0), 0) / 5
    : null;
  const criteria = SCORE_RUBRIC.map((item) => {
    if (!ready) return { key: item.key, label: item.label, scoreA: null, scoreB: null };
    const completedScores = sourceJudges as UnknownRecord[];
    const values = completedScores.map((judge) => pairedScores(record(judge)?.scores)).filter(
      (value): value is Record<RubricKey, { a: number; b: number }> => value !== null
    );
    return {
      key: item.key,
      label: item.label,
      scoreA: values.reduce((sum, value) => sum + value[item.key].a, 0) / 5,
      scoreB: values.reduce((sum, value) => sum + value[item.key].b, 0) / 5
    };
  });
  return {
    status: ready ? 'completed' : 'pending',
    requiredJudgeCount: 5,
    judgeCount: completed.length,
    winner: ready && averageA !== null && averageB !== null ? teamWinner(averageA, averageB) : null,
    teamA: { name: text(snapshot.teamA?.name, 'Team A'), score: averageA },
    teamB: { name: text(snapshot.teamB?.name, 'Team B'), score: averageB },
    criteria,
    judges
  };
}
