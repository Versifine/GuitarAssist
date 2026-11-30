import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileJson,
  RefreshCw,
  Trash2,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import type { AppState, PlanDiff } from '../types';
import { fetchBrief, fetchBundleJson, importBundle, importPlan } from '../lib/api';
import { formatDuration } from '../lib/music';
import { MasteryProgress } from './MasteryProgress';

interface StatsAndSyncProps {
  state: AppState;
  onDeleteLog: (id: string) => Promise<void>;
  onRefreshState: () => Promise<void>;
}

function MiniLineChart({
  title,
  unit,
  colorVar,
  points,
  invertY = false,
}: {
  title: string;
  unit: string;
  colorVar: string;
  points: { label: string; value: number }[];
  invertY?: boolean;
}) {
  if (points.length === 0) return null;

  const vals = points.map((p) => p.value);
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const span = Math.max(1, maxVal - minVal);
  const W = 320;
  const H = 96;
  const PAD = 14;

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? W / 2
        : PAD + (idx / (points.length - 1)) * (W - PAD * 2);
    const norm = (p.value - minVal) / span;
    const y = invertY
      ? PAD + norm * (H - PAD * 2)
      : H - PAD - norm * (H - PAD * 2);
    return { x, y, ...p };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  return (
    <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3.5 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-muted">{title}</span>
        <span className="font-mono font-bold" style={{ color: colorVar }}>
          最新 {points[points.length - 1].value} {unit}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24 overflow-visible">
        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="var(--ga-border-subtle)" strokeWidth="1" />
        <line x1={PAD} y1={PAD} x2={W - PAD} y2={PAD} stroke="var(--ga-border-subtle)" strokeWidth="1" strokeDasharray="3 3" />
        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke={colorVar}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}
        {coords.map((c, i) => (
          <g key={i}>
            <circle cx={c.x} cy={c.y} r="3.5" fill={colorVar} />
            <title>{`${c.label}: ${c.value} ${unit}`}</title>
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-[10px] font-mono text-ink-dim">
        <span>{points[0].label}</span>
        <span>
          范围 {minVal}–{maxVal} {unit}
        </span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </div>
  );
}

export function StatsAndSync({ state, onDeleteLog, onRefreshState }: StatsAndSyncProps) {
  const { summary, logs, plan } = state;

  const exerciseOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of plan.exercises) map.set(e.id, e.title);
    for (const l of logs.entries) map.set(l.exerciseId, l.exerciseTitle);
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [plan.exercises, logs.entries]);

  const [selectedExId, setSelectedExId] = useState<string>(
    summary.perExercise[0]?.exerciseId ?? exerciseOptions[0]?.id ?? ''
  );

  const last28Days = useMemo(() => {
    const days: { date: string; minutes: number }[] = [];
    const now = new Date();
    for (let i = 27; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const sec = summary.dailyTotals[iso] || 0;
      days.push({ date: iso, minutes: Math.round(sec / 60) });
    }
    return days;
  }, [summary.dailyTotals]);

  const selectedLogs = useMemo(
    () => logs.entries.filter((e) => e.exerciseId === selectedExId),
    [logs.entries, selectedExId]
  );

  const bpmPoints = selectedLogs
    .filter((e) => typeof e.bpm === 'number')
    .map((e) => ({ label: e.date.slice(5), value: e.bpm! }));
  const fretPoints = selectedLogs
    .filter((e) => typeof e.actualStartFret === 'number')
    .map((e) => ({ label: e.date.slice(5), value: e.actualStartFret! }));
  const omcPoints = selectedLogs
    .filter((e) => typeof e.omcCount === 'number')
    .map((e) => ({ label: e.date.slice(5), value: e.omcCount! }));

  const trackedMasteries = (summary.mastery || []).filter((m) => m.hasTarget);
  const readyCount = trackedMasteries.filter((m) => m.readyToGraduate).length;

  // Harness Sync state
  const [briefCopied, setBriefCopied] = useState(false);
  const [briefPreview, setBriefPreview] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<'auto' | 'plan' | 'bundle'>('auto');
  const [rawJsonText, setRawJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<{
    kind: 'plan' | 'bundle';
    planDiff: PlanDiff;
    logsCount?: { before: number; after: number };
  } | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleCopyBrief = async () => {
    const res = await fetchBrief();
    setBriefPreview(res.markdown);
    try {
      await navigator.clipboard.writeText(res.markdown);
      setBriefCopied(true);
      window.setTimeout(() => setBriefCopied(false), 2400);
    } catch {
      // fallback preview open
    }
  };

  const handleDownloadJson = async (kind: 'bundle' | 'plan') => {
    const data = kind === 'bundle' ? await fetchBundleJson() : plan;
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      kind === 'bundle'
        ? `guitar-assist.bundle.v1.${new Date().toISOString().slice(0, 10)}.json`
        : `${plan.planId}.v1.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const detectImportKind = (parsed: Record<string, unknown>): 'plan' | 'bundle' => {
    if (importMode !== 'auto') return importMode;
    return parsed.kind === 'guitar-assist-bundle' ? 'bundle' : 'plan';
  };

  const handleDryRun = async () => {
    setImportError(null);
    setImportSuccess(null);
    setDryRunResult(null);

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJsonText) as Record<string, unknown>;
    } catch (err) {
      setImportError(`JSON 语法错误: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    const kind = detectImportKind(parsed);
    setBusy(true);
    try {
      if (kind === 'bundle') {
        const res = await importBundle(parsed, true);
        setDryRunResult({ kind: 'bundle', planDiff: res.diff.planDiff, logsCount: res.diff.logsCount });
      } else {
        const res = await importPlan(parsed, true);
        setDryRunResult({ kind: 'plan', planDiff: res.diff });
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyImport = async () => {
    if (!dryRunResult) return;
    setImportError(null);
    setBusy(true);
    try {
      const parsed = JSON.parse(rawJsonText) as Record<string, unknown>;
      if (dryRunResult.kind === 'bundle') {
        await importBundle(parsed, false);
        setImportSuccess('已成功导入完整 Bundle（旧文件已自动备份至 data/backups/）');
      } else {
        const res = await importPlan(parsed, false);
        setImportSuccess(
          `已成功应用新课表 ${res.plan?.planId ?? ''}${res.backupPath ? `（旧课表备份：${res.backupPath}）` : ''}`
        );
      }
      setDryRunResult(null);
      setRawJsonText('');
      await onRefreshState();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawJsonText(String(reader.result || ''));
      setDryRunResult(null);
      setImportError(null);
      setImportSuccess(null);
    };
    reader.readAsText(file, 'utf8');
  };

  return (
    <div className="space-y-5">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: '累计练琴时长', value: `${summary.totalMinutes}`, unit: '分钟' },
          { label: '累计记录次数', value: `${summary.totalSessions}`, unit: '条' },
          { label: '累计练琴天数', value: `${summary.activeDays}`, unit: '天' },
          { label: '池中已达标项', value: `${readyCount}/${trackedMasteries.length}`, unit: '项' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-outline-soft bg-surface p-4">
            <div className="text-xs text-ink-muted">{kpi.label}</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-2xl font-mono font-bold text-primary tabular-nums">{kpi.value}</span>
              <span className="text-xs text-ink-dim">{kpi.unit}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Rolling Pool Mastery Overview */}
      {trackedMasteries.length > 0 && (
        <div className="rounded-2xl border border-outline-soft bg-surface p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">滚动练习池 · 达标进度总览</h3>
              <p className="text-xs text-ink-muted">
                不绑定日历天数，哪一项亮绿灯达标即可单项毕业换入新技能。
              </p>
            </div>
            {readyCount > 0 && (
              <span className="px-2.5 py-1 rounded-full bg-success-container text-on-success-container border border-success/40 text-xs font-semibold">
                {readyCount} 项已可毕业换课
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {trackedMasteries.map((m) => (
              <div key={m.exerciseId} className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-ink truncate">{m.exerciseTitle}</span>
                  <span className="text-[10px] font-mono text-ink-dim shrink-0 ml-2">{m.exerciseId}</span>
                </div>
                <MasteryProgress mastery={m} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 28-day Activity Calendar */}
      <div className="rounded-2xl border border-outline-soft bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-ink">近 28 天练琴记录</span>
          <span className="text-ink-dim font-mono">
            {last28Days[0]?.date} → {last28Days[last28Days.length - 1]?.date}
          </span>
        </div>
        <div className="grid grid-cols-7 sm:grid-cols-14 gap-1.5">
          {last28Days.map((d) => {
            const level =
              d.minutes === 0
                ? 'bg-surface-elevated border-outline-soft text-ink-dim'
                : d.minutes < 15
                ? 'bg-primary-container/50 border-primary/35 text-on-primary-container'
                : d.minutes < 30
                ? 'bg-primary-container border-primary/65 text-on-primary-container font-semibold'
                : 'bg-primary border-primary text-on-primary font-bold';
            return (
              <div
                key={d.date}
                title={`${d.date}: ${d.minutes} 分钟`}
                className={`rounded-lg border p-1.5 text-center font-mono text-[10px] ${level}`}
              >
                <div>{d.date.slice(8)}</div>
                <div className="text-[9px] opacity-80">{d.minutes > 0 ? `${d.minutes}m` : '·'}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Per-Exercise Curves */}
      <div className="rounded-2xl border border-outline-soft bg-surface p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">单项进步曲线</h3>
          <select
            value={selectedExId}
            onChange={(e) => setSelectedExId(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-surface-elevated border border-outline-soft text-xs text-ink"
          >
            {exerciseOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.title} ({opt.id})
              </option>
            ))}
          </select>
        </div>

        {bpmPoints.length === 0 && fretPoints.length === 0 && omcPoints.length === 0 ? (
          <div className="rounded-xl border border-dashed border-outline py-8 text-center text-xs text-ink-dim">
            该项目暂无练琴记录，练完点击「记录本次练习」后这里会自动绘制趋势图。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <MiniLineChart title="BPM 速度曲线" unit="BPM" colorVar="var(--ga-primary)" points={bpmPoints} />
            <MiniLineChart
              title="起始把位变化（越低越难）"
              unit="品"
              colorVar="var(--ga-tertiary)"
              points={fretPoints}
              invertY
            />
            <MiniLineChart title="1 分钟转换次数 (OMC)" unit="次" colorVar="var(--ga-success)" points={omcPoints} />
          </div>
        )}
      </div>

      {/* Harness Fixed-Format Import / Export Center */}
      <div className="rounded-2xl border border-outline-soft bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-ink flex items-center gap-2">
              <FileJson className="w-4 h-4 text-primary" />
              Harness 固定格式导入 / 导出（Schema v1.0.0）
            </h3>
            <p className="text-xs text-ink-muted mt-0.5">
              与本地 <code className="font-mono text-ink">data/plan.json</code>、<code className="font-mono text-ink">data/logs.json</code> 实时互通，导入强制经 JSON Schema 校验并自动备份。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onRefreshState()}
            className="px-3 py-1.5 rounded-xl border border-outline-soft bg-surface-elevated hover:border-outline text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            从磁盘重新加载
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCopyBrief()}
            className="px-3.5 py-2 rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-semibold text-xs inline-flex items-center gap-1.5"
          >
            {briefCopied ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
            {briefCopied ? '已复制 Coach Brief' : '复制固定格式 Coach Brief (Markdown)'}
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadJson('bundle')}
            className="px-3.5 py-2 rounded-xl bg-surface-elevated hover:border-outline border border-outline-soft text-ink text-xs inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-tertiary" />
            导出完整包 bundle.v1.json
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadJson('plan')}
            className="px-3.5 py-2 rounded-xl bg-surface-elevated hover:border-outline border border-outline-soft text-ink text-xs inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-primary" />
            导出当前课表 plan.v1.json
          </button>
        </div>

        {briefPreview && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>Coach Brief 预览</span>
              <button
                type="button"
                onClick={() => setBriefPreview(null)}
                className="text-ink-dim hover:text-ink"
              >
                收起
              </button>
            </div>
            <pre className="max-h-56 overflow-auto rounded-xl border border-outline-soft bg-canvas p-3 text-[11px] font-mono text-ink-muted whitespace-pre-wrap">
              {briefPreview}
            </pre>
          </div>
        )}

        <div className="pt-3 border-t border-outline-soft space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink">
              导入固定格式 JSON（支持 <code className="font-mono">plan.v1.json</code> 或 <code className="font-mono">bundle.v1.json</code>）
            </span>
            <div className="flex items-center gap-2">
              <select
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as 'auto' | 'plan' | 'bundle')}
                className="px-2.5 py-1 rounded-lg bg-surface-elevated border border-outline-soft text-xs text-ink"
              >
                <option value="auto">自动识别格式</option>
                <option value="plan">按 plan.schema.json 校验</option>
                <option value="bundle">按 bundle.schema.json 校验</option>
              </select>
              <label className="px-3 py-1 rounded-lg bg-surface-high hover:bg-outline text-xs text-ink inline-flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                选择 .json 文件
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>

          <textarea
            value={rawJsonText}
            onChange={(e) => {
              setRawJsonText(e.target.value);
              setDryRunResult(null);
            }}
            rows={5}
            placeholder='在此粘贴符合 schemas/plan.schema.json 或 schemas/bundle.schema.json 的 JSON...'
            className="w-full rounded-xl bg-canvas border border-outline-soft p-3 font-mono text-xs text-ink placeholder:text-ink-dim focus:outline-none focus:border-primary"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!rawJsonText.trim() || busy}
              onClick={() => void handleDryRun()}
              className="px-4 py-2 rounded-xl bg-surface-high hover:bg-outline disabled:opacity-40 text-xs font-semibold text-ink"
            >
              1. Schema 校验并预览变更 (Dry Run)
            </button>
            {dryRunResult && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyImport()}
                className="px-4 py-2 rounded-xl bg-success hover:opacity-90 disabled:opacity-40 text-xs font-bold text-on-primary inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                2. 确认写入并自动备份旧文件
              </button>
            )}
          </div>

          {importError && (
            <div className="rounded-xl border border-danger/40 bg-danger-container/60 p-3 text-xs font-mono text-on-danger-container whitespace-pre-wrap flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-danger" />
              <span>{importError}</span>
            </div>
          )}

          {dryRunResult && (
            <div className="rounded-xl border border-success/40 bg-success-container/50 p-3.5 text-xs space-y-1.5">
              <div className="font-semibold text-on-success-container">
                ✅ 校验通过（类型：{dryRunResult.kind === 'bundle' ? '完整 Bundle' : 'Plan 课表'}）
              </div>
              <div className="font-mono text-ink">
                Plan: {dryRunResult.planDiff.oldPlanId} → {dryRunResult.planDiff.newPlanId} ({dryRunResult.planDiff.newTitle})
              </div>
              <div className="text-ink-muted">
                套餐数：{dryRunResult.planDiff.routineCount.before} → {dryRunResult.planDiff.routineCount.after} · 练习数：{dryRunResult.planDiff.exerciseCount.before} → {dryRunResult.planDiff.exerciseCount.after}
                {dryRunResult.logsCount && (
                  <span> · 日志数：{dryRunResult.logsCount.before} → {dryRunResult.logsCount.after}</span>
                )}
              </div>
              {dryRunResult.planDiff.addedExercises.length > 0 && (
                <div className="text-success">
                  + 新增练习：{dryRunResult.planDiff.addedExercises.map((e) => e.id).join(', ')}
                </div>
              )}
              {dryRunResult.planDiff.modifiedExercises.length > 0 && (
                <div className="text-primary">
                  ~ 修改练习：{dryRunResult.planDiff.modifiedExercises.map((e) => e.id).join(', ')}
                </div>
              )}
              {dryRunResult.planDiff.removedExercises.length > 0 && (
                <div className="text-danger">
                  - 移除练习：{dryRunResult.planDiff.removedExercises.map((e) => e.id).join(', ')}
                </div>
              )}
            </div>
          )}

          {importSuccess && (
            <div className="rounded-xl border border-success/40 bg-success-container/50 px-3.5 py-2.5 text-xs text-on-success-container">
              {importSuccess}
            </div>
          )}
        </div>
      </div>

      {/* Recent Logs Table */}
      <div className="rounded-2xl border border-outline-soft bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">最近练琴记录 ({logs.entries.length})</h3>
        </div>
        {logs.entries.length === 0 ? (
          <div className="text-xs text-ink-dim py-6 text-center">尚无练琴记录</div>
        ) : (
          <div className="space-y-2">
            {[...logs.entries]
              .reverse()
              .slice(0, 30)
              .map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-outline-soft bg-surface-elevated px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-ink-dim">{entry.date}</span>
                      <span className="font-semibold text-ink">{entry.exerciseTitle}</span>
                      <span className="font-mono text-ink-muted">{formatDuration(entry.durationSeconds)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-muted">
                      {typeof entry.bpm === 'number' && (
                        <span className="text-primary">{entry.bpm} BPM</span>
                      )}
                      {typeof entry.actualStartFret === 'number' && (
                        <span className="text-tertiary">起始 {entry.actualStartFret} 品</span>
                      )}
                      {typeof entry.omcCount === 'number' && (
                        <span className="text-success">
                          {entry.omcPair ? `${entry.omcPair}: ` : ''}
                          {entry.omcCount} 次
                        </span>
                      )}
                      {typeof entry.rating === 'number' && <span>手感 {entry.rating}/5</span>}
                      {entry.note && <span className="text-ink font-sans">“{entry.note}”</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteLog(entry.id)}
                    className="p-1.5 rounded-lg text-ink-dim hover:text-danger hover:bg-surface-high"
                    title="删除记录"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
