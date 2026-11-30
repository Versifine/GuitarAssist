export interface TuningConfig {
  name: string;
  referenceHz: number;
  strings: [string, string, string, string, string, string];
}

export interface Profile {
  schemaVersion: '1.0.0';
  updatedAt: string;
  learnerName?: string;
  tuning: TuningConfig;
  guitarContext?: {
    hardware?: string;
    defaultPracticeEnv?: string;
    physicalNotes?: string[];
  };
  goals?: {
    targetStyles?: string[];
    targetArtists?: string[];
    currentBaseline?: string;
  };
  constraints?: string[];
}

export interface TabNote {
  string: 1 | 2 | 3 | 4 | 5 | 6;
  fret: number | 'x';
  finger?: 1 | 2 | 3 | 4;
  technique?: 'normal' | 'pm' | 'mute' | 'hammer' | 'pull' | 'slide';
}

export interface TabStep {
  step: number;
  pick?: 'D' | 'U';
  palmMute?: boolean;
  accent?: boolean;
  notes: TabNote[];
}

export interface TabPattern {
  stepsPerBeat: 1 | 2 | 3 | 4;
  totalSteps: number;
  steps: TabStep[];
}

export interface ChordDiagram {
  name: string;
  baseFret?: number;
  frets: (number | null)[];
  fingers?: (number | null)[];
}

export interface ExerciseReference {
  label: string;
  url: string;
}

export interface MasteryTarget {
  minBpm?: number;
  maxStartFret?: number;
  minOmcCount?: number;
  minSessions?: number;
  requireAllInSingleSession?: boolean;
}

export interface Exercise {
  id: string;
  title: string;
  category: 'warmup' | 'technique' | 'rhythm' | 'chords' | 'riff' | 'song';
  mode: 'metronome' | 'omc' | 'timer';
  durationSeconds: number;
  bpm?: {
    default: number;
    min: number;
    max: number;
    target?: number;
  };
  timeSignature?: {
    beatsPerBar: number;
    beatUnit: 4 | 8;
  };
  subdivision?: 1 | 2 | 3 | 4;
  drumPattern?: 'click' | 'rock-8' | 'jrock-16' | 'math-groove' | 'none';
  fretShift?: {
    enabled: boolean;
    baseFret: number;
    defaultOffset: number;
    minOffset: number;
    maxOffset: number;
  };
  omcPairs?: string[];
  chords?: ChordDiagram[];
  tab?: TabPattern;
  instructions?: string;
  graduationCriteria?: string;
  poolStatus?: 'active' | 'maintenance' | 'graduated';
  masteryTarget?: MasteryTarget;
  references?: ExerciseReference[];
}

export interface RoutineItem {
  exerciseId: string;
  durationSeconds?: number;
  notes?: string;
}

export interface Routine {
  id: string;
  label: string;
  estimatedMinutes: number;
  description?: string;
  items: RoutineItem[];
}

export interface Plan {
  schemaVersion: '1.0.0';
  planId: string;
  title: string;
  status: 'template' | 'active' | 'archived';
  updatedAt: string;
  notes?: string;
  routines: Routine[];
  exercises: Exercise[];
}

export interface LogEntry {
  id: string;
  timestamp: string;
  date: string;
  exerciseId: string;
  exerciseTitle: string;
  routineId?: string;
  durationSeconds: number;
  bpm?: number;
  fretOffset?: number;
  actualStartFret?: number;
  omcPair?: string;
  omcCount?: number;
  rating?: 1 | 2 | 3 | 4 | 5;
  note?: string;
}

export interface LogsData {
  schemaVersion: '1.0.0';
  entries: LogEntry[];
}

export interface PerExerciseSummary {
  exerciseId: string;
  exerciseTitle: string;
  sessions: number;
  totalSeconds: number;
  bestBpm: number | null;
  latestBpm: number | null;
  lowestStartFret: number | null;
  latestStartFret: number | null;
  bestOmcCount: number | null;
  latestOmcCount: number | null;
  lastPracticedDate: string | null;
  recentNotes: { date: string; note: string }[];
}

export interface MasteryMetricItem {
  key: 'bpm' | 'startFret' | 'omcCount' | 'sessions';
  label: string;
  current: number | null;
  target: number;
  start: number;
  unit: string;
  progressPct: number;
  met: boolean;
}

export interface OmcPairProgress {
  pair: string;
  best: number | null;
  target: number;
  progressPct: number;
  met: boolean;
}

export interface ExerciseMastery {
  exerciseId: string;
  exerciseTitle: string;
  poolStatus: 'active' | 'maintenance' | 'graduated';
  hasTarget: boolean;
  overallPct: number;
  readyToGraduate: boolean;
  qualifyingSessions: number;
  requiredSessions: number;
  requireAllInSingleSession: boolean;
  metrics: MasteryMetricItem[];
  omcPairProgress: OmcPairProgress[];
}

export interface Summary {
  totalSessions: number;
  totalMinutes: number;
  activeDays: number;
  currentStreakDays: number;
  lastPracticedDate: string | null;
  currentPlanId: string | null;
  currentPlanStatus: string | null;
  dailyTotals: Record<string, number>;
  perExercise: PerExerciseSummary[];
  mastery: ExerciseMastery[];
}

export interface AppState {
  profile: Profile;
  plan: Plan;
  logs: LogsData;
  summary: Summary;
}

export interface ServerInfo {
  lanIps: string[];
  httpsEnabled: boolean;
  serveStatic: boolean;
  urls: {
    localHttp: string;
    lanHttp: string | null;
    lanHttps: string | null;
  };
  preferredMobileUrl: string;
  qrSvg: string | null;
}

export interface PlanDiff {
  planIdChanged: boolean;
  oldPlanId: string | null;
  newPlanId: string | null;
  oldTitle: string | null;
  newTitle: string | null;
  oldStatus: string | null;
  newStatus: string | null;
  routineCount: { before: number; after: number };
  exerciseCount: { before: number; after: number };
  addedExercises: { id: string; title: string }[];
  removedExercises: { id: string; title: string }[];
  modifiedExercises: { id: string; title: string }[];
}
