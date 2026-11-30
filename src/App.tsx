import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Guitar,
  Palette,
  Smartphone,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wrench,
  AlertCircle,
} from 'lucide-react';
import type { AppState, LogEntry, ServerInfo } from './types';
import { createLog, deleteLog, fetchServerInfo, fetchState } from './lib/api';
import { AudioMixerSettings, DEFAULT_MIXER } from './lib/audioEngine';
import { applyMonetTheme, loadSavedTheme, saveThemeConfig, ThemeConfig } from './lib/themeEngine';
import { useWakeLock } from './hooks/useWakeLock';
import { PracticePlayer } from './components/PracticePlayer';
import { ToolsHub } from './components/ToolsHub';
import { StatsAndSync } from './components/StatsAndSync';
import { LanConnectModal } from './components/LanConnectModal';
import { ThemeModal } from './components/ThemeModal';
import { FloatingStopwatch } from './components/FloatingStopwatch';

type MainTab = 'practice' | 'tools' | 'stats';

const MIXER_STORAGE_KEY = 'guitar-assist.mixer.v1';

const MIXER_CHANNELS: { key: keyof Omit<AudioMixerSettings, 'master'>; label: string }[] = [
  { key: 'click', label: '节拍器 / 预备拍' },
  { key: 'kick', label: '底鼓 & 桶鼓' },
  { key: 'snare', label: '军鼓' },
  { key: 'cymbals', label: '镲片（踩镲/叮叮/吊镲）' },
  { key: 'guitar', label: '吉他示范 / 指板 / 和弦' },
  { key: 'reverb', label: '空间混响' },
];

function loadSavedMixer(): AudioMixerSettings {
  try {
    const raw = localStorage.getItem(MIXER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioMixerSettings>;
      const clamp = (v: unknown, fallback: number) =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1.5 ? v : fallback;
      return {
        master: clamp(parsed.master, DEFAULT_MIXER.master),
        click: clamp(parsed.click, DEFAULT_MIXER.click),
        kick: clamp(parsed.kick, DEFAULT_MIXER.kick),
        snare: clamp(parsed.snare, DEFAULT_MIXER.snare),
        cymbals: clamp(parsed.cymbals, DEFAULT_MIXER.cymbals),
        guitar: clamp(parsed.guitar, DEFAULT_MIXER.guitar),
        reverb: clamp(parsed.reverb, DEFAULT_MIXER.reverb),
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_MIXER };
}

export function App() {
  const [tab, setTab] = useState<MainTab>('practice');
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showLanModal, setShowLanModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showVolumePopover, setShowVolumePopover] = useState(false);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);

  const [themeConfig, setThemeConfig] = useState<ThemeConfig>(() => loadSavedTheme());

  // Global per-channel audio mixer (0..1.5 per channel, persisted)
  const [mixer, setMixer] = useState<AudioMixerSettings>(() => loadSavedMixer());
  const prevNonZeroVolRef = useRef<number>(DEFAULT_MIXER.master);
  const volPopoverRef = useRef<HTMLDivElement | null>(null);

  // Global floating independent stopwatch
  const [stopwatchSeconds, setStopwatchSeconds] = useState(0);
  const [stopwatchRunning, setStopwatchRunning] = useState(false);

  useEffect(() => {
    applyMonetTheme(themeConfig);
    saveThemeConfig(themeConfig);
  }, [themeConfig]);

  useEffect(() => {
    if (mixer.master > 0) prevNonZeroVolRef.current = mixer.master;
    try {
      localStorage.setItem(MIXER_STORAGE_KEY, JSON.stringify(mixer));
    } catch {
      // ignore
    }
  }, [mixer]);

  const setMixerChannel = (key: keyof AudioMixerSettings, value: number) => {
    setMixer((prev) => ({ ...prev, [key]: value }));
  };

  useEffect(() => {
    if (!showVolumePopover) return;
    const onDocClick = (e: MouseEvent) => {
      if (volPopoverRef.current && !volPopoverRef.current.contains(e.target as Node)) {
        setShowVolumePopover(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showVolumePopover]);

  useEffect(() => {
    if (!stopwatchRunning) return;
    const id = window.setInterval(() => setStopwatchSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [stopwatchRunning]);

  const wakeLock = useWakeLock();

  const loadState = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchState();
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法连接本地服务');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const openLanModal = async () => {
    setShowLanModal(true);
    try {
      const info = await fetchServerInfo();
      setServerInfo(info);
    } catch {
      // ignore
    }
  };

  const handleSaveLog = useCallback(
    async (payload: Omit<LogEntry, 'id' | 'timestamp' | 'date'> & { date?: string }) => {
      const res = await createLog(payload);
      setState((prev) => (prev ? { ...prev, logs: res.logs, summary: res.summary } : prev));
    },
    []
  );

  const handleDeleteLog = useCallback(async (id: string) => {
    const res = await deleteLog(id);
    setState((prev) => (prev ? { ...prev, logs: res.logs, summary: res.summary } : prev));
  }, []);

  const navItems: { id: MainTab; label: string; icon: typeof Guitar }[] = [
    { id: 'practice', label: '练琴', icon: Guitar },
    { id: 'tools', label: '工具箱', icon: Wrench },
    { id: 'stats', label: '记录与同步', icon: BarChart3 },
  ];

  const VolumeIcon = mixer.master === 0 ? VolumeX : mixer.master < 0.65 ? Volume1 : Volume2;

  return (
    <div className="min-h-screen bg-canvas text-ink pb-24 md:pb-12 transition-colors">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-outline-soft bg-canvas/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-primary-container border border-primary/40 flex items-center justify-center text-on-primary-container shrink-0">
              <Guitar className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm tracking-tight leading-none text-ink">GuitarAssist</div>
              <div className="text-[10px] font-mono text-ink-dim mt-0.5 truncate">
                {state ? `${state.profile.tuning.name} · ${state.plan.planId}` : 'Loading...'}
              </div>
            </div>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1 bg-surface border border-outline-soft rounded-xl p-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    tab === item.id
                      ? 'bg-primary text-on-primary font-bold'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right utilities: Global Loudness + Theme Palette + Wake Lock + Android LAN QR */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Global Multi-Channel Mixer Popover */}
            <div className="relative" ref={volPopoverRef}>
              <button
                type="button"
                onClick={() => setShowVolumePopover((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border transition-colors ${
                  showVolumePopover || mixer.master === 0
                    ? 'bg-primary-container border-primary/60 text-on-primary-container'
                    : 'bg-surface border-outline-soft text-ink hover:border-primary/60'
                }`}
                title="分轨响度混音台（0%–150%）"
              >
                <VolumeIcon className="w-3.5 h-3.5 text-primary" />
                <span className="font-mono text-[11px] tabular-nums">{Math.round(mixer.master * 100)}%</span>
              </button>

              {showVolumePopover && (
                <div className="absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl border border-outline bg-surface p-4 shadow-2xl space-y-3.5 z-50">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-ink">分轨响度混音台</span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMixerChannel(
                            'master',
                            mixer.master === 0 ? prevNonZeroVolRef.current || DEFAULT_MIXER.master : 0
                          )
                        }
                        className="text-[11px] text-primary hover:underline"
                      >
                        {mixer.master === 0 ? '取消静音' : '总静音'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMixer({ ...DEFAULT_MIXER })}
                        className="text-[11px] text-ink-muted hover:text-ink"
                      >
                        恢复默认
                      </button>
                    </div>
                  </div>

                  {/* Master Fader */}
                  <div className="rounded-xl bg-surface-elevated border border-outline-soft p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-ink">总响度 (Master)</span>
                      <span className="font-mono font-bold tabular-nums text-primary">
                        {Math.round(mixer.master * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={mixer.master}
                      onChange={(e) => setMixerChannel('master', Number(e.target.value))}
                      className="w-full accent-primary"
                    />
                    <div className="grid grid-cols-4 gap-1 text-[10px] font-mono">
                      {[
                        { label: '40%', val: 0.4 },
                        { label: '85%', val: 0.85 },
                        { label: '120%', val: 1.2 },
                        { label: '150%', val: 1.5 },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setMixerChannel('master', p.val)}
                          className={`py-1 rounded-md border ${
                            Math.abs(mixer.master - p.val) < 0.03
                              ? 'bg-primary text-on-primary border-primary font-bold'
                              : 'bg-surface border-outline-soft text-ink-muted hover:text-ink'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Individual Instrument Channel Faders */}
                  <div className="space-y-2.5">
                    {MIXER_CHANNELS.map(({ key, label }) => {
                      const val = mixer[key];
                      const muted = val === 0;
                      return (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <button
                              type="button"
                              onClick={() => setMixerChannel(key, muted ? DEFAULT_MIXER[key] : 0)}
                              className={`text-left hover:text-primary transition-colors ${
                                muted ? 'text-ink-dim line-through' : 'text-ink-muted'
                              }`}
                              title="点击快速静音/恢复此轨道"
                            >
                              {label}
                            </button>
                            <span
                              className={`font-mono tabular-nums ${
                                muted ? 'text-ink-dim' : 'text-ink'
                              }`}
                            >
                              {Math.round(val * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1.5}
                            step={0.05}
                            value={val}
                            onChange={(e) => setMixerChannel(key, Number(e.target.value))}
                            className="w-full accent-primary h-1.5"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowThemeModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs border border-outline-soft bg-surface text-ink hover:border-primary/60 transition-colors"
              title="壁纸关键色动态配色"
            >
              <span
                className="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0"
                style={{ backgroundColor: themeConfig.seed }}
              />
              <Palette className="w-3.5 h-3.5 text-primary sm:hidden" />
              <span className="hidden sm:inline">配色</span>
            </button>

            {wakeLock.supported && (
              <button
                type="button"
                onClick={wakeLock.toggle}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border transition-colors ${
                  wakeLock.active
                    ? 'bg-primary-container border-primary/60 text-on-primary-container'
                    : 'bg-surface border-outline-soft text-ink-muted hover:text-ink'
                }`}
                title="防止练琴中途手机息屏"
              >
                <Sun className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{wakeLock.active ? '常亮中' : '屏幕常亮'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void openLanModal()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border border-outline-soft bg-surface text-ink hover:border-primary/60 transition-colors"
              title="查看安卓手机局域网连接二维码"
            >
              <Smartphone className="w-3.5 h-3.5 text-primary" />
              <span className="hidden sm:inline">手机连接</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-3 sm:px-4 pt-4 sm:pt-6">
        {loading && (
          <div className="rounded-2xl border border-outline-soft bg-surface p-10 text-center text-sm text-ink-muted">
            正在加载本地课表与数据...
          </div>
        )}

        {error && !loading && (
          <div className="rounded-2xl border border-danger/40 bg-danger-container/50 p-6 flex flex-col items-center gap-3 text-center">
            <AlertCircle className="w-6 h-6 text-danger" />
            <div className="text-sm text-on-danger-container">{error}</div>
            <button
              type="button"
              onClick={() => void loadState()}
              className="px-4 py-2 rounded-xl bg-surface-high hover:bg-outline text-xs text-ink"
            >
              重试连接
            </button>
          </div>
        )}

        {state && !loading && (
          <>
            {tab === 'practice' && (
              <PracticePlayer
                plan={state.plan}
                profile={state.profile}
                summary={state.summary}
                mixer={mixer}
                stopwatchSeconds={stopwatchSeconds}
                onSaveLog={handleSaveLog}
              />
            )}
            {tab === 'tools' && (
              <ToolsHub
                profile={state.profile}
                mixer={mixer}
                onSaveLog={handleSaveLog}
              />
            )}
            {tab === 'stats' && (
              <StatsAndSync
                state={state}
                onDeleteLog={handleDeleteLog}
                onRefreshState={loadState}
              />
            )}
          </>
        )}
      </main>

      {/* Global Floating Independent Stopwatch */}
      <FloatingStopwatch
        seconds={stopwatchSeconds}
        running={stopwatchRunning}
        onToggle={() => setStopwatchRunning((r) => !r)}
        onReset={() => {
          setStopwatchRunning(false);
          setStopwatchSeconds(0);
        }}
        onAdjust={(delta) => setStopwatchSeconds((s) => Math.max(0, s + delta))}
      />

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-outline-soft bg-canvas/95 backdrop-blur-md">
        <div className="grid grid-cols-3 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 text-xs font-medium ${
                  active ? 'text-primary' : 'text-ink-dim'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {showLanModal && (
        <LanConnectModal info={serverInfo} onClose={() => setShowLanModal(false)} />
      )}
      {showThemeModal && (
        <ThemeModal
          config={themeConfig}
          onChange={setThemeConfig}
          onClose={() => setShowThemeModal(false)}
        />
      )}
    </div>
  );
}

export default App;
