import type { TabNote } from '../types';
import { midiToNoteName, NOTE_NAMES, stringFretToMidi } from '../lib/music';

interface FretboardDiagramProps {
  tuningStrings: readonly string[];
  fretCount?: number;
  allNotes?: { string: number; fret: number; finger?: number }[];
  activeNotes?: TabNote[];
  fretOffset?: number;
  explorerMode?: boolean;
  rootPitchClass?: number | null;
  overlayIntervals?: number[];
  showNoteNames?: boolean;
  onFretClick?: (stringNum: number, fret: number, midi: number, fullName: string) => void;
  lastClicked?: { string: number; fret: number } | null;
}

const INLAY_FRETS = new Set([3, 5, 7, 9, 12, 15]);
const DOUBLE_INLAY_FRETS = new Set([12]);

export function FretboardDiagram({
  tuningStrings,
  fretCount = 15,
  allNotes = [],
  activeNotes = [],
  fretOffset = 0,
  explorerMode = false,
  rootPitchClass = null,
  overlayIntervals = [],
  showNoteNames = false,
  onFretClick,
  lastClicked = null,
}: FretboardDiagramProps) {
  const frets = Array.from({ length: fretCount + 1 }, (_, i) => i);

  const allNoteMap = new Map<string, { finger?: number }>();
  for (const n of allNotes) {
    const f = Math.max(0, Math.min(24, n.fret + fretOffset));
    allNoteMap.set(`${n.string}-${f}`, { finger: n.finger });
  }

  const activeMap = new Map<string, TabNote>();
  for (const n of activeNotes) {
    if (typeof n.fret === 'number') {
      const f = Math.max(0, Math.min(24, n.fret + fretOffset));
      activeMap.set(`${n.string}-${f}`, n);
    }
  }

  return (
    <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3 overflow-x-auto">
      <div className="min-w-[660px]">
        {/* Fret numbers header */}
        <div className="flex items-center mb-1.5">
          <div className="w-9 shrink-0 text-[10px] font-mono text-ink-dim text-center">弦</div>
          {frets.map((fret) => (
            <div
              key={`fh-${fret}`}
              className={`flex-1 text-center font-mono text-[10px] select-none ${
                INLAY_FRETS.has(fret) ? 'text-primary font-semibold' : 'text-ink-dim'
              } ${fret === 0 ? 'max-w-[38px]' : ''}`}
            >
              {fret}
            </div>
          ))}
        </div>

        {/* Fretboard body */}
        <div className="relative rounded-lg bg-surface border border-outline-soft py-1">
          {[1, 2, 3, 4, 5, 6].map((stringNum) => {
            const openNote = tuningStrings[6 - stringNum] || 'E2';
            const openLabel = openNote.replace(/\d+$/, '');

            return (
              <div key={`str-${stringNum}`} className="flex items-center h-8 relative">
                <div className="w-9 shrink-0 text-center font-mono text-xs text-ink-muted select-none">
                  {openLabel}
                </div>

                {frets.map((fret) => {
                  const key = `${stringNum}-${fret}`;
                  const midi = stringFretToMidi(stringNum, fret, tuningStrings);
                  const noteInfo = midiToNoteName(midi);

                  const activeNote = activeMap.get(key);
                  const exerciseNote = allNoteMap.get(key);

                  let overlayKind: 'root' | 'interval' | null = null;
                  if (explorerMode && rootPitchClass !== null && overlayIntervals.length > 0) {
                    const diff = ((noteInfo.pitchClass - rootPitchClass) % 12 + 12) % 12;
                    if (diff === 0 && overlayIntervals.includes(0)) {
                      overlayKind = 'root';
                    } else if (overlayIntervals.includes(diff)) {
                      overlayKind = 'interval';
                    }
                  }

                  const isLastClicked = lastClicked?.string === stringNum && lastClicked?.fret === fret;

                  return (
                    <button
                      type="button"
                      key={key}
                      onClick={() => onFretClick?.(stringNum, fret, midi, noteInfo.fullName)}
                      className={`relative flex-1 h-full flex items-center justify-center group transition-colors ${
                        fret === 0
                          ? 'max-w-[38px] border-r-[3px] border-ink/60 bg-surface-high/60'
                          : 'border-r border-outline/70 hover:bg-surface-high/50'
                      }`}
                      title={`${stringNum}弦 ${fret}品 — ${noteInfo.fullName}`}
                    >
                      <span
                        className="absolute inset-x-0 top-1/2 -translate-y-1/2 pointer-events-none"
                        style={{
                          height: `${1 + (stringNum - 1) * 0.35}px`,
                          backgroundColor: activeNote ? 'var(--ga-primary)' : 'var(--ga-text-dim)',
                          opacity: activeNote ? 0.75 : 0.45,
                        }}
                      />

                      {stringNum === 3 && INLAY_FRETS.has(fret) && !DOUBLE_INLAY_FRETS.has(fret) && (
                        <span className="absolute -bottom-1.5 w-2 h-2 rounded-full bg-outline/70 pointer-events-none" />
                      )}
                      {(stringNum === 2 || stringNum === 5) && DOUBLE_INLAY_FRETS.has(fret) && (
                        <span className="absolute w-2 h-2 rounded-full bg-outline/70 pointer-events-none" />
                      )}

                      {activeNote ? (
                        <span className="relative z-20 w-6 h-6 rounded-full bg-primary text-on-primary font-mono text-xs font-extrabold flex items-center justify-center shadow-md scale-110 transition-transform">
                          {activeNote.finger ?? noteInfo.name}
                        </span>
                      ) : isLastClicked ? (
                        <span className="relative z-20 w-6 h-6 rounded-full bg-success text-on-primary font-mono text-[10px] font-extrabold flex items-center justify-center shadow-md">
                          {noteInfo.name}
                        </span>
                      ) : overlayKind === 'root' ? (
                        <span className="relative z-10 w-6 h-6 rounded-full bg-primary text-on-primary font-mono text-[10px] font-bold flex items-center justify-center">
                          {noteInfo.name}
                        </span>
                      ) : overlayKind === 'interval' ? (
                        <span className="relative z-10 w-5 h-5 rounded-full bg-tertiary-container border border-tertiary text-on-tertiary-container font-mono text-[10px] font-semibold flex items-center justify-center">
                          {noteInfo.name}
                        </span>
                      ) : exerciseNote ? (
                        <span className="relative z-10 w-5 h-5 rounded-full bg-primary-container border border-primary/50 text-on-primary-container font-mono text-[10px] font-semibold flex items-center justify-center">
                          {exerciseNote.finger ?? fret}
                        </span>
                      ) : showNoteNames ? (
                        <span className="relative z-10 text-[9px] font-mono text-ink-dim group-hover:text-ink bg-surface/90 px-1 rounded">
                          {NOTE_NAMES[noteInfo.pitchClass]}
                        </span>
                      ) : (
                        <span className="relative z-10 opacity-0 group-hover:opacity-100 text-[9px] font-mono text-ink bg-surface-high/95 px-1 rounded transition-opacity">
                          {noteInfo.name}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
