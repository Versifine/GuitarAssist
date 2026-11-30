export type ThemeMode = 'dark' | 'light';

export interface ThemePreset {
  id: string;
  name: string;
  seed: string;
  tag: string;
}

export interface ThemeConfig {
  seed: string;
  mode: ThemeMode;
  extractedPalette?: string[];
}

export interface MonetPalette {
  mode: ThemeMode;
  seed: string;
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceHigh: string;
  border: string;
  borderSubtle: string;
  text: string;
  textMuted: string;
  textDim: string;
  primary: string;
  primaryHover: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  success: string;
  successContainer: string;
  onSuccessContainer: string;
  danger: string;
  dangerContainer: string;
  onDangerContainer: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'blue-planet', name: '苍蓝惑星', seed: '#5ea8ff', tag: '冷冽清透' },
  { id: 'bocchi-rose', name: '一里樱粉', seed: '#f075a8', tag: '柔和暖粉' },
  { id: 'nijika-gold', name: '虹夏琥珀', seed: '#eab347', tag: '暖调明快' },
  { id: 'ryo-indigo', name: '凉蓝深夜', seed: '#6a7ef5', tag: '深邃靛蓝' },
  { id: 'kita-coral', name: '喜多绯红', seed: '#ef6b6b', tag: '复古微醺' },
  { id: 'math-jade', name: '数摇青翠', seed: '#3ec99c', tag: '清澈松绿' },
];

const STORAGE_KEY = 'guitar-assist.theme.v1';

// ---- Color space math: sRGB <-> Linear RGB <-> OKLab <-> OKLCH (Björn Ottosson) ----
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

export function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [94, 168, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToOklch(hex: string): { L: number; C: number; H: number } {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = srgbToLinear(r8 / 255);
  const g = srgbToLinear(g8 / 255);
  const b = srgbToLinear(b8 / 255);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bVal = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const C = Math.sqrt(a * a + bVal * bVal);
  let H = (Math.atan2(bVal, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [r, g, bl];
}

function inGamut(r: number, g: number, b: number): boolean {
  return r >= -0.0005 && r <= 1.0005 && g >= -0.0005 && g <= 1.0005 && b >= -0.0005 && b <= 1.0005;
}

/**
 * Convert OKLCH to gamut-mapped sRGB hex (binary-searching chroma into sRGB gamut
 * so perceptual lightness L and hue H stay strictly faithful).
 */
export function oklchToHex(L: number, C: number, H: number): string {
  const hue = ((H % 360) + 360) % 360;
  let [r, g, b] = oklchToLinearRgb(L, C, hue);
  if (!inGamut(r, g, b)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      const [mr, mg, mb] = oklchToLinearRgb(L, mid, hue);
      if (inGamut(mr, mg, mb)) {
        lo = mid;
        r = mr;
        g = mg;
        b = mb;
      } else {
        hi = mid;
      }
    }
  }
  return rgbToHex(linearToSrgb(r) * 255, linearToSrgb(g) * 255, linearToSrgb(b) * 255);
}

/**
 * Generate a complete Material-You / Monet style tonal palette from a single key color.
 * - Neutral surfaces carry subtle chromatic tint of the seed hue (not dead gray).
 * - Secondary softens chroma on the same hue.
 * - Tertiary rotates hue by +58° for natural analogous harmony.
 * - Success / Danger are subtly harmonized in lightness for visual cohesion.
 */
export function generateMonetPalette(seedHex: string, mode: ThemeMode = 'dark'): MonetPalette {
  const { C: rawC, H } = hexToOklch(seedHex);
  const seedChroma = Math.max(0.05, Math.min(0.18, rawC));
  const neutralTint = Math.min(0.018, seedChroma * 0.14);
  const tertiaryHue = (H + 58) % 360;

  if (mode === 'light') {
    return {
      mode,
      seed: seedHex,
      bg: oklchToHex(0.968, neutralTint * 0.7, H),
      surface: oklchToHex(0.945, neutralTint * 0.95, H),
      surfaceElevated: oklchToHex(0.985, neutralTint * 0.5, H),
      surfaceHigh: oklchToHex(0.908, neutralTint * 1.15, H),
      border: oklchToHex(0.825, neutralTint * 1.4, H),
      borderSubtle: oklchToHex(0.885, neutralTint * 1.1, H),
      text: oklchToHex(0.21, neutralTint * 1.2, H),
      textMuted: oklchToHex(0.43, neutralTint * 1.5, H),
      textDim: oklchToHex(0.56, neutralTint * 1.2, H),

      primary: oklchToHex(0.52, Math.max(0.11, seedChroma * 0.95), H),
      primaryHover: oklchToHex(0.46, Math.max(0.11, seedChroma * 0.95), H),
      onPrimary: oklchToHex(0.985, 0.008, H),
      primaryContainer: oklchToHex(0.895, Math.min(0.075, seedChroma * 0.52), H),
      onPrimaryContainer: oklchToHex(0.26, Math.min(0.09, seedChroma * 0.7), H),

      secondary: oklchToHex(0.48, Math.min(0.055, seedChroma * 0.42), H),
      secondaryContainer: oklchToHex(0.905, Math.min(0.038, seedChroma * 0.3), H),
      onSecondaryContainer: oklchToHex(0.27, Math.min(0.05, seedChroma * 0.4), H),

      tertiary: oklchToHex(0.51, Math.max(0.095, seedChroma * 0.8), tertiaryHue),
      tertiaryContainer: oklchToHex(0.9, Math.min(0.065, seedChroma * 0.48), tertiaryHue),
      onTertiaryContainer: oklchToHex(0.26, Math.min(0.08, seedChroma * 0.65), tertiaryHue),

      success: oklchToHex(0.52, 0.135, 156),
      successContainer: oklchToHex(0.91, 0.055, 156),
      onSuccessContainer: oklchToHex(0.27, 0.08, 156),

      danger: oklchToHex(0.54, 0.165, 22),
      dangerContainer: oklchToHex(0.91, 0.055, 22),
      onDangerContainer: oklchToHex(0.3, 0.11, 22),
    };
  }

  // Dark Monet Tonal Palette (rich tinted obsidian surfaces + luminous pastel-vivid roles)
  return {
    mode,
    seed: seedHex,
    bg: oklchToHex(0.145, neutralTint * 0.95, H),
    surface: oklchToHex(0.19, neutralTint * 1.15, H),
    surfaceElevated: oklchToHex(0.165, neutralTint * 1.05, H),
    surfaceHigh: oklchToHex(0.24, neutralTint * 1.35, H),
    border: oklchToHex(0.305, neutralTint * 1.5, H),
    borderSubtle: oklchToHex(0.245, neutralTint * 1.2, H),
    text: oklchToHex(0.935, neutralTint * 0.75, H),
    textMuted: oklchToHex(0.745, neutralTint * 1.15, H),
    textDim: oklchToHex(0.575, neutralTint * 1.05, H),

    primary: oklchToHex(0.79, Math.max(0.105, Math.min(0.145, seedChroma * 0.92)), H),
    primaryHover: oklchToHex(0.84, Math.max(0.105, Math.min(0.145, seedChroma * 0.92)), H),
    onPrimary: oklchToHex(0.21, Math.min(0.065, seedChroma * 0.5), H),
    primaryContainer: oklchToHex(0.31, Math.min(0.08, seedChroma * 0.56), H),
    onPrimaryContainer: oklchToHex(0.92, Math.min(0.065, seedChroma * 0.48), H),

    secondary: oklchToHex(0.76, Math.min(0.05, seedChroma * 0.38), H),
    secondaryContainer: oklchToHex(0.275, Math.min(0.036, seedChroma * 0.28), H),
    onSecondaryContainer: oklchToHex(0.89, Math.min(0.038, seedChroma * 0.3), H),

    tertiary: oklchToHex(0.79, Math.max(0.095, Math.min(0.135, seedChroma * 0.85)), tertiaryHue),
    tertiaryContainer: oklchToHex(0.305, Math.min(0.07, seedChroma * 0.5), tertiaryHue),
    onTertiaryContainer: oklchToHex(0.92, Math.min(0.06, seedChroma * 0.45), tertiaryHue),

    success: oklchToHex(0.78, 0.135, 158),
    successContainer: oklchToHex(0.29, 0.065, 158),
    onSuccessContainer: oklchToHex(0.91, 0.065, 158),

    danger: oklchToHex(0.74, 0.155, 20),
    dangerContainer: oklchToHex(0.3, 0.075, 20),
    onDangerContainer: oklchToHex(0.92, 0.065, 20),
  };
}

export function applyMonetTheme(config: ThemeConfig): MonetPalette {
  const palette = generateMonetPalette(config.seed, config.mode);
  const root = document.documentElement;

  root.classList.toggle('dark', config.mode === 'dark');
  root.style.colorScheme = config.mode;

  const vars: Record<string, string> = {
    '--ga-bg': palette.bg,
    '--ga-surface': palette.surface,
    '--ga-surface-elevated': palette.surfaceElevated,
    '--ga-surface-high': palette.surfaceHigh,
    '--ga-border': palette.border,
    '--ga-border-subtle': palette.borderSubtle,
    '--ga-text': palette.text,
    '--ga-text-muted': palette.textMuted,
    '--ga-text-dim': palette.textDim,
    '--ga-primary': palette.primary,
    '--ga-primary-hover': palette.primaryHover,
    '--ga-on-primary': palette.onPrimary,
    '--ga-primary-container': palette.primaryContainer,
    '--ga-on-primary-container': palette.onPrimaryContainer,
    '--ga-secondary': palette.secondary,
    '--ga-secondary-container': palette.secondaryContainer,
    '--ga-on-secondary-container': palette.onSecondaryContainer,
    '--ga-tertiary': palette.tertiary,
    '--ga-tertiary-container': palette.tertiaryContainer,
    '--ga-on-tertiary-container': palette.onTertiaryContainer,
    '--ga-success': palette.success,
    '--ga-success-container': palette.successContainer,
    '--ga-on-success-container': palette.onSuccessContainer,
    '--ga-danger': palette.danger,
    '--ga-danger-container': palette.dangerContainer,
    '--ga-on-danger-container': palette.onDangerContainer,
  };

  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', palette.bg);
  }

  return palette;
}

export function loadSavedTheme(): ThemeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemeConfig>;
      if (parsed.seed && /^#[0-9a-fA-F]{6}$/.test(parsed.seed)) {
        return {
          seed: parsed.seed,
          mode: parsed.mode === 'light' ? 'light' : 'dark',
          extractedPalette: Array.isArray(parsed.extractedPalette) ? parsed.extractedPalette : undefined,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { seed: THEME_PRESETS[0].seed, mode: 'dark' };
}

export function saveThemeConfig(config: ThemeConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

/**
 * Wallpaper Key-Color Quantizer (Monet-style):
 * Samples downscaled wallpaper pixels into 36 hue buckets, scores by
 * chroma * population (filtering out low-chroma grays & extreme highlights/shadows),
 * and selects up to 4 well-separated harmonious seed colors.
 */
export async function extractKeyColorsFromImage(file: File): Promise<string[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片文件'));
      el.src = url;
    });

    const maxDim = 96;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 取色');

    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    // 36 hue bins (10 degrees each)
    const bins = Array.from({ length: 36 }, () => ({
      weight: 0,
      sumL: 0,
      sumC: 0,
      sumCos: 0,
      sumSin: 0,
    }));

    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < 180) continue;
      const hex = rgbToHex(data[i], data[i + 1], data[i + 2]);
      const { L, C, H } = hexToOklch(hex);
      // Skip near-black, near-white, and dull gray pixels
      if (L < 0.16 || L > 0.92 || C < 0.035) continue;

      const idx = Math.floor(((H % 360) + 360) % 360 / 10) % 36;
      const wScore = Math.pow(C, 1.35) * (1 - Math.abs(L - 0.62) * 0.7);
      const rad = (H * Math.PI) / 180;
      bins[idx].weight += wScore;
      bins[idx].sumL += L * wScore;
      bins[idx].sumC += C * wScore;
      bins[idx].sumCos += Math.cos(rad) * wScore;
      bins[idx].sumSin += Math.sin(rad) * wScore;
    }

    const candidates = bins
      .filter((b) => b.weight > 0)
      .map((b) => {
        const avgL = b.sumL / b.weight;
        const avgC = b.sumC / b.weight;
        let avgH = (Math.atan2(b.sumSin, b.sumCos) * 180) / Math.PI;
        if (avgH < 0) avgH += 360;
        return { weight: b.weight, L: avgL, C: avgC, H: avgH };
      })
      .sort((a, b) => b.weight - a.weight);

    const chosen: { H: number; hex: string }[] = [];
    for (const cand of candidates) {
      const tooClose = chosen.some((c) => {
        const diff = Math.abs(c.H - cand.H);
        return Math.min(diff, 360 - diff) < 32;
      });
      if (tooClose) continue;
      // Normalize seed lightness & chroma into a vivid, usable Monet key color
      const seedHex = oklchToHex(
        Math.max(0.58, Math.min(0.74, cand.L)),
        Math.max(0.11, Math.min(0.18, cand.C * 1.1)),
        cand.H
      );
      chosen.push({ H: cand.H, hex: seedHex });
      if (chosen.length >= 4) break;
    }

    if (chosen.length === 0) {
      return [THEME_PRESETS[0].seed];
    }
    return chosen.map((c) => c.hex);
  } finally {
    URL.revokeObjectURL(url);
  }
}
