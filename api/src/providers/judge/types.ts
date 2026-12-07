export type JudgeScores = {
  logic: number;
  evidence: number;
  rebuttal: number;
  depth: number;
  clarity: number;
};

export type JudgeProfile = {
  judgeId: string;
  provider: string;
  model: string;
  modelVersion: string;
  baseUrl: string;
  apiKey: string;
  estimatedCostUsd: number;
};

export type PreviousTurnContext = {
  turnId: string;
  round: number;
  stage: string;
  team: 'A' | 'B';
  teamName: string;
  side: string;
  response: string;
};

export type EvaluationContext = {
  matchId: string;
  topic: string;
  additionalContext: string;
  turnId: string;
  round: number;
  stage: string;
  speakerTeam: 'A' | 'B';
  speakerName: string;
  speakerSide: string;
  responseVersion: number;
  response: string;
  previousTurns: PreviousTurnContext[];
};

export type JudgeProviderResult = {
  scores: JudgeScores;
  total: number;
  rationale: string;
  requestId: string | null;
  actualCostUsd: number | null;
};

export interface JudgeProvider {
  evaluateResponse(profile: JudgeProfile, context: EvaluationContext): Promise<JudgeProviderResult>;
}

export const RESPONSE_RUBRIC = [
  {
    key: 'logic',
    label: 'Logika & konsistensi',
    detail: 'Nilai koherensi penalaran, konsistensi internal, definisi, dan hubungan sebab-akibat dalam respons ini.'
  },
  {
    key: 'evidence',
    label: 'Bukti & akurasi',
    detail: 'Nilai relevansi serta kualitas bukti. Jangan menganggap klaim benar hanya karena disampaikan dengan yakin; tandai klaim yang tidak dapat diverifikasi dari konteks.'
  },
  {
    key: 'rebuttal',
    label: 'Responsiveness & sanggahan',
    detail: 'Nilai jawaban terhadap argumen material lawan yang sudah muncul sebelumnya. Opening statement tidak boleh dihukum karena belum membalas argumen yang belum disampaikan.'
  },
  {
    key: 'depth',
    label: 'Strategi & pengembangan',
    detail: 'Nilai kedalaman pengembangan, prioritas strategis, dan kemajuan argumen tanpa pengulangan kosong.'
  },
  {
    key: 'clarity',
    label: 'Dampak & persuasi',
    detail: 'Nilai relevansi dampak terhadap mosi serta kekuatan penyampaian yang persuasif.'
  }
] as const;
