import { CheckCircle2, Sparkles } from 'lucide-react';
import type { ExerciseMastery } from '../types';

interface MasteryProgressProps {
  mastery: ExerciseMastery;
  compact?: boolean;
}

const POOL_STATUS_LABEL: Record<ExerciseMastery['poolStatus'], string> = {
  active: '主力在练',
  maintenance: '维护复习',
  graduated: '已毕业',
};

export function MasteryProgress({ mastery, compact = false }: MasteryProgressProps) {
  if (!mastery.hasTarget) return null;

  return (
    <div
      className={`rounded-xl border transition-colors ${
        mastery.readyToGraduate
          ? 'border-success/50 bg-success-container/45'
          : 'border-outline-soft bg-surface-elevated'
      } ${compact ? 'p-3 space-y-2' : 'p-3.5 space-y-2.5'}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {mastery.readyToGraduate ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success text-on-primary text-[11px] font-bold">
              <CheckCircle2 className="w-3 h-3" />
              已达标 · 可毕业换课
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
              <Sparkles className="w-3.5 h-3.5 text-primary" />
              达标进度
            </span>
          )}
          {!compact && (
            <span className="px-2 py-0.5 rounded-md bg-surface-high text-[10px] font-mono text-ink-muted">
              {POOL_STATUS_LABEL[mastery.poolStatus]}
            </span>
          )}
        </div>

        <span
          className={`font-mono text-xs font-bold tabular-nums ${
            mastery.readyToGraduate ? 'text-success' : 'text-primary'
          }`}
        >
          {mastery.overallPct}%
        </span>
      </div>

      {/* Overall bar */}
      <div className="h-1.5 w-full rounded-full bg-surface-high overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            mastery.readyToGraduate ? 'bg-success' : 'bg-primary'
          }`}
          style={{ width: `${Math.min(100, Math.max(0, mastery.overallPct))}%` }}
        />
      </div>

      {/* Individual objective metric bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
        {mastery.metrics.map((m) => {
          const currentLabel =
            m.current === null
              ? '未记录'
              : m.key === 'startFret'
              ? `${m.current}品`
              : `${m.current} ${m.unit}`;
          const targetLabel =
            m.key === 'startFret' ? `≤ ${m.target}品` : `${m.target} ${m.unit}`;

          return (
            <div key={m.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-ink-muted">{m.label}</span>
                <span className={`font-mono tabular-nums ${m.met ? 'text-success font-semibold' : 'text-ink'}`}>
                  {currentLabel} <span className="text-ink-dim">/ {targetLabel}</span>
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-high overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    m.met ? 'bg-success' : m.key === 'startFret' ? 'bg-tertiary' : 'bg-primary'
                  }`}
                  style={{ width: `${m.progressPct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* OMC per-pair mini badges when multi-pair */}
      {mastery.omcPairProgress.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {mastery.omcPairProgress.map((p) => (
            <span
              key={p.pair}
              className={`px-2 py-0.5 rounded-lg font-mono text-[10px] border ${
                p.met
                  ? 'bg-success-container text-on-success-container border-success/40'
                  : 'bg-surface text-ink-muted border-outline-soft'
              }`}
            >
              {p.pair}: {p.best ?? '--'}/{p.target}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
