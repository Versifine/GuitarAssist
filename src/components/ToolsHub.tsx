import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  Grid,
  Hand,
  Mic,
  MicOff,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Timer,
  Trash2,
} from 'lucide-react';
import type { LogEntry, Profile } from '../types';
import {
  AudioMixerSettings,
  BeatState,
  DrumPattern,
  EngineTickEvent,
  GuitarAudioEngine,
} from '../lib/audioEngine';
import { MicTuner, TunerReading } from '../lib/tuner';
import {
  formatDuration,
  midiToFreq,
  NOTE_NAMES,
  noteNameToMidi,
  OVERLAY_PRESETS,
  TUNING_PRESETS,
} from '../lib/music';
import { FretboardDiagram } from './FretboardDiagram';

interface ToolsHubProps {
  profile: Profile;
  mixer: AudioMixerSettings;
  onSaveLog: (
    payload: Omit<LogEntry, 'id' | 'timestamp' | 'date'> & { date?: string }
  ) => Promise<void>;
}

type ToolTab = 'metronome' | 'tuner' | 'recorder' | 'omc' | 'fretboard';

interface RecordingTake {
  id: string;
  createdAt: string;
  durationSec: number;
  url: string;
}

export function ToolsHub({ profile, mixer, onSaveLog }: ToolsHubProps) {
  const [activeTool, setActiveTool] = useState<ToolTab>('metronome');

  const engineRef = useRef<GuitarAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new GuitarAudioEngine();
  }

  // ---- 1. Metronome & Drums ----
  const [mPlaying, setMPlaying] = useState(false);
  const [mBpm, setMBpm] = useState(90);
  const [mBeats, setMBeats] = useState(4);
  const [mSub, setMSub] = useState<1 | 2 | 3 | 4>(2);
  const [mDrum, setMDrum] = useState<DrumPattern>('click');
  const [mFills, setMFills] = useState(true);
  const [mBeatStates, setMBeatStates] = useState<BeatState[]>(['accent', 'normal', 'normal', 'normal']);
  const [mCountIn, setMCountIn] = useState(false);
  const [mGapEnabled, setMGapEnabled] = useState(false);
  const [mGapPlay, setMGapPlay] = useState(3);
  const [mGapMute, setMGapMute] = useState(1);
  const [mRampEnabled, setMRampEnabled] = useState(false);
  const [mRampStep, setMRampStep] = useState(4);
  const [mRampEvery, setMRampEvery] = useState(4);
  const [mRampMax, setMRampMax] = useState(160);
  const [mTick, setMTick] = useState<EngineTickEvent | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  useEffect(() => {
    setMBeatStates((prev) =>
      Array.from({ length: mBeats }, (_, i) => prev[i] ?? (i === 0 ? 'accent' : 'normal'))
    );
  }, [mBeats]);

  useEffect(() => {
    engineRef.current?.updateConfig({
      bpm: mBpm,
      beatsPerBar: mBeats,
      subdivision: mSub,
      beatStates: mBeatStates,
      drumPattern: mDrum,
      drumFills: mFills,
      mixer,
      countIn: mCountIn,
      gapClick: { enabled: mGapEnabled, playBars: mGapPlay, muteBars: mGapMute },
      speedRamp: { enabled: mRampEnabled, stepBpm: mRampStep, everyBars: mRampEvery, maxBpm: mRampMax },
      tab: null,
      tuningStrings: profile.tuning.strings,
      referenceHz: profile.tuning.referenceHz,
    });
    engineRef.current?.setCallbacks(
      (ev) => setMTick(ev),
      (nextBpm) => setMBpm(nextBpm)
    );
  }, [
    mBpm,
    mBeats,
    mSub,
    mBeatStates,
    mDrum,
    mFills,
    mixer,
    mCountIn,
    mGapEnabled,
    mGapPlay,
    mGapMute,
    mRampEnabled,
    mRampStep,
    mRampEvery,
    mRampMax,
    profile.tuning,
  ]);

  // ---- 2. Mic Tuner ----
  const tunerRef = useRef<MicTuner | null>(null);
  if (!tunerRef.current) tunerRef.current = new MicTuner();
  const [tunerRunning, setTunerRunning] = useState(false);
  const [tunerError, setTunerError] = useState<string | null>(null);
  const [tunerGain, setTunerGain] = useState(3.5);
  const [tunerPresetIdx, setTunerPresetIdx] = useState(0);
  const [tunerReading, setTunerReading] = useState<TunerReading | null>(null);
  const [tunerRms, setTunerRms] = useState(0);

  const activeTuning = TUNING_PRESETS[tunerPresetIdx] || profile.tuning;

  const toggleTuner = async () => {
    setTunerError(null);
    if (tunerRunning) {
      tunerRef.current?.stop();
      setTunerRunning(false);
      setTunerReading(null);
      setTunerRms(0);
      return;
    }
    try {
      await tunerRef.current!.start(
        (reading, rms) => {
          setTunerReading(reading);
          setTunerRms(rms);
        },
        { gain: tunerGain, referenceHz: activeTuning.referenceHz }
      );
      setTunerRunning(true);
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : '麦克风启动失败');
    }
  };

  useEffect(() => {
    tunerRef.current?.setGain(tunerGain);
  }, [tunerGain]);

  // ---- 3. Quick Recorder ----
  const [recRunning, setRecRunning] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [recGain, setRecGain] = useState(2.5);
  const [recError, setRecError] = useState<string | null>(null);
  const [takes, setTakes] = useState<RecordingTake[]>([]);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopTake, setLoopTake] = useState(false);
  const recStateRef = useRef<{
    mr: MediaRecorder | null;
    stream: MediaStream | null;
    ctx: AudioContext | null;
    timer: number | null;
    chunks: Blob[];
    startMs: number;
  }>({ mr: null, stream: null, ctx: null, timer: null, chunks: [], startMs: 0 });
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  useEffect(() => {
    for (const el of Object.values(audioRefs.current)) {
      if (el) {
        el.playbackRate = playbackRate;
        el.loop = loopTake;
      }
    }
  }, [playbackRate, loopTake, takes]);

  const toggleRecorder = async () => {
    setRecError(null);
    const st = recStateRef.current;
    if (recRunning) {
      st.mr?.stop();
      if (st.timer) window.clearInterval(st.timer);
      setRecRunning(false);
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前页面不支持麦克风（安卓局域网访问请使用 HTTPS 地址）');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const gainNode = ctx.createGain();
      gainNode.gain.value = recGain;
      const dest = ctx.createMediaStreamDestination();
      src.connect(gainNode);
      gainNode.connect(dest);

      const mr = new MediaRecorder(dest.stream);
      st.chunks = [];
      st.stream = stream;
      st.ctx = ctx;
      st.mr = mr;
      st.startMs = Date.now();

      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) st.chunks.push(ev.data);
      };
      mr.onstop = () => {
        const dur = Math.max(1, Math.round((Date.now() - st.startMs) / 1000));
        const blob = new Blob(st.chunks, { type: mr.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setTakes((prev) => [
          { id: `take-${Date.now()}`, createdAt: new Date().toLocaleTimeString(), durationSec: dur, url },
          ...prev,
        ]);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
      };

      mr.start();
      setRecElapsed(0);
      setRecRunning(true);
      st.timer = window.setInterval(() => setRecElapsed((s) => s + 1), 1000);
    } catch (err) {
      setRecError(err instanceof Error ? err.message : '录音启动失败');
    }
  };

  // ---- 4. Standalone OMC Timer ----
  const [omcDuration, setOmcDuration] = useState(60);
  const [omcRemaining, setOmcRemaining] = useState(60);
  const [omcRunning, setOmcRunning] = useState(false);
  const [omcPairLabel, setOmcPairLabel] = useState('D ↔ A');
  const [omcCount, setOmcCount] = useState(0);
  const [omcSaved, setOmcSaved] = useState(false);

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

  // ---- 5. Fretboard Explorer ----
  const [fbRootPc, setFbRootPc] = useState<number>(9);
  const [fbOverlayId, setFbOverlayId] = useState<string>('power');
  const [fbShowAllNames, setFbShowAllNames] = useState(false);
  const [fbLastNote, setFbLastNote] = useState<{
    string: number;
    fret: number;
    fullName: string;
    freq: number;
  } | null>(null);

  const activeOverlay = OVERLAY_PRESETS.find((o) => o.id === fbOverlayId) || OVERLAY_PRESETS[0];

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      tunerRef.current?.stop();
      recStateRef.current.mr?.stop();
      if (recStateRef.current.timer) window.clearInterval(recStateRef.current.timer);
    };
  }, []);

  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2400);
    taps.push(now);
    tapTimesRef.current = taps.slice(-6);
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
      const detected = Math.round(60000 / (sum / (taps.length - 1)));
      if (detected >= 30 && detected <= 260) setMBpm(detected);
    }
  };

  const handleSaveStandaloneOmc = async () => {
    await onSaveLog({
      exerciseId: 'standalone-omc',
      exerciseTitle: `独立 OMC 转换 (${omcPairLabel || '自定义'})`,
      durationSeconds: Math.max(10, omcDuration),
      omcPair: omcPairLabel || undefined,
      omcCount,
    });
    setOmcSaved(true);
    window.setTimeout(() => setOmcSaved(false), 2400);
  };

  const toolTabs: { id: ToolTab; label: string; icon: typeof Activity }[] = [
    { id: 'metronome', label: '节拍 / 鼓机', icon: Activity },
    { id: 'tuner', label: '调音器', icon: Mic },
    { id: 'recorder', label: '速录回放', icon: Repeat },
    { id: 'omc', label: 'OMC 计次', icon: Timer },
    { id: 'fretboard', label: '指板速查', icon: Grid },
  ];

  const clampedCents = tunerReading ? Math.max(-50, Math.min(50, tunerReading.cents)) : 0;
  const needlePct = 50 + clampedCents;
  const isInTune = tunerReading !== null && Math.abs(tunerReading.cents) <= 5;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {toolTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTool(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium border transition-all ${
                activeTool === t.id
                  ? 'bg-primary text-on-primary border-primary font-semibold'
                  : 'bg-surface text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. METRONOME & DRUMS */}
      {activeTool === 'metronome' && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-5 space-y-5">
          {mTick?.isCountIn && (
            <div className="rounded-xl bg-tertiary-container border border-tertiary/50 py-2 text-center font-mono font-bold text-on-tertiary-container">
              预备拍 · {mTick.countInRemaining}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (mPlaying) {
                    engineRef.current?.stop();
                    setMPlaying(false);
                    setMTick(null);
                  } else {
                    engineRef.current?.start();
                    setMPlaying(true);
                  }
                }}
                className={`h-16 px-7 rounded-2xl font-bold text-base flex items-center gap-2 ${
                  mPlaying
                    ? 'bg-danger text-on-primary'
                    : 'bg-primary hover:bg-primary-hover text-on-primary'
                }`}
              >
                {mPlaying ? <Square className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                {mPlaying ? '停止' : '启动'}
              </button>

              <button
                type="button"
                onClick={handleTapTempo}
                className="h-16 px-4 rounded-2xl border border-outline-soft bg-surface-elevated hover:border-primary/60 text-xs text-ink-muted hover:text-ink flex flex-col items-center justify-center gap-1"
              >
                <Hand className="w-4 h-4 text-primary" />
                敲击测速
              </button>
            </div>

            <div className="flex items-center gap-2">
              {[-5, -1].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setMBpm((b) => Math.max(30, b + d))}
                  className="px-3 py-2 rounded-xl bg-surface-high hover:bg-outline font-mono text-sm text-ink"
                >
                  {d}
                </button>
              ))}
              <div className="text-center min-w-[96px]">
                <div className="text-4xl font-mono font-bold tabular-nums text-primary leading-none">
                  {mBpm}
                </div>
                <div className="text-[11px] font-mono text-ink-dim mt-1">BPM</div>
              </div>
              {[1, 5].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setMBpm((b) => Math.min(260, b + d))}
                  className="px-3 py-2 rounded-xl bg-surface-high hover:bg-outline font-mono text-sm text-ink"
                >
                  +{d}
                </button>
              ))}
            </div>
          </div>

          <input
            type="range"
            min={30}
            max={240}
            value={mBpm}
            onChange={(e) => setMBpm(Number(e.target.value))}
            className="w-full accent-primary"
          />

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>点击每一拍切换：重音 / 普通 / 静音（可做切分与急停训练）</span>
              {mTick && !mTick.isCountIn && (
                <span className="font-mono text-ink-dim">
                  Bar {mTick.bar + 1} {mTick.isGapMuted ? '(静音小节)' : ''}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {mBeatStates.map((st, idx) => {
                const active = mPlaying && !mTick?.isCountIn && mTick?.beat === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      setMBeatStates((prev) =>
                        prev.map((x, i) =>
                          i === idx ? (x === 'accent' ? 'normal' : x === 'normal' ? 'mute' : 'accent') : x
                        )
                      )
                    }
                    className={`flex-1 min-w-[56px] h-14 rounded-xl font-mono border transition-all flex flex-col items-center justify-center ${
                      active
                        ? mTick?.isGapMuted
                          ? 'bg-surface-high border-outline text-ink-muted'
                          : 'bg-primary border-primary text-on-primary font-bold shadow-md'
                        : st === 'accent'
                        ? 'bg-primary-container border-primary/50 text-on-primary-container'
                        : st === 'mute'
                        ? 'bg-canvas border-outline-soft text-ink-dim line-through'
                        : 'bg-surface-elevated border-outline-soft text-ink-muted'
                    }`}
                  >
                    <span className="text-base font-bold">{idx + 1}</span>
                    <span className="text-[10px]">{st === 'accent' ? '重音' : st === 'mute' ? '静音' : '普通'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 space-y-2">
              <div className="flex items-center justify-between text-ink-muted">
                <span>音色 / 鼓型</span>
                {mDrum !== 'click' && (
                  <label className="inline-flex items-center gap-1 text-[11px] text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mFills}
                      onChange={(e) => setMFills(e.target.checked)}
                      className="accent-primary"
                    />
                    4小节过门
                  </label>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['click', '木鱼节拍'],
                    ['rock-8', '8-Beat 摇滚'],
                    ['jrock-16', '16-Beat 日摇'],
                    ['math-groove', '数摇切分'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMDrum(id)}
                    className={`py-1.5 rounded-lg border ${
                      mDrum === id
                        ? 'bg-primary text-on-primary border-primary font-semibold'
                        : 'bg-surface text-ink-muted border-outline-soft'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 space-y-2">
              <div className="flex items-center justify-between text-ink-muted">
                <span>每小节拍数</span>
                <span className="font-mono text-[10px] text-ink-dim">
                  {mBeats === 5 ? '3+2' : mBeats === 6 ? '3+3' : mBeats === 7 ? '4+3' : `${mBeats}/4`}
                </span>
              </div>
              <div className="flex gap-1.5">
                {[3, 4, 5, 6, 7].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setMBeats(n)}
                    className={`flex-1 py-1.5 rounded-lg font-mono border ${
                      mBeats === n
                        ? 'bg-primary text-on-primary border-primary font-semibold'
                        : 'bg-surface text-ink-muted border-outline-soft'
                    }`}
                  >
                    {n}/4
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 space-y-2">
              <div className="text-ink-muted">音符细分 & 预备拍</div>
              <div className="flex gap-1.5">
                {([1, 2, 3, 4] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setMSub(s)}
                    className={`flex-1 py-1.5 rounded-lg font-mono border ${
                      mSub === s
                        ? 'bg-primary text-on-primary border-primary font-semibold'
                        : 'bg-surface text-ink-muted border-outline-soft'
                    }`}
                  >
                    {s === 1 ? '4分' : s === 2 ? '8分' : s === 3 ? '三连' : '16分'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setMCountIn((v) => !v)}
                  className={`px-2 py-1.5 rounded-lg border ${
                    mCountIn
                      ? 'bg-tertiary-container border-tertiary text-on-tertiary-container'
                      : 'bg-surface border-outline-soft text-ink-dim'
                  }`}
                >
                  预备
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3.5 space-y-2">
              <label className="flex items-center justify-between font-medium text-ink">
                <span>速度爬坡（Speed Trainer）</span>
                <input
                  type="checkbox"
                  checked={mRampEnabled}
                  onChange={(e) => setMRampEnabled(e.target.checked)}
                  className="accent-primary w-4 h-4"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2 text-ink-muted">
                每
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={mRampEvery}
                  onChange={(e) => setMRampEvery(Math.max(1, Number(e.target.value)))}
                  className="w-14 px-2 py-1 rounded bg-surface border border-outline font-mono text-ink"
                />
                小节 +
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={mRampStep}
                  onChange={(e) => setMRampStep(Math.max(1, Number(e.target.value)))}
                  className="w-14 px-2 py-1 rounded bg-surface border border-outline font-mono text-ink"
                />
                BPM，上限
                <input
                  type="number"
                  min={40}
                  max={260}
                  value={mRampMax}
                  onChange={(e) => setMRampMax(Math.max(40, Number(e.target.value)))}
                  className="w-16 px-2 py-1 rounded bg-surface border border-outline font-mono text-ink"
                />
              </div>
            </div>

            <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3.5 space-y-2">
              <label className="flex items-center justify-between font-medium text-ink">
                <span>静音小节（Gap Click）</span>
                <input
                  type="checkbox"
                  checked={mGapEnabled}
                  onChange={(e) => setMGapEnabled(e.target.checked)}
                  className="accent-primary w-4 h-4"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2 text-ink-muted">
                响
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={mGapPlay}
                  onChange={(e) => setMGapPlay(Math.max(1, Number(e.target.value)))}
                  className="w-14 px-2 py-1 rounded bg-surface border border-outline font-mono text-ink"
                />
                小节，静音
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={mGapMute}
                  onChange={(e) => setMGapMute(Math.max(1, Number(e.target.value)))}
                  className="w-14 px-2 py-1 rounded bg-surface border border-outline font-mono text-ink"
                />
                小节
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. MIC TUNER */}
      {activeTool === 'tuner' && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {TUNING_PRESETS.map((preset, idx) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => setTunerPresetIdx(idx)}
                  className={`px-3 py-1.5 rounded-xl text-xs border ${
                    tunerPresetIdx === idx
                      ? 'bg-primary text-on-primary border-primary font-semibold'
                      : 'bg-surface-elevated text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
                  }`}
                >
                  {preset.name}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void toggleTuner()}
              className={`px-5 py-2.5 rounded-xl font-bold text-sm inline-flex items-center gap-2 ${
                tunerRunning
                  ? 'bg-danger text-on-primary'
                  : 'bg-primary hover:bg-primary-hover text-on-primary'
              }`}
            >
              {tunerRunning ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {tunerRunning ? '停止收音' : '开启麦克风调音'}
            </button>
          </div>

          {tunerError && (
            <div className="rounded-xl border border-danger/40 bg-danger-container/60 px-4 py-3 text-sm text-on-danger-container">
              {tunerError}
            </div>
          )}

          <div className="rounded-2xl border border-outline-soft bg-surface-elevated p-6 text-center space-y-4">
            <div
              className={`text-6xl font-mono font-extrabold tracking-tight ${
                !tunerReading
                  ? 'text-ink-dim'
                  : isInTune
                  ? 'text-success'
                  : 'text-primary'
              }`}
            >
              {tunerReading ? tunerReading.fullName : '--'}
            </div>

            <div className="text-sm font-mono text-ink-muted tabular-nums">
              {tunerReading
                ? `${tunerReading.frequency.toFixed(1)} Hz · 偏差 ${tunerReading.cents >= 0 ? '+' : ''}${tunerReading.cents} cents`
                : tunerRunning
                ? '拨响单根琴弦...'
                : `基准 A4 = ${activeTuning.referenceHz} Hz`}
            </div>

            <div className="max-w-md mx-auto space-y-1.5">
              <div className="relative h-5 rounded-full bg-surface-high border border-outline-soft overflow-hidden">
                <div className="absolute left-1/2 -translate-x-1/2 inset-y-0 w-10 bg-success-container/70 border-x border-success/40" />
                <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-success/70" />
                {tunerReading && (
                  <div
                    className={`absolute top-1 bottom-1 w-2.5 -ml-1.25 rounded-full transition-all duration-75 ${
                      isInTune ? 'bg-success shadow-md' : 'bg-primary'
                    }`}
                    style={{ left: `${needlePct}%` }}
                  />
                )}
              </div>
              <div className="flex justify-between text-[10px] font-mono text-ink-dim">
                <span>-50 偏低 (♭)</span>
                <span>准</span>
                <span>偏高 (♯) +50</span>
              </div>
            </div>

            <div className="max-w-md mx-auto pt-2 flex items-center gap-3 text-xs text-ink-muted">
              <span className="shrink-0">麦克风增益</span>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={tunerGain}
                onChange={(e) => setTunerGain(Number(e.target.value))}
                className="flex-1 accent-primary"
              />
              <span className="font-mono w-10 text-right">{tunerGain.toFixed(1)}x</span>
              <div className="w-20 h-2 rounded-full bg-surface-high overflow-hidden">
                <div
                  className="h-full bg-success transition-all duration-75"
                  style={{ width: `${Math.min(100, Math.round(tunerRms * 450))}%` }}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs text-ink-muted">标准弦位参考（点击任意琴弦可播放标准音）</div>
            <div className="grid grid-cols-6 gap-2">
              {activeTuning.strings.map((noteStr, idx) => {
                const stringNum = 6 - idx;
                const midi = noteNameToMidi(noteStr);
                const freq = midiToFreq(midi, activeTuning.referenceHz);
                const isMatched = tunerReading?.fullName === noteStr;
                return (
                  <button
                    key={`${stringNum}-${noteStr}`}
                    type="button"
                    onClick={() => engineRef.current?.playGuitarPluck(freq, undefined, 1.3, false, 0.9)}
                    className={`py-3 rounded-xl border text-center transition-all ${
                      isMatched
                        ? 'bg-success-container border-success text-on-success-container'
                        : 'bg-surface-elevated border-outline-soft hover:border-primary/60 text-ink'
                    }`}
                  >
                    <div className="text-[10px] font-mono text-ink-dim">{stringNum}弦</div>
                    <div className="text-lg font-mono font-bold">{noteStr}</div>
                    <div className="text-[10px] font-mono text-ink-dim">{freq.toFixed(0)}Hz</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 3. QUICK RECORDER */}
      {activeTool === 'recorder' && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void toggleRecorder()}
                className={`h-13 px-6 rounded-xl font-bold text-sm inline-flex items-center gap-2 ${
                  recRunning
                    ? 'bg-danger text-on-primary animate-pulse'
                    : 'bg-primary hover:bg-primary-hover text-on-primary'
                }`}
              >
                {recRunning ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                {recRunning ? `停止录音 (${formatDuration(recElapsed)})` : '开始录音'}
              </button>

              <div className="flex items-center gap-2 text-xs text-ink-muted bg-surface-elevated border border-outline-soft rounded-xl px-3 py-2">
                <span>收音增益</span>
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={0.5}
                  value={recGain}
                  onChange={(e) => setRecGain(Number(e.target.value))}
                  className="w-24 accent-primary"
                />
                <span className="font-mono text-ink">{recGain.toFixed(1)}x</span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-ink-muted">回放倍速：</span>
              {[0.5, 0.75, 1].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  className={`px-2.5 py-1.5 rounded-lg font-mono border ${
                    playbackRate === rate
                      ? 'bg-primary text-on-primary border-primary font-bold'
                      : 'bg-surface-elevated text-ink-muted border-outline-soft'
                  }`}
                >
                  {rate}x
                </button>
              ))}
              <button
                type="button"
                onClick={() => setLoopTake((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1 ${
                  loopTake
                    ? 'bg-tertiary-container border-tertiary text-on-tertiary-container'
                    : 'bg-surface-elevated border-outline-soft text-ink-muted'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                循环
              </button>
            </div>
          </div>

          {recError && (
            <div className="rounded-xl border border-danger/40 bg-danger-container/60 px-4 py-3 text-sm text-on-danger-container">
              {recError}
            </div>
          )}

          {takes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-outline py-10 text-center text-sm text-ink-dim">
              暂无录音片段。点击「开始录音」录一段后可直接在下方慢速/循环回听。
            </div>
          ) : (
            <div className="space-y-2.5">
              {takes.map((take, idx) => (
                <div
                  key={take.id}
                  className="rounded-xl border border-outline-soft bg-surface-elevated p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="text-xs font-mono text-ink-muted">
                    <span className="text-primary font-bold mr-2">Take #{takes.length - idx}</span>
                    <span>{take.createdAt}</span>
                    <span className="ml-2 text-ink-dim">({take.durationSec}s)</span>
                  </div>
                  <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
                    <audio
                      ref={(el) => {
                        audioRefs.current[take.id] = el;
                      }}
                      src={take.url}
                      controls
                      className="h-9 flex-1"
                    />
                    <a
                      href={take.url}
                      download={`${take.id}.webm`}
                      className="p-2 rounded-lg border border-outline-soft text-ink-muted hover:text-ink"
                      title="下载音频"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        URL.revokeObjectURL(take.url);
                        setTakes((prev) => prev.filter((t) => t.id !== take.id));
                      }}
                      className="p-2 rounded-lg border border-outline-soft text-ink-muted hover:text-danger"
                      title="删除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. STANDALONE OMC / TIMER */}
      {activeTool === 'omc' && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-ink-muted">测试项目 / 和弦组合</label>
              <input
                type="text"
                value={omcPairLabel}
                onChange={(e) => setOmcPairLabel(e.target.value)}
                placeholder="例如：D ↔ A 或 A5 ↔ G5"
                className="w-full px-3 py-2 rounded-xl bg-surface-elevated border border-outline-soft text-sm font-mono text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-ink-muted">倒计时秒数</label>
              <div className="flex gap-2">
                {[30, 60, 120].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      setOmcRunning(false);
                      setOmcDuration(sec);
                      setOmcRemaining(sec);
                    }}
                    className={`flex-1 py-2 rounded-xl font-mono text-xs border ${
                      omcDuration === sec
                        ? 'bg-primary text-on-primary border-primary font-bold'
                        : 'bg-surface-elevated text-ink-muted border-outline-soft'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-outline-soft bg-surface-elevated p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="text-5xl font-mono font-extrabold tabular-nums text-primary">
                {formatDuration(omcRemaining)}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (omcRemaining === 0) setOmcRemaining(omcDuration);
                    setOmcRunning((r) => !r);
                  }}
                  className={`h-12 px-5 rounded-xl font-bold text-sm inline-flex items-center gap-2 ${
                    omcRunning ? 'bg-danger text-on-primary' : 'bg-primary text-on-primary'
                  }`}
                >
                  {omcRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                  {omcRunning ? '暂停' : '开始'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOmcRunning(false);
                    setOmcRemaining(omcDuration);
                    setOmcCount(0);
                  }}
                  className="h-12 px-3 rounded-xl border border-outline-soft bg-surface text-ink-muted"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={300}
                value={omcCount}
                onChange={(e) => setOmcCount(Math.max(0, Number(e.target.value)))}
                className="w-20 h-12 text-center font-mono text-xl font-bold rounded-xl bg-surface border border-outline text-ink"
              />
              <button
                type="button"
                onClick={() => setOmcCount((c) => c + 1)}
                className="h-12 px-4 rounded-xl bg-primary-container hover:opacity-90 font-mono font-bold text-on-primary-container"
              >
                +1
              </button>
              <button
                type="button"
                onClick={() => void handleSaveStandaloneOmc()}
                className="h-12 px-4 rounded-xl bg-success hover:opacity-90 text-on-primary font-bold text-sm inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                {omcSaved ? '已存入记录' : '保存成绩'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. FRETBOARD EXPLORER */}
      {activeTool === 'fretboard' && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <div className="text-xs text-ink-muted">选择根音（高亮显示，点击任意品发声）</div>
              <div className="flex flex-wrap gap-1.5">
                {NOTE_NAMES.map((name, idx) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setFbRootPc(idx)}
                    className={`w-9 h-8 rounded-lg font-mono text-xs font-bold border ${
                      fbRootPc === idx
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-elevated text-ink-muted border-outline-soft hover:border-outline hover:text-ink'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-ink bg-surface-elevated border border-outline-soft px-3 py-2 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={fbShowAllNames}
                  onChange={(e) => setFbShowAllNames(e.target.checked)}
                  className="accent-primary"
                />
                显示全指板音名
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {OVERLAY_PRESETS.map((ov) => (
              <button
                key={ov.id}
                type="button"
                onClick={() => setFbOverlayId(ov.id)}
                className={`px-3 py-1.5 rounded-xl text-xs border ${
                  fbOverlayId === ov.id
                    ? 'bg-tertiary-container border-tertiary text-on-tertiary-container font-semibold'
                    : 'bg-surface-elevated border-outline-soft text-ink-muted hover:text-ink'
                }`}
              >
                {ov.label}
              </button>
            ))}
          </div>

          <FretboardDiagram
            tuningStrings={profile.tuning.strings}
            fretCount={15}
            explorerMode
            rootPitchClass={fbRootPc}
            overlayIntervals={activeOverlay.intervals}
            showNoteNames={fbShowAllNames}
            lastClicked={fbLastNote ? { string: fbLastNote.string, fret: fbLastNote.fret } : null}
            onFretClick={(stringNum, fret, midi, fullName) => {
              const freq = midiToFreq(midi, profile.tuning.referenceHz);
              engineRef.current?.playGuitarPluck(freq, undefined, 0.9, false, 0.85);
              setFbLastNote({ string: stringNum, fret, fullName, freq });
            }}
          />

          <div className="flex flex-wrap items-center justify-between text-xs font-mono text-ink-muted px-1">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-primary inline-block" /> 根音 ({NOTE_NAMES[fbRootPc]})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-tertiary-container border border-tertiary inline-block" /> 结构音
              </span>
            </div>
            <div>
              {fbLastNote
                ? `最后点击：${fbLastNote.string}弦 ${fbLastNote.fret}品 · ${fbLastNote.fullName} (${fbLastNote.freq.toFixed(1)} Hz)`
                : '点击指板任意位置即可听音并查看音名'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
