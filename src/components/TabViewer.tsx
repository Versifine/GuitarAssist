import type { TabPattern, TabStep } from '../types';

interface TabViewerProps {
  tab: TabPattern;
  beatsPerBar: number;
  fretOffset: number;
  activeStep: number | null;
  onStepClick?: (step: TabStep) => void;
}

const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'] as const;

export function TabViewer({ tab, beatsPerBar, fretOffset, activeStep, onStepClick }: TabViewerProps) {
  const stepMap = new Map<number, TabStep>();
  for (const s of tab.steps) {
    stepMap.set(s.step, s);
  }

  const stepsPerBar = beatsPerBar * tab.stepsPerBeat;
  const colIndices = Array.from({ length: tab.totalSteps }, (_, i) => i);

  return (
    <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 sm:p-4 overflow-x-auto">
      <div className="min-w-max">
        {/* Top row: Beat numbers & PM markers */}
        <div className="flex items-center mb-1.5 pl-8">
          {colIndices.map((idx) => {
            const st = stepMap.get(idx);
            const isBeatStart = idx % tab.stepsPerBeat === 0;
            const beatInBar = Math.floor((idx % stepsPerBar) / tab.stepsPerBeat) + 1;
            const isBarEnd = idx > 0 && (idx + 1) % stepsPerBar === 0 && idx + 1 < tab.totalSteps;
            const isActive = activeStep === idx;

            return (
              <div
                key={`top-${idx}`}
                className={`w-9 sm:w-10 flex flex-col items-center justify-end text-[10px] leading-tight select-none ${
                  isBarEnd ? 'mr-3' : ''
                }`}
              >
                <span className={st?.palmMute ? 'text-tertiary font-bold tracking-tight' : 'opacity-0'}>
                  PM
                </span>
                <span
                  className={`font-mono ${
                    isActive
                      ? 'text-primary font-bold'
                      : isBeatStart
                      ? 'text-ink-muted'
                      : 'text-ink-dim'
                  }`}
                >
                  {isBeatStart ? beatInBar : '·'}
                </span>
              </div>
            );
          })}
        </div>

        {/* 6 Strings */}
        <div className="relative space-y-0.5">
          {[1, 2, 3, 4, 5, 6].map((stringNum) => (
            <div key={stringNum} className="flex items-center h-6">
              <div className="w-8 pr-2 text-right font-mono text-xs text-ink-dim select-none shrink-0">
                {STRING_LABELS[stringNum - 1]}
              </div>

              <div className="flex items-center">
                {colIndices.map((idx) => {
                  const st = stepMap.get(idx);
                  const note = st?.notes.find((n) => n.string === stringNum);
                  const isActive = activeStep === idx;
                  const isBarEnd = idx > 0 && (idx + 1) % stepsPerBar === 0 && idx + 1 < tab.totalSteps;

                  let displayText: string | null = null;
                  if (note) {
                    if (note.fret === 'x' || note.technique === 'mute') {
                      displayText = 'x';
                    } else {
                      displayText = String(Math.max(0, Math.min(24, note.fret + fretOffset)));
                    }
                  }

                  return (
                    <button
                      type="button"
                      key={`s${stringNum}-c${idx}`}
                      onClick={() => st && onStepClick?.(st)}
                      className={`relative w-9 sm:w-10 h-6 flex items-center justify-center transition-colors ${
                        isActive ? 'bg-primary/18' : 'hover:bg-surface-high/60'
                      } ${isBarEnd ? 'mr-3 border-r-2 border-outline' : ''}`}
                      title={st ? '点击试听这一拍' : undefined}
                    >
                      <span
                        className="absolute inset-x-0 top-1/2 -translate-y-1/2 pointer-events-none"
                        style={{
                          height: stringNum >= 4 ? '1.5px' : '1px',
                          backgroundColor: isActive ? 'var(--ga-primary)' : 'var(--ga-border)',
                          opacity: isActive ? 0.7 : 0.85,
                        }}
                      />

                      {displayText !== null && (
                        <span
                          className={`relative z-10 px-1.5 py-0.5 rounded font-mono text-xs font-bold leading-none transition-transform ${
                            isActive
                              ? 'bg-primary text-on-primary scale-110 shadow-md'
                              : displayText === 'x'
                              ? 'bg-danger-container text-on-danger-container border border-danger/40'
                              : st?.palmMute || note?.technique === 'pm'
                              ? 'bg-tertiary-container text-on-tertiary-container border border-tertiary/40'
                              : 'bg-surface-high text-ink border border-outline'
                          }`}
                        >
                          {displayText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Bottom row: Pick direction & finger hints */}
        <div className="flex items-center mt-1.5 pl-8">
          {colIndices.map((idx) => {
            const st = stepMap.get(idx);
            const isBarEnd = idx > 0 && (idx + 1) % stepsPerBar === 0 && idx + 1 < tab.totalSteps;
            const isActive = activeStep === idx;
            const fingers = st?.notes
              .map((n) => n.finger)
              .filter((f): f is 1 | 2 | 3 | 4 => typeof f === 'number');

            return (
              <div
                key={`bot-${idx}`}
                className={`w-9 sm:w-10 flex flex-col items-center text-[10px] font-mono select-none ${
                  isBarEnd ? 'mr-3' : ''
                }`}
              >
                <span className={isActive ? 'text-primary font-bold' : 'text-ink-muted'}>
                  {st?.pick === 'D' ? '↓' : st?.pick === 'U' ? '↑' : '\u00A0'}
                </span>
                <span className="text-[9px] text-ink-dim">
                  {fingers && fingers.length > 0 ? fingers.join('/') : '\u00A0'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
