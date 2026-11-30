import { useState } from 'react';
import { Image as ImageIcon, Moon, Palette, Sun, X, Check } from 'lucide-react';
import {
  extractKeyColorsFromImage,
  THEME_PRESETS,
  ThemeConfig,
  ThemeMode,
} from '../lib/themeEngine';

interface ThemeModalProps {
  config: ThemeConfig;
  onChange: (next: ThemeConfig) => void;
  onClose: () => void;
}

export function ThemeModal({ config, onChange, onClose }: ThemeModalProps) {
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const handleWallpaperUpload = async (file: File | null) => {
    if (!file) return;
    setExtractError(null);
    setExtracting(true);
    try {
      const colors = await extractKeyColorsFromImage(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(file));
      onChange({
        ...config,
        seed: colors[0],
        extractedPalette: colors,
      });
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : '取色失败');
    } finally {
      setExtracting(false);
    }
  };

  const setMode = (mode: ThemeMode) => onChange({ ...config, mode });
  const setSeed = (seed: string) => onChange({ ...config, seed });

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-outline bg-surface p-5 space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-ink flex items-center gap-2">
            <Palette className="w-4 h-4 text-primary" />
            壁纸关键色动态主题（Monet / OKLCH）
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-high"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Light / Dark Tonal Mode */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-surface-elevated border border-outline-soft">
          <button
            type="button"
            onClick={() => setMode('dark')}
            className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              config.mode === 'dark'
                ? 'bg-primary text-on-primary'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            深色色调（推荐）
          </button>
          <button
            type="button"
            onClick={() => setMode('light')}
            className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              config.mode === 'light'
                ? 'bg-primary text-on-primary'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            浅色色调
          </button>
        </div>

        {/* Wallpaper Key-Color Extractor */}
        <div className="rounded-xl border border-outline-soft bg-surface-elevated p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-ink">从壁纸提取关键色</div>
              <div className="text-[11px] text-ink-muted">
                本地 Canvas 量化提取主色相，自动派生整套微染色表面与三阶强调色
              </div>
            </div>
            <label className="shrink-0 px-3 py-2 rounded-xl bg-primary-container text-on-primary-container hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <ImageIcon className="w-3.5 h-3.5" />
              {extracting ? '提取中...' : '选壁纸'}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleWallpaperUpload(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          {extractError && <div className="text-xs text-danger">{extractError}</div>}

          {(previewUrl || (config.extractedPalette && config.extractedPalette.length > 0)) && (
            <div className="flex items-center gap-3 pt-1">
              {previewUrl && (
                <img
                  src={previewUrl}
                  alt="Wallpaper preview"
                  className="w-16 h-11 rounded-lg object-cover border border-outline"
                />
              )}
              <div className="flex items-center gap-2 flex-wrap">
                {(config.extractedPalette || []).map((hex) => {
                  const selected = config.seed.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setSeed(hex)}
                      className={`w-9 h-9 rounded-full border-2 flex items-center justify-center transition-transform ${
                        selected ? 'border-ink scale-110' : 'border-outline hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                      title={`壁纸提取色 ${hex}`}
                    >
                      {selected && <Check className="w-4 h-4 text-black/80 drop-shadow" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Curated Presets */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-ink-muted">预设关键色</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {THEME_PRESETS.map((preset) => {
              const selected = config.seed.toLowerCase() === preset.seed.toLowerCase();
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSeed(preset.seed)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all ${
                    selected
                      ? 'bg-primary-container border-primary text-on-primary-container'
                      : 'bg-surface-elevated border-outline-soft text-ink hover:border-outline'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded-full shrink-0 border border-black/20"
                    style={{ backgroundColor: preset.seed }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{preset.name}</div>
                    <div className="text-[10px] opacity-75 truncate">{preset.tag}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Seed & Live Tonal Preview */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-outline-soft">
          <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
            <span>自定义关键色</span>
            <input
              type="color"
              value={config.seed}
              onChange={(e) => setSeed(e.target.value)}
              className="w-7 h-7 rounded-lg bg-transparent border border-outline cursor-pointer"
            />
            <span className="font-mono text-ink">{config.seed.toUpperCase()}</span>
          </label>

          {/* Live generated tonal role chips */}
          <div className="flex items-center gap-1.5" title="当前动态派生的色调层级">
            <span className="w-4 h-4 rounded-full bg-canvas border border-outline" title="Canvas" />
            <span className="w-4 h-4 rounded-full bg-surface-high border border-outline" title="Surface High" />
            <span className="w-4 h-4 rounded-full bg-primary-container border border-outline" title="Primary Container" />
            <span className="w-4 h-4 rounded-full bg-primary" title="Primary" />
            <span className="w-4 h-4 rounded-full bg-tertiary" title="Tertiary (+58°)" />
          </div>
        </div>
      </div>
    </div>
  );
}
