import { freqToNoteInfo } from './music';

export interface TunerReading {
  frequency: number;
  rms: number;
  noteName: string;
  octave: number;
  fullName: string;
  cents: number;
  targetFreq: number;
}

/**
 * Autocorrelation pitch detector optimized for electric guitar (unplugged & amped).
 * Covers ~60 Hz (below Drop C) up to ~1250 Hz.
 */
function detectPitchAutocorrelate(buf: Float32Array, sampleRate: number): { freq: number | null; rms: number } {
  const SIZE = buf.length;
  let rms = 0;
  for (let i = 0; i < SIZE; i++) {
    const v = buf[i];
    rms += v * v;
  }
  rms = Math.sqrt(rms / SIZE);

  if (rms < 0.006) {
    return { freq: null, rms };
  }

  // Trim quiet edges for cleaner correlation
  let r1 = 0;
  let r2 = SIZE - 1;
  const threshold = 0.15 * rms;
  for (let i = 0; i < SIZE / 2; i++) {
    if (Math.abs(buf[i]) >= threshold) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < SIZE / 2; i++) {
    if (Math.abs(buf[SIZE - i]) >= threshold) {
      r2 = SIZE - i;
      break;
    }
  }

  const trimmed = buf.subarray(r1, r2);
  const len = trimmed.length;
  if (len < 256) return { freq: null, rms };

  const minLag = Math.max(16, Math.floor(sampleRate / 1250));
  const maxLag = Math.min(len - 1, Math.floor(sampleRate / 60));

  const corr = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < len - lag; i++) {
      sum += trimmed[i] * trimmed[i + lag];
    }
    corr[lag] = sum;
  }

  // Compute zero-lag energy to verify periodicity confidence
  let zeroLag = 0;
  for (let i = 0; i < len; i++) {
    zeroLag += trimmed[i] * trimmed[i];
  }

  // Find first dip then global peak
  let d = minLag;
  while (d + 1 < maxLag && corr[d] > corr[d + 1]) {
    d++;
  }

  let bestLag = -1;
  let bestVal = -Infinity;
  for (let lag = d; lag <= maxLag; lag++) {
    if (corr[lag] > bestVal) {
      bestVal = corr[lag];
      bestLag = lag;
    }
  }

  if (bestLag <= minLag || bestLag >= maxLag || bestVal < zeroLag * 0.25) {
    return { freq: null, rms };
  }

  // Parabolic interpolation around bestLag
  const y1 = corr[bestLag - 1];
  const y2 = corr[bestLag];
  const y3 = corr[bestLag + 1];
  const denom = 2 * (2 * y2 - y1 - y3);
  const shift = denom !== 0 ? (y3 - y1) / denom : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, shift));

  const freq = sampleRate / refinedLag;
  if (freq < 60 || freq > 1250 || !Number.isFinite(freq)) {
    return { freq: null, rms };
  }
  return { freq, rms };
}

export class MicTuner {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private buffer: Float32Array<ArrayBuffer> | null = null;
  private smoothedFreq: number | null = null;
  private referenceHz = 440;

  public async start(
    onReading: (reading: TunerReading | null, rms: number) => void,
    options: { gain?: number; referenceHz?: number } = {}
  ) {
    this.stop();
    this.referenceHz = options.referenceHz ?? 440;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器上下文不支持麦克风（安卓局域网访问请使用 HTTPS 地址）');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = options.gain ?? 3.0;

    // Gentle highpass to strip 50Hz room rumble while preserving low E2 (82.4 Hz)
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 60;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.buffer = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

    source.connect(hp);
    hp.connect(this.gainNode);
    this.gainNode.connect(this.analyser);

    const loop = () => {
      if (!this.analyser || !this.buffer || !this.ctx) return;
      this.analyser.getFloatTimeDomainData(this.buffer);
      const { freq, rms } = detectPitchAutocorrelate(this.buffer, this.ctx.sampleRate);

      if (freq) {
        if (this.smoothedFreq === null || Math.abs(freq - this.smoothedFreq) / this.smoothedFreq > 0.06) {
          this.smoothedFreq = freq;
        } else {
          this.smoothedFreq = this.smoothedFreq * 0.72 + freq * 0.28;
        }
        const info = freqToNoteInfo(this.smoothedFreq, this.referenceHz);
        onReading(
          {
            frequency: this.smoothedFreq,
            rms,
            noteName: info.name,
            octave: info.octave,
            fullName: info.fullName,
            cents: info.cents,
            targetFreq: info.targetFreq,
          },
          rms
        );
      } else {
        this.smoothedFreq = null;
        onReading(null, rms);
      }

      this.rafId = window.requestAnimationFrame(loop);
    };

    this.rafId = window.requestAnimationFrame(loop);
  }

  public setGain(value: number) {
    if (this.gainNode) {
      this.gainNode.gain.value = value;
    }
  }

  public setReferenceHz(hz: number) {
    this.referenceHz = hz;
  }

  public stop() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.gainNode = null;
    this.analyser = null;
    this.smoothedFreq = null;
  }
}
