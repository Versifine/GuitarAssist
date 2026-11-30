import { useRef, useState } from 'react';
import { GripVertical, Minimize2, Pause, Play, RotateCcw, Timer } from 'lucide-react';
import { formatDuration } from '../lib/music';

interface FloatingStopwatchProps {
  seconds: number;
  running: boolean;
  onToggle: () => void;
  onReset: () => void;
  onAdjust: (deltaSeconds: number) => void;
}

export function FloatingStopwatch({
  seconds,
  running,
  onToggle,
  onReset,
  onAdjust,
}: FloatingStopwatchProps) {
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false });

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
      moved: false,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    const minX = -(window.innerWidth - 180);
    const minY = -(window.innerHeight - 140);
    setOffset({
      x: Math.max(minX, Math.min(0, dragRef.current.origX + dx)),
      y: Math.max(minY, Math.min(20, dragRef.current.origY + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed bottom-20 md:bottom-5 right-4 z-40 select-none"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
    >
      {!expanded ? (
        <div
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 shadow-xl backdrop-blur-md transition-colors ${
            running
              ? 'bg-primary-container/95 border-primary text-on-primary-container'
              : 'bg-surface/95 border-outline text-ink'
          }`}
        >
          <span
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            className="cursor-grab active:cursor-grabbing text-ink-dim hover:text-ink px-0.5 touch-none"
            title="按住拖动位置"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </span>

          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex items-center gap-1.5 pr-1 font-mono text-xs font-bold tabular-nums"
            title="展开独立秒表"
          >
            <Timer className={`w-3.5 h-3.5 ${running ? 'text-primary animate-pulse' : 'text-primary'}`} />
            <span>{formatDuration(seconds)}</span>
          </button>

          <button
            type="button"
            onClick={onToggle}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
              running
                ? 'bg-danger text-on-primary'
                : 'bg-primary text-on-primary hover:bg-primary-hover'
            }`}
            title={running ? '暂停秒表' : '开始秒表'}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
          </button>
        </div>
      ) : (
        <div className="w-60 rounded-2xl border border-outline bg-surface/95 backdrop-blur-md shadow-2xl p-3.5 space-y-3">
          {/* Drag header */}
          <div className="flex items-center justify-between gap-2">
            <div
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted cursor-grab active:cursor-grabbing touch-none flex-1"
            >
              <GripVertical className="w-3.5 h-3.5 text-ink-dim" />
              <Timer className="w-3.5 h-3.5 text-primary" />
              <span>独立秒表</span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-high"
              title="收起为悬浮胶囊"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Big readout */}
          <div className="text-center font-mono text-3xl font-extrabold tabular-nums text-primary py-1">
            {formatDuration(seconds)}
          </div>

          {/* Main actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggle}
              className={`flex-1 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                running
                  ? 'bg-danger text-on-primary'
                  : 'bg-primary hover:bg-primary-hover text-on-primary'
              }`}
            >
              {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {running ? '暂停' : '开始'}
            </button>
            <button
              type="button"
              onClick={onReset}
              className="px-3 py-2 rounded-xl border border-outline-soft bg-surface-elevated text-ink-muted hover:text-ink"
              title="归零"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Quick +/- 1m nudge */}
          <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => onAdjust(-60)}
              className="flex-1 py-1 rounded-lg bg-surface-elevated border border-outline-soft text-ink-muted hover:text-ink"
            >
              -1m
            </button>
            <button
              type="button"
              onClick={() => onAdjust(60)}
              className="flex-1 py-1 rounded-lg bg-surface-elevated border border-outline-soft text-ink-muted hover:text-ink"
            >
              +1m
            </button>
            <button
              type="button"
              onClick={() => onAdjust(300)}
              className="flex-1 py-1 rounded-lg bg-surface-elevated border border-outline-soft text-ink-muted hover:text-ink"
            >
              +5m
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
