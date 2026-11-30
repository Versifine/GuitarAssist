import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  ExternalLink,
  Hand,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
  Timer,
  Flame,
} from 'lucide-react';
import type { ChordDiagram, Exercise, LogEntry, Plan, Profile, Summary, TabStep } from '../types';
import {
  AudioMixerSettings,
  BeatState,
  DrumPattern,
  EngineTickEvent,
  GuitarAudioEngine,
} from '../lib/audioEngine';
import { formatDuration, midiToFreq, stringFretToMidi } from '../lib/music';
import { TabViewer } from './TabViewer';
import { FretboardDiagram } from './FretboardDiagram';
import { ChordDiagrams } from './ChordDiagrams';
import { MasteryProgress } from './MasteryProgress';

interface PracticePlayerProps {
  plan: Plan;
  profile: Profile;
  summary: Summary;
  mixer: AudioMixerSettings;
  stopwatchSeconds: number;
  onSaveLog: (
    payload: Omit<LogEntry, 'id' | 'timestamp' | 'date'> & { date?: string }
  ) => Promise<void>;
}

const CATEGORY_LABELS: Record<Exercise['category'], string> = {
  warmup: '热身',
  technique: '机能',
  rhythm: '律动',
  chords: '和弦',
  riff: 'Riff',
  song: '曲段',
};

const DRUM_LABELS: { id: DrumPattern; label: string }[] = [
  { id: 'click', label: '木鱼节拍' },
  { id: 'rock-8', label: '8-Beat' },
  { id: 'jrock-16', label: '16-Beat 日摇' },
  { id: 'math-groove', label: '数摇律动' },
  { id: 'none', label: '静音' },
];

export function PracticePlayer({
  plan,
  profile,
  summary,
  mixer,
  stopwatchSeconds,
  onSaveLog,
}: PracticePlayerProps) {
  const [selectedRoutineId, setSelectedRoutineId] = useState<string>(
    plan.routines[0]?.id ?? '__all__'
  );
  const [queueIndex, setQueueIndex] = useState(0);

  const masteryMap = useMemo(
    () => new Map((summary.mastery || []).map((m) => [m.exerciseId, m])),
    [summary.mastery]
  );

  const queue = useMemo(() => {
    const exMap = new Map(plan.exercises.map((e) => [e.id, e]));
    if (selectedRoutineId === '__all__') {
      return plan.exercises.map((ex) => ({
        exercise: ex,
        durationSeconds: ex.durationSeconds,
        itemNotes: undefined as string | undefined,
      }));
    }
    const routine = plan.routines.find((r) => r.id === selectedRoutineId);
    if (!routine) {
      return plan.exercises.map((ex) => ({
        exercise: ex,
        durationSeconds: ex.durationSeconds,
        itemNotes: undefined as string | undefined,
      }));
    }
    return routine.items
      .map((item) => {
        const ex = exMap.get(item.exerciseId);
        if (!ex) return null;
        return {
          exercise: ex,
          durationSeconds: item.durationSeconds ?? ex.durationSeconds,
          itemNotes: item.notes,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [plan, selectedRoutineId]);

  useEffect(() => {
    if (
      selectedRoutineId !== '__all__' &&
      !plan.routines.some((r) => r.id === selectedRoutineId)
    ) {
      setSelectedRoutineId(plan.routines[0]?.id ?? '__all__');
    }
    setQueueIndex(0);
  }, [plan.planId, plan.routines, selectedRoutineId]);

  const currentItem = queue[Math.min(queueIndex, Math.max(0, queue.length - 1))];
  const exercise = currentItem?.exercise;
  const currentMastery = exercise ? masteryMap.get(exercise.id) : undefined;

  const engineRef = useRef<GuitarAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new GuitarAudioEngine();
  }

  const [isPlaying, setIsPlaying] = useState(false);
  const [bpm, setBpm] = useState(80);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [subdivision, setSubdivision] = useState<1 | 2 | 3 | 4>(2);
  const [drumPattern, setDrumPattern] = useState<DrumPattern>('click');
  const [drumFills, setDrumFills] = useState(true);
  const [beatStates, setBeatStates] = useState<BeatState[]>(['accent', 'normal', 'normal', 'normal']);
  const [countIn, setCountIn] = useState(true);
  const [playTabAudio, setPlayTabAudio] = useState(true);
  const [fretOffset, setFretOffset] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [speedRampEnabled, setSpeedRampEnabled] = useState(false);
  const [speedRampStep, setSpeedRampStep] = useState(4);
  const [speedRampEveryBars, setSpeedRampEveryBars] = useState(4);
  const [speedRampMaxBpm, setSpeedRampMaxBpm] = useState(140);

  const [gapEnabled, setGapEnabled] = useState(false);
  const [gapPlayBars, setGapPlayBars] = useState(3);
  const [gapMuteBars, setGapMuteBars] = useState(1);

  const [tick, setTick] = useState<EngineTickEvent | null>(null);

  // Metronome auto-timer (counts ONLY after count-in completes) & timer-mode counter
  const [metronomeSeconds, setMetronomeSeconds] = useState(0);
  const [metronomeInMainLoop, setMetronomeInMainLoop] = useState(false);
  const [timerModeSeconds, setTimerModeSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);

  const [omcPair, setOmcPair] = useState('');
  const [omcRemaining, setOmcRemaining] = useState(60);
  const [omcRunning, setOmcRunning] = useState(false);
  const [omcCount, setOmcCount] = useState<number>(0);

  const tapTimesRef = useRef<number[]>([]);

  const [recActive, setRecActive] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recUrl, setRecUrl] = useState<string | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);

  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5 | undefined>(undefined);
  const [note, setNote] = useState('');
  const [logMinutes, setLogMinutes] = useState<number>(5);
  const [logExactSource, setLogExactSource] = useState<'manual' | 'metronome' | 'stopwatch'>('manual');
  const [logExactSeconds, setLogExactSeconds] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setTick(null);
    setMetronomeSeconds(0);
    setMetronomeInMainLoop(false);
    setTimerModeSeconds(0);
    setTimerRunning(false);
    setOmcRunning(false);
    setOmcRemaining(60);
    setOmcCount(0);
    setRating(undefined);
    setNote('');
    setSavedFlash(false);

    if (!exercise) return;
    setLogMinutes(Math.max(1, Math.round((currentItem?.durationSeconds ?? exercise.durationSeconds) / 60)));
    setLogExactSource('manual');
    setLogExactSeconds(null);
    const nextBpm = exercise.bpm?.default ?? 80;
    const nextBeats = exercise.timeSignature?.beatsPerBar ?? 4;
    setBpm(nextBpm);
    setSpeedRampMaxBpm(exercise.bpm?.max ?? Math.min(220, nextBpm + 40));
    setBeatsPerBar(nextBeats);
    setBeatStates(Array.from({ length: nextBeats }, (_, i) => (i === 0 ? 'accent' : 'normal')));
    setSubdivision(exercise.subdivision ?? (exercise.tab?.stepsPerBeat ?? 2));
    setDrumPattern(exercise.drumPattern ?? 'click');
    setFretOffset(exercise.fretShift?.enabled ? exercise.fretShift.defaultOffset : 0);
    setOmcPair(exercise.omcPairs?.[0] ?? '');
  }, [exercise?.id, currentItem?.durationSeconds]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.updateConfig({
      bpm,
      beatsPerBar,
      subdivision,
      beatStates,
      drumPattern,
      drumFills,
      mixer,
      countIn,
      gapClick: { enabled: gapEnabled, playBars: gapPlayBars, muteBars: gapMuteBars },
      speedRamp: {
        enabled: speedRampEnabled,
        stepBpm: speedRampStep,
        everyBars: speedRampEveryBars,
        maxBpm: speedRampMaxBpm,
      },
      tab: exercise?.tab ?? null,
      fretOffset,
      playTabAudio,
      tuningStrings: profile.tuning.strings,
      referenceHz: profile.tuning.referenceHz,
    });
    engine.setCallbacks(
      (ev) => {
        setTick(ev);
        setMetronomeInMainLoop(!ev.isCountIn);
      },
      (nextBpm) => setBpm(nextBpm)
    );
  }, [
    bpm,
    beatsPerBar,
    subdivision,
    beatStates,
    drumPattern,
    drumFills,
    mixer,
    countIn,
    gapEnabled,
    gapPlayBars,
    gapMuteBars,
    speedRampEnabled,
    speedRampStep,
    speedRampEveryBars,
    speedRampMaxBpm,
    exercise?.tab,
    fretOffset,
    playTabAudio,
    profile.tuning,
  ]);

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
    };
  }, []);

  // Metronome auto-timer: ticks ONLY while playing AND past count-in
  useEffect(() => {
    if (!isPlaying || !metronomeInMainLoop) return;
    const id = window.setInterval(() => setMetronomeSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, metronomeInMainLoop]);

  // Timer-mode counter (for exercises with mode === 'timer')
  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setTimerModeSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    if (!omcRunning) return;
    const id = window.setInterval(() => {
      setOmcRemaining((r) => {
        if (r <= 1) {
          setOmcRunning(false);
          engineRef.current?.playGuitarPluck(880, undefined, 0.35, false, 0.9);
          return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [omcRunning]);

  const togglePlay = useCallback(() => {
    if (!exercise) return;
    if (exercise.mode === 'omc') {
      if (omcRunning) {
        setOmcRunning(false);
      } else {
        if (omcRemaining === 0) setOmcRemaining(60);
        setOmcRunning(true);
      }
      return;
    }

    if (exercise.mode === 'timer') {
      setTimerRunning((r) => !r);
      return;
    }

    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setMetronomeInMainLoop(false);
      setTick(null);
    } else {
      setMetronomeInMainLoop(false);
      engine.start();
      setIsPlaying(true);
    }
  }, [exercise, isPlaying, omcRemaining, omcRunning]);

  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2400);
    taps.push(now);
    tapTimesRef.current = taps.slice(-6);
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
      const detected = Math.round(60000 / (sum / (taps.length - 1)));
      if (detected >= 30 && detected <= 260) {
        setBpm(detected);
      }
    }
  }, []);

  const toggleQuickRecord = useCallback(async () => {
    setRecError(null);
    if (recActive) {
      mediaRecRef.current?.stop();
      setRecActive(false);
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前页面不支持麦克风（安卓局域网访问请使用 HTTPS 地址）');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      recChunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (recUrl) URL.revokeObjectURL(recUrl);
        setRecUrl(URL.createObjectURL(blob));
      };
      mediaRecRef.current = mr;
      mr.start();
      setRecSeconds(0);
      setRecActive(true);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch (err) {
      setRecError(err instanceof Error ? err.message : '无法开启录音');
    }
  }, [recActive, recUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setBpm((b) => Math.min(260, b + 5));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setBpm((b) => Math.max(30, b - 5));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setQueueIndex((i) => Math.max(0, i - 1));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setQueueIndex((i) => Math.min(queue.length - 1, i + 1));
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        void toggleQuickRecord();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queue.length, togglePlay, toggleQuickRecord]);

  const handleTabStepClick = (step: TabStep) => {
    const engine = engineRef.current;
    if (!engine) return;
    for (const n of step.notes) {
      if (n.fret === 'x' || n.technique === 'mute') {
        engine.playMutedScratch();
      } else {
        const shifted = Math.max(0, Math.min(24, n.fret + fretOffset));
        const midi = stringFretToMidi(n.string, shifted, profile.tuning.strings);
        engine.playGuitarPluck(midiToFreq(midi, profile.tuning.referenceHz), undefined, 0.5, Boolean(step.palmMute));
      }
    }
  };

  const handleChordClick = (chord: ChordDiagram) => {
    const engine = engineRef.current;
    if (!engine) return;
    const ctx = engine.ensureContext();
    let offsetSec = 0;
    chord.frets.forEach((fretVal, idx) => {
      if (fretVal === null) return;
      const stringNum = 6 - idx;
      const midi = stringFretToMidi(stringNum, fretVal, profile.tuning.strings);
      engine.playGuitarPluck(
        midiToFreq(midi, profile.tuning.referenceHz),
        ctx.currentTime + 0.01 + offsetSec,
        0.95,
        false,
        0.75
      );
      offsetSec += 0.032;
    });
  };

  const handleFretClick = (_stringNum: number, _fret: number, midi: number) => {
    engineRef.current?.playGuitarPluck(midiToFreq(midi, profile.tuning.referenceHz), undefined, 0.65);
  };

  const { allTabNotes, activeTabNotes } = useMemo(() => {
    if (!exercise?.tab) return { allTabNotes: [], activeTabNotes: [] };
    const all: { string: number; fret: number; finger?: number }[] = [];
    for (const st of exercise.tab.steps) {
      for (const n of st.notes) {
        if (typeof n.fret === 'number') {
          all.push({ string: n.string, fret: n.fret, finger: n.finger });
        }
      }
    }
    const active =
      tick?.tabStep !== null && tick?.tabStep !== undefined
        ? exercise.tab.steps.filter((s) => s.step === tick.tabStep).flatMap((s) => s.notes)
        : [];
    return { allTabNotes: all, activeTabNotes: active };
  }, [exercise?.tab, tick?.tabStep]);

  const cycleBeatState = (idx: number) => {
    setBeatStates((prev) =>
      prev.map((st, i) =>
        i === idx ? (st === 'accent' ? 'normal' : st === 'normal' ? 'mute' : 'accent') : st
      )
    );
  };

  const effectiveLogDurationSeconds =
    exercise?.mode === 'omc'
      ? logExactSeconds ?? Math.max(60, logMinutes * 60)
      : logExactSeconds ?? Math.max(60, logMinutes * 60);

  const handleSave = async () => {
    if (!exercise) return;
    setSaving(true);
    try {
      const recordedDuration = Math.max(10, Math.round(effectiveLogDurationSeconds));

      await onSaveLog({
        exerciseId: exercise.id,
        exerciseTitle: exercise.title,
        routineId: selectedRoutineId !== '__all__' ? selectedRoutineId : undefined,
        durationSeconds: recordedDuration,
        ...(exercise.mode === 'metronome' ? { bpm } : {}),
        ...(exercise.fretShift?.enabled
          ? {
              fretOffset,
              actualStartFret: Math.max(0, exercise.fretShift.baseFret + fretOffset),
            }
          : {}),
        ...(exercise.mode === 'omc'
          ? {
              omcPair: omcPair || undefined,
              omcCount,
            }
          : {}),
        ...(rating ? { rating } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setSavedFlash(true);
      setNote('');
      window.setTimeout(() => setSavedFlash(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  if (!exercise) {
    return (
      <div className="rounded-2xl border border-outline-soft bg-surface p-8 text-center text-ink-muted">
        当前课表没有练习项。你可以在「记录与同步」导入固定格式 `plan.json`。
      </div>
    );
  }

  const targetSec = currentItem.durationSeconds;

  return (
    <div className="space-y-4">
      {plan.status === 'template' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary-container/50 px-4 py-2.5 text-xs text-on-primary-container">
          <span>
            当前加载的是 <strong>示例模板</strong>（<code className="font-mono">{plan.planId}</code>），用于测试功能；正式滚动练习池可通过本地 <code className="font-mono">data/plan.json</code> 或「记录与同步」随时替换。
          </span>
        </div>
      )}

      {/* Routine tier pills */}
      <div className="flex flex-wrap items-center gap-2">
        {plan.routines.map((rt) => (
          <button
            key={rt.id}
            type="button"
            onClick={() => {
              setSelectedRoutineId(rt.id);
              setQueueIndex(0);
            }}
            className={`px-3.5 py-2 rounded-xl text-sm font-medium border transition-all ${
              selectedRoutineId === rt.id
                ? 'bg-primary text-on-primary border-primary font-semibold shadow-sm'
                : 'bg-surface text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
            }`}
          >
            {rt.label}
            <span className="ml-1.5 text-xs opacity-75 font-mono">{rt.estimatedMinutes}m</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setSelectedRoutineId('__all__');
            setQueueIndex(0);
          }}
          className={`px-3.5 py-2 rounded-xl text-sm font-medium border transition-all ${
            selectedRoutineId === '__all__'
              ? 'bg-secondary-container text-on-secondary-container border-secondary/60 font-semibold'
              : 'bg-surface text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
          }`}
        >
          全部练习 ({plan.exercises.length})
        </button>
      </div>

      {/* Exercise Queue Strip with Mini Mastery Progress */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setQueueIndex((i) => Math.max(0, i - 1))}
          disabled={queueIndex === 0}
          className="p-2 rounded-xl border border-outline-soft bg-surface text-ink-muted disabled:opacity-35 hover:border-outline hover:text-ink shrink-0"
          title="上一个练习 (←)"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex-1 flex gap-2 overflow-x-auto pb-1">
          {queue.map((item, idx) => {
            const m = masteryMap.get(item.exercise.id);
            return (
              <button
                key={`${item.exercise.id}-${idx}`}
                type="button"
                onClick={() => setQueueIndex(idx)}
                className={`shrink-0 px-3 py-2 rounded-xl border text-left transition-all min-w-[168px] ${
                  idx === queueIndex
                    ? 'bg-primary-container/70 border-primary text-on-primary-container'
                    : 'bg-surface border-outline-soft text-ink-muted hover:text-ink hover:border-outline'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[10px] text-primary font-bold">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="text-xs font-medium truncate max-w-[155px]">
                      {item.exercise.title}
                    </span>
                  </div>
                  {m?.readyToGraduate && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                  )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-ink-dim font-mono mt-1">
                  <span>
                    {CATEGORY_LABELS[item.exercise.category]} · {Math.round(item.durationSeconds / 60)}m
                  </span>
                  {m?.hasTarget && (
                    <span className={m.readyToGraduate ? 'text-success font-bold' : 'text-primary'}>
                      {m.overallPct}%
                    </span>
                  )}
                </div>
                {m?.hasTarget && (
                  <div className="mt-1.5 h-1 w-full rounded-full bg-surface-high overflow-hidden">
                    <div
                      className={`h-full rounded-full ${m.readyToGraduate ? 'bg-success' : 'bg-primary'}`}
                      style={{ width: `${m.overallPct}%` }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setQueueIndex((i) => Math.min(queue.length - 1, i + 1))}
          disabled={queueIndex >= queue.length - 1}
          className="p-2 rounded-xl border border-outline-soft bg-surface text-ink-muted disabled:opacity-35 hover:border-outline hover:text-ink shrink-0"
          title="下一个练习 (→)"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Main Active Exercise Stage */}
      <div className="rounded-2xl border border-outline-soft bg-surface p-4 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-primary-container text-on-primary-container border border-primary/30">
                {CATEGORY_LABELS[exercise.category]}
              </span>
              <span className="text-xs font-mono text-ink-dim">{exercise.id}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-ink">{exercise.title}</h2>
            {exercise.instructions && (
              <p className="text-sm text-ink-muted leading-relaxed">{exercise.instructions}</p>
            )}
            {currentItem.itemNotes && (
              <p className="text-xs text-primary">{currentItem.itemNotes}</p>
            )}
          </div>

          <div className="flex flex-col items-end gap-1.5">
            {exercise.graduationCriteria && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-tertiary-container/80 border border-tertiary/35 text-on-tertiary-container text-xs">
                <Flame className="w-3.5 h-3.5 shrink-0 text-tertiary" />
                <span>{exercise.graduationCriteria}</span>
              </div>
            )}
            {exercise.references && exercise.references.length > 0 && (
              <div className="flex flex-wrap gap-1.5 justify-end">
                {exercise.references.map((ref) => (
                  <a
                    key={ref.url}
                    href={ref.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-high hover:border-primary/50 text-xs text-primary border border-outline-soft"
                  >
                    <ExternalLink className="w-3 h-3" />
                    {ref.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Rolling Pool Mastery Progress Bar */}
        {currentMastery?.hasTarget && <MasteryProgress mastery={currentMastery} compact />}

        {/* Fret Shift Control */}
        {exercise.fretShift?.enabled && (
          <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-ink-muted">把位平移（实时同步 TAB、指板与试听音高）</div>
              <div className="text-sm font-mono font-semibold text-primary mt-0.5">
                当前起始把位：{exercise.fretShift.baseFret + fretOffset} 品
                <span className="text-ink-dim ml-2 font-normal">
                  (原把位 {exercise.fretShift.baseFret} 品，偏移 {fretOffset >= 0 ? `+${fretOffset}` : fretOffset})
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-1 max-w-xs">
              <button
                type="button"
                onClick={() =>
                  setFretOffset((v) => Math.max(exercise.fretShift!.minOffset, v - 1))
                }
                className="px-2.5 py-1 rounded-lg bg-surface-high hover:bg-outline font-mono text-xs text-ink"
              >
                -1
              </button>
              <input
                type="range"
                min={exercise.fretShift.minOffset}
                max={exercise.fretShift.maxOffset}
                value={fretOffset}
                onChange={(e) => setFretOffset(Number(e.target.value))}
                className="flex-1 accent-primary"
              />
              <button
                type="button"
                onClick={() =>
                  setFretOffset((v) => Math.min(exercise.fretShift!.maxOffset, v + 1))
                }
                className="px-2.5 py-1 rounded-lg bg-surface-high hover:bg-outline font-mono text-xs text-ink"
              >
                +1
              </button>
              <button
                type="button"
                onClick={() => setFretOffset(0)}
                className="px-2 py-1 rounded-lg border border-outline text-xs text-ink-muted hover:text-ink"
              >
                原把位
              </button>
            </div>
          </div>
        )}

        {/* TAB & Fretboard Visual Zone */}
        {exercise.tab && (
          <div className="space-y-3">
            <TabViewer
              tab={exercise.tab}
              beatsPerBar={beatsPerBar}
              fretOffset={fretOffset}
              activeStep={tick?.isCountIn ? null : tick?.tabStep ?? null}
              onStepClick={handleTabStepClick}
            />
            <FretboardDiagram
              tuningStrings={profile.tuning.strings}
              fretCount={15}
              allNotes={allTabNotes}
              activeNotes={tick?.isCountIn ? [] : activeTabNotes}
              fretOffset={fretOffset}
              onFretClick={handleFretClick}
            />
          </div>
        )}

        {/* Chord Diagrams Zone */}
        {exercise.chords && exercise.chords.length > 0 && (
          <ChordDiagrams chords={exercise.chords} onChordClick={handleChordClick} />
        )}

        {/* MODE-SPECIFIC CONTROL DECK */}
        {exercise.mode === 'metronome' && (
          <div className="rounded-xl border border-outline-soft bg-surface-elevated p-4 space-y-4">
            {tick?.isCountIn && (
              <div className="rounded-lg bg-tertiary-container border border-tertiary/50 py-2 text-center font-mono font-bold text-on-tertiary-container tracking-widest animate-pulse">
                预备拍 COUNT-IN · {tick.countInRemaining}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  className={`h-14 px-6 rounded-xl font-bold text-base flex items-center gap-2 transition-all ${
                    isPlaying
                      ? 'bg-danger text-on-primary'
                      : 'bg-primary hover:bg-primary-hover text-on-primary shadow-sm'
                  }`}
                >
                  {isPlaying ? <Square className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                  {isPlaying ? '停止' : '开始'}
                </button>

                <div className="flex items-center gap-1.5 bg-surface border border-outline-soft rounded-xl px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setBpm((b) => Math.max(30, b - 5))}
                    className="px-2 py-1 rounded bg-surface-high hover:bg-outline font-mono text-xs text-ink"
                  >
                    -5
                  </button>
                  <button
                    type="button"
                    onClick={() => setBpm((b) => Math.max(30, b - 1))}
                    className="px-2 py-1 rounded bg-surface-high hover:bg-outline font-mono text-xs text-ink"
                  >
                    -1
                  </button>
                  <div className="px-2 text-center min-w-[72px]">
                    <div className="text-2xl font-mono font-bold tabular-nums text-ink leading-none">
                      {bpm}
                    </div>
                    <div className="text-[10px] font-mono text-ink-dim">
                      BPM{exercise.bpm?.target ? ` / 目标 ${exercise.bpm.target}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBpm((b) => Math.min(260, b + 1))}
                    className="px-2 py-1 rounded bg-surface-high hover:bg-outline font-mono text-xs text-ink"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => setBpm((b) => Math.min(260, b + 5))}
                    className="px-2 py-1 rounded bg-surface-high hover:bg-outline font-mono text-xs text-ink"
                  >
                    +5
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleTapTempo}
                  className="h-14 px-3.5 rounded-xl border border-outline-soft bg-surface hover:border-primary/60 text-xs font-medium text-ink-muted hover:text-ink flex flex-col items-center justify-center gap-0.5"
                >
                  <Hand className="w-4 h-4 text-primary" />
                  <span>敲击测速</span>
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="text-right font-mono tabular-nums">
                  <div className="text-lg font-bold text-ink">
                    {formatDuration(metronomeSeconds)}
                    <span className="text-xs text-ink-dim font-normal"> / {formatDuration(targetSec)}</span>
                  </div>
                  <div className="text-[10px] text-ink-dim">
                    {tick?.isCountIn
                      ? '预备拍中（不计入时长）'
                      : tick && !tick.isCountIn
                      ? `自动跟拍计时 · Bar ${tick.bar + 1} Beat ${tick.beat + 1}`
                      : '跟拍自动计时（不含预备拍）'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMetronomeSeconds(0)}
                  className="p-2 rounded-lg border border-outline-soft text-ink-muted hover:text-ink"
                  title="重置跟拍计时"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                {beatStates.map((st, idx) => {
                  const isActiveBeat = isPlaying && !tick?.isCountIn && tick?.beat === idx;
                  return (
                    <button
                      key={`bp-${idx}`}
                      type="button"
                      onClick={() => cycleBeatState(idx)}
                      className={`w-11 h-11 rounded-xl font-mono text-xs font-bold border transition-all flex flex-col items-center justify-center ${
                        isActiveBeat
                          ? tick?.isGapMuted
                            ? 'bg-surface-high border-outline text-ink-muted scale-105'
                            : 'bg-primary border-primary text-on-primary scale-105 shadow-md'
                          : st === 'accent'
                          ? 'bg-primary-container border-primary/50 text-on-primary-container'
                          : st === 'mute'
                          ? 'bg-canvas border-outline-soft text-ink-dim line-through'
                          : 'bg-surface border-outline text-ink-muted'
                      }`}
                      title="点击切换：重音 / 普通 / 静音"
                    >
                      <span>{idx + 1}</span>
                      <span className="text-[9px] font-normal opacity-80">
                        {st === 'accent' ? '重' : st === 'mute' ? '静' : '普'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl border border-outline-soft bg-surface p-0.5">
                  {DRUM_LABELS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDrumPattern(d.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        drumPattern === d.id
                          ? 'bg-primary text-on-primary font-semibold'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>

                {drumPattern !== 'click' && drumPattern !== 'none' && (
                  <button
                    type="button"
                    onClick={() => setDrumFills((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs border ${
                      drumFills
                        ? 'bg-primary-container border-primary/50 text-on-primary-container'
                        : 'bg-surface border-outline-soft text-ink-muted'
                    }`}
                    title="每 4 小节结尾加入桶鼓过门与第 1 小节吊镲"
                  >
                    过门 {drumFills ? '开' : '关'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCountIn((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs border ${
                    countIn
                      ? 'bg-tertiary-container border-tertiary/50 text-on-tertiary-container'
                      : 'bg-surface border-outline-soft text-ink-muted'
                  }`}
                >
                  预备拍 {countIn ? '开' : '关'}
                </button>

                {exercise.tab && (
                  <button
                    type="button"
                    onClick={() => setPlayTabAudio((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border ${
                      playTabAudio
                        ? 'bg-success-container border-success/50 text-on-success-container'
                        : 'bg-surface border-outline-soft text-ink-muted'
                    }`}
                  >
                    {playTabAudio ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    示范音
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border ${
                    showAdvanced || speedRampEnabled || gapEnabled
                      ? 'bg-primary-container border-primary/50 text-on-primary-container'
                      : 'bg-surface border-outline-soft text-ink-muted'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  爬坡/静音拍
                </button>
              </div>
            </div>

            {showAdvanced && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-outline-soft text-xs">
                <div className="rounded-lg bg-surface border border-outline-soft p-3 space-y-2">
                  <label className="flex items-center justify-between font-medium text-ink">
                    <span>速度爬坡（自动提速）</span>
                    <input
                      type="checkbox"
                      checked={speedRampEnabled}
                      onChange={(e) => setSpeedRampEnabled(e.target.checked)}
                      className="accent-primary w-4 h-4"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-ink-muted">
                    <span>每</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={speedRampEveryBars}
                      onChange={(e) => setSpeedRampEveryBars(Math.max(1, Number(e.target.value)))}
                      className="w-14 px-2 py-1 rounded bg-surface-elevated border border-outline font-mono text-ink"
                    />
                    <span>小节 +</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={speedRampStep}
                      onChange={(e) => setSpeedRampStep(Math.max(1, Number(e.target.value)))}
                      className="w-14 px-2 py-1 rounded bg-surface-elevated border border-outline font-mono text-ink"
                    />
                    <span>BPM，上限</span>
                    <input
                      type="number"
                      min={40}
                      max={260}
                      value={speedRampMaxBpm}
                      onChange={(e) => setSpeedRampMaxBpm(Math.max(40, Number(e.target.value)))}
                      className="w-16 px-2 py-1 rounded bg-surface-elevated border border-outline font-mono text-ink"
                    />
                  </div>
                </div>

                <div className="rounded-lg bg-surface border border-outline-soft p-3 space-y-2">
                  <label className="flex items-center justify-between font-medium text-ink">
                    <span>静音小节（Gap Click）</span>
                    <input
                      type="checkbox"
                      checked={gapEnabled}
                      onChange={(e) => setGapEnabled(e.target.checked)}
                      className="accent-primary w-4 h-4"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-ink-muted">
                    <span>响</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={gapPlayBars}
                      onChange={(e) => setGapPlayBars(Math.max(1, Number(e.target.value)))}
                      className="w-14 px-2 py-1 rounded bg-surface-elevated border border-outline font-mono text-ink"
                    />
                    <span>小节，静音</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={gapMuteBars}
                      onChange={(e) => setGapMuteBars(Math.max(1, Number(e.target.value)))}
                      className="w-14 px-2 py-1 rounded bg-surface-elevated border border-outline font-mono text-ink"
                    />
                    <span>小节</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {exercise.mode === 'omc' && (
          <div className="rounded-xl border border-outline-soft bg-surface-elevated p-4 space-y-4">
            {exercise.omcPairs && exercise.omcPairs.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-ink-muted">测试组合：</span>
                {exercise.omcPairs.map((pair) => (
                  <button
                    key={pair}
                    type="button"
                    onClick={() => setOmcPair(pair)}
                    className={`px-3 py-1.5 rounded-lg text-sm font-mono border ${
                      omcPair === pair
                        ? 'bg-primary text-on-primary border-primary font-bold'
                        : 'bg-surface text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
                    }`}
                  >
                    {pair}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="text-4xl sm:text-5xl font-mono font-bold tabular-nums text-primary">
                  {formatDuration(omcRemaining)}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className={`h-12 px-5 rounded-xl font-bold text-sm flex items-center gap-2 ${
                      omcRunning
                        ? 'bg-danger text-on-primary'
                        : 'bg-primary hover:bg-primary-hover text-on-primary'
                    }`}
                  >
                    {omcRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                    {omcRunning ? '暂停' : '开始 60s'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOmcRunning(false);
                      setOmcRemaining(60);
                      setOmcCount(0);
                    }}
                    className="h-12 px-3 rounded-xl border border-outline-soft bg-surface text-ink-muted hover:text-ink"
                    title="重置"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted">转换次数：</span>
                <input
                  type="number"
                  min={0}
                  max={250}
                  value={omcCount}
                  onChange={(e) => setOmcCount(Math.max(0, Number(e.target.value)))}
                  className="w-20 h-12 text-center font-mono text-xl font-bold rounded-xl bg-surface border border-outline text-ink"
                />
                <button
                  type="button"
                  onClick={() => setOmcCount((c) => c + 1)}
                  className="h-12 px-4 rounded-xl bg-primary-container hover:opacity-90 font-mono text-sm font-bold text-on-primary-container"
                >
                  +1
                </button>
              </div>
            </div>
          </div>
        )}

        {exercise.mode === 'timer' && (
          <div className="rounded-xl border border-outline-soft bg-surface-elevated p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Timer className="w-6 h-6 text-primary" />
              <div className="text-3xl font-mono font-bold tabular-nums text-ink">
                {formatDuration(timerModeSeconds)}
                <span className="text-sm text-ink-dim font-normal"> / {formatDuration(targetSec)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                className={`h-11 px-5 rounded-xl font-bold text-sm flex items-center gap-2 ${
                  timerRunning ? 'bg-danger text-on-primary' : 'bg-primary text-on-primary'
                }`}
              >
                {timerRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                {timerRunning ? '暂停' : '开始计时'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimerRunning(false);
                  setTimerModeSeconds(0);
                }}
                className="h-11 px-3 rounded-xl border border-outline-soft bg-surface text-ink-muted"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Inline Quick Record Bar */}
        <div className="rounded-xl border border-outline-soft bg-surface-elevated px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void toggleQuickRecord()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                recActive
                  ? 'bg-danger text-on-primary animate-pulse'
                  : 'bg-surface-high hover:bg-outline text-ink'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {recActive ? `停止录音 (${recSeconds}s)` : '速录回听 (R)'}
            </button>
            {recError && <span className="text-xs text-danger">{recError}</span>}
          </div>
          {recUrl && <audio src={recUrl} controls className="h-8 max-w-full sm:w-72" />}
        </div>

        {/* Fast Objective Log Bar (with explicit editable real practice duration) */}
        <div className="rounded-xl border border-outline-soft bg-surface-high/60 p-3.5 space-y-3">
          {/* Row 1: Editable Actual Duration + Live Save Preview */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-ink-muted font-medium">实际练琴时长：</span>
              <button
                type="button"
                onClick={() => {
                  setLogExactSource('manual');
                  setLogExactSeconds(null);
                  setLogMinutes((m) => Math.max(1, m - 1));
                }}
                className="w-7 h-7 rounded-lg bg-surface-elevated border border-outline font-mono text-ink hover:border-primary"
              >
                -
              </button>
              <input
                type="number"
                min={1}
                max={240}
                value={logExactSeconds !== null ? Math.max(1, Math.round(logExactSeconds / 60)) : logMinutes}
                onChange={(e) => {
                  setLogExactSource('manual');
                  setLogExactSeconds(null);
                  setLogMinutes(Math.max(1, Math.min(240, Number(e.target.value) || 1)));
                }}
                className="w-14 h-7 text-center rounded-lg bg-surface-elevated border border-outline font-mono font-bold text-ink"
              />
              <span className="text-ink-muted">分钟</span>
              <button
                type="button"
                onClick={() => {
                  setLogExactSource('manual');
                  setLogExactSeconds(null);
                  setLogMinutes((m) => Math.min(240, m + 1));
                }}
                className="w-7 h-7 rounded-lg bg-surface-elevated border border-outline font-mono text-ink hover:border-primary"
              >
                +
              </button>

              <div className="flex items-center gap-1 ml-1">
                {[5, 10, 15, 20].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setLogExactSource('manual');
                      setLogExactSeconds(null);
                      setLogMinutes(m);
                    }}
                    className={`px-2 py-1 rounded-lg font-mono text-[11px] border ${
                      logExactSource === 'manual' && logMinutes === m
                        ? 'bg-primary-container border-primary text-on-primary-container font-semibold'
                        : 'bg-surface-elevated border-outline-soft text-ink-muted hover:text-ink'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>

              {(metronomeSeconds >= 10 || timerModeSeconds >= 10) && (
                <button
                  type="button"
                  onClick={() => {
                    const sec = exercise.mode === 'timer' ? timerModeSeconds : metronomeSeconds;
                    setLogExactSource('metronome');
                    setLogExactSeconds(sec);
                    setLogMinutes(Math.max(1, Math.round(sec / 60)));
                  }}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border ${
                    logExactSource === 'metronome'
                      ? 'bg-primary-container border-primary text-on-primary-container font-semibold'
                      : 'bg-surface-elevated border-outline text-primary hover:border-primary'
                  }`}
                  title="采用节拍器跟拍自动累计时长（不含预备拍）"
                >
                  用跟拍 ({formatDuration(exercise.mode === 'timer' ? timerModeSeconds : metronomeSeconds)})
                </button>
              )}

              {stopwatchSeconds >= 10 && (
                <button
                  type="button"
                  onClick={() => {
                    setLogExactSource('stopwatch');
                    setLogExactSeconds(stopwatchSeconds);
                    setLogMinutes(Math.max(1, Math.round(stopwatchSeconds / 60)));
                  }}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border ${
                    logExactSource === 'stopwatch'
                      ? 'bg-tertiary-container border-tertiary text-on-tertiary-container font-semibold'
                      : 'bg-surface-elevated border-outline text-tertiary hover:border-tertiary'
                  }`}
                  title="采用右下角悬浮独立秒表的时长"
                >
                  用悬浮秒表 ({formatDuration(stopwatchSeconds)})
                </button>
              )}
            </div>

            <div className="font-mono text-[11px] text-ink-dim">
              将写入：{logExactSeconds !== null ? formatDuration(logExactSeconds) : `${logMinutes} 分钟`}
              {exercise.mode === 'metronome' ? ` · ${bpm} BPM` : ''}
              {exercise.fretShift?.enabled ? ` · ${exercise.fretShift.baseFret + fretOffset}品` : ''}
              {exercise.mode === 'omc' ? ` · ${omcPair || 'OMC'} ${omcCount}次` : ''}
            </div>
          </div>

          {/* Row 2: Rating + Note + Save */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1">
              <span className="text-xs text-ink-muted mr-1">手感</span>
              {([1, 2, 3, 4, 5] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRating(rating === r ? undefined : r)}
                  className={`w-7 h-7 rounded-lg font-mono text-xs font-bold border transition-colors ${
                    rating === r
                      ? 'bg-primary border-primary text-on-primary'
                      : 'bg-surface-elevated border-outline text-ink-muted hover:text-ink'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="一句话备注（可选，如：7品很稳 / 换把略慢）"
              className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-surface-elevated border border-outline-soft text-sm text-ink placeholder:text-ink-dim focus:outline-none focus:border-primary"
            />

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="px-4 py-2 rounded-xl bg-success hover:opacity-90 disabled:opacity-50 text-on-primary font-bold text-sm inline-flex items-center gap-1.5 transition-opacity"
            >
              <CheckCircle2 className="w-4 h-4" />
              {savedFlash ? '已记录' : saving ? '保存中...' : '记录本次练习'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
