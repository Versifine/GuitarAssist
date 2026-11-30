import type { ChordDiagram } from '../types';

interface ChordDiagramsProps {
  chords: ChordDiagram[];
  onChordClick?: (chord: ChordDiagram) => void;
}

export function ChordDiagrams({ chords, onChordClick }: ChordDiagramsProps) {
  return (
    <div className="flex flex-wrap gap-3">
      {chords.map((chord) => {
        const baseFret = chord.baseFret ?? 1;
        const numFrets = 4;

        return (
          <button
            type="button"
            key={chord.name}
            onClick={() => onChordClick?.(chord)}
            className="rounded-xl border border-outline-soft bg-surface-elevated hover:border-primary/60 p-3 text-left transition-colors"
            title="点击试听和弦音色"
          >
            <div className="text-center font-bold text-sm text-primary mb-1.5">{chord.name}</div>
            <svg viewBox="0 0 120 124" className="w-28 h-28">
              {baseFret > 1 && (
                <text x="6" y="34" fill="var(--ga-text-muted)" fontSize="10" fontFamily="monospace">
                  {baseFret}fr
                </text>
              )}

              <line
                x1="22"
                y1="22"
                x2="102"
                y2="22"
                stroke={baseFret === 1 ? 'var(--ga-text)' : 'var(--ga-border)'}
                strokeWidth={baseFret === 1 ? '3.5' : '1.5'}
              />

              {[1, 2, 3, 4].map((row) => (
                <line
                  key={`fr-${row}`}
                  x1="22"
                  y1={22 + row * 22}
                  x2="102"
                  y2={22 + row * 22}
                  stroke="var(--ga-border)"
                  strokeWidth="1.2"
                />
              ))}

              {[0, 1, 2, 3, 4, 5].map((sIdx) => {
                const x = 22 + sIdx * 16;
                const fretVal = chord.frets[sIdx];
                const fingerVal = chord.fingers?.[sIdx];

                return (
                  <g key={`st-${sIdx}`}>
                    <line
                      x1={x}
                      y1="22"
                      x2={x}
                      y2={22 + numFrets * 22}
                      stroke="var(--ga-text-dim)"
                      strokeWidth={1 + (5 - sIdx) * 0.18}
                    />

                    {fretVal === null && (
                      <text
                        x={x}
                        y="14"
                        textAnchor="middle"
                        fill="var(--ga-danger)"
                        fontSize="11"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        ×
                      </text>
                    )}
                    {fretVal === 0 && (
                      <circle cx={x} cy="11" r="4" fill="none" stroke="var(--ga-success)" strokeWidth="1.6" />
                    )}

                    {typeof fretVal === 'number' && fretVal > 0 && (
                      <g>
                        <circle
                          cx={x}
                          cy={22 + (fretVal - baseFret + 0.5) * 22}
                          r="7.2"
                          fill="var(--ga-primary)"
                        />
                        {fingerVal && (
                          <text
                            x={x}
                            y={22 + (fretVal - baseFret + 0.5) * 22 + 3.5}
                            textAnchor="middle"
                            fill="var(--ga-on-primary)"
                            fontSize="9.5"
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {fingerVal}
                          </text>
                        )}
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </button>
        );
      })}
    </div>
  );
}
