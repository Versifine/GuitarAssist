import type { TabPattern } from '../types';
import { midiToFreq, stringFretToMidi } from './music';

export type BeatState = 'accent' | 'normal' | 'mute';
export type DrumPattern = 'click' | 'rock-8' | 'jrock-16' | 'math-groove' | 'none';

export interface AudioMixerSettings {
  master: number; // 0..1.5
  click: number; // 0..1.5
  kick: number; // 0..1.5 (Kick + Toms)
  snare: number; // 0..1.5 (Snare + Ghost)
  cymbals: number; // 0..1.5 (Hi-Hat, Ride, Crash)
  guitar: number; // 0..1.5 (TAB pluck, Fretboard, Chords, Dead-note mute)
  reverb: number; // 0..1.5 (Studio room ambience)
}

export const DEFAULT_MIXER: AudioMixerSettings = {
  master: 0.85,
  click: 1.0,
  kick: 1.0,
  snare: 1.0,
  cymbals: 0.85,
  guitar: 1.0,
  reverb: 1.0,
};

export interface EngineTickEvent {
  isCountIn: boolean;
  countInRemaining: number;
  bar: number;
  beat: number;
  subIndex: number;
  tabStep: number | null;
  isGapMuted: boolean;
  bpm: number;
}

export interface AudioEngineConfig {
  bpm: number;
  beatsPerBar: number;
  subdivision: 1 | 2 | 3 | 4;
  beatStates: BeatState[];
  drumPattern: DrumPattern;
  drumFills: boolean;
  countIn: boolean;
  volume: number; // 0..1.5 (synced with mixer.master)
  mixer: AudioMixerSettings;
  gapClick: {
    enabled: boolean;
    playBars: number;
    muteBars: number;
  };
  speedRamp: {
    enabled: boolean;
    stepBpm: number;
    everyBars: number;
    maxBpm: number;
  };
  tab?: TabPattern | null;
  fretOffset: number;
  playTabAudio: boolean;
  tuningStrings: readonly string[];
  referenceHz: number;
}

interface DrumHitSpec {
  kick?: number; // velocity 0..1
  snare?: number;
  ghostSnare?: number;
  chh?: number; // closed hi-hat
  ohh?: number; // open hi-hat
  ride?: number;
  crash?: number;
  tomHigh?: number;
  tomMid?: number;
  tomFloor?: number;
}

/**
 * Generates a short natural studio room impulse response (0.42s damped stereo noise)
 * so drums and plucked guitar sit in a warm acoustic space instead of sounding dry/plastic.
 */
function createStudioRoomIR(ctx: AudioContext): AudioBuffer {
  const duration = 0.42;
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Fast pre-delay + smooth exponential decay
      const env = i < 140 ? (i / 140) * 0.4 : Math.pow(1 - t, 3.2);
      const white = Math.random() * 2 - 1;
      // One-pole lowpass darkening the tail like wooden studio walls
      lp = lp * 0.62 + white * 0.38;
      data[i] = lp * env * 0.55;
    }
  }
  return buffer;
}

/**
 * Soft warm saturation curve for subtle analog punch on kick/guitar.
 */
function createWarmSaturationCurve(): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
  }
  return curve;
}

/**
 * Physical Modeling Plucked Electric Guitar String (Karplus-Strong with 1st-order
 * all-pass fractional delay for <0.5 cent tuning accuracy across the entire neck).
 */
function synthesizeGuitarStringBuffer(
  ctx: AudioContext,
  freq: number,
  durationSec: number,
  palmMuted: boolean
): AudioBuffer {
  const sr = ctx.sampleRate;
  const numSamples = Math.max(256, Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(1, numSamples, sr);
  const out = buf.getChannelData(0);

  // Exact delay length accounting for 0.5 sample group delay of the 2-point loop filter
  const exactDelay = Math.max(4, sr / freq - 0.5);
  const intDelay = Math.floor(exactDelay);
  const frac = exactDelay - intDelay;
  // All-pass coefficient for fractional delay
  const apCoeff = (1 - frac) / (1 + frac);

  const ring = new Float32Array(intDelay);

  // Build pick-shaped excitation burst:
  // Filtered noise + slight pick-position comb (picking ~17% from bridge)
  const rawNoise = new Float32Array(intDelay);
  let lpState = 0;
  const pickSmooth = palmMuted ? 0.65 : 0.32;
  for (let i = 0; i < intDelay; i++) {
    const n = Math.random() * 2 - 1;
    lpState = lpState * pickSmooth + n * (1 - pickSmooth);
    rawNoise[i] = lpState;
  }

  // Pick-position comb subtraction (authentic electric guitar midrange character)
  const pickOffset = Math.max(1, Math.round(intDelay * 0.17));
  let dcMean = 0;
  for (let i = 0; i < intDelay; i++) {
    const comb = rawNoise[i] - 0.62 * rawNoise[(i - pickOffset + intDelay) % intDelay];
    ring[i] = comb;
    dcMean += comb;
  }
  dcMean /= intDelay;
  for (let i = 0; i < intDelay; i++) {
    ring[i] -= dcMean;
  }

  // Frequency-dependent decay so low strings sustain warmly and high strings sing naturally
  const baseDecay = palmMuted
    ? 0.915
    : Math.min(0.9968, 0.9915 + Math.min(0.005, (freq / 650) * 0.0038));

  // Brightness / damping blend in the loop lowpass filter
  const dampBlend = palmMuted ? 0.68 : 0.46;

  let prevSample = 0;
  let apPrevIn = 0;
  let apPrevOut = 0;
  let ptr = 0;

  // Pickup EQ one-pole states (warm bridge/neck electric tone)
  let eqLp = 0;
  let eqHpPrevIn = 0;
  let eqHpPrevOut = 0;

  for (let i = 0; i < numSamples; i++) {
    const cur = ring[ptr];
    // One-pole string damping filter
    const filtered = (cur * (1 - dampBlend) + prevSample * dampBlend) * baseDecay;
    prevSample = cur;

    // Fractional all-pass interpolation for dead-accurate pitch
    const apOut = apCoeff * (filtered - apPrevOut) + apPrevIn;
    apPrevIn = filtered;
    apPrevOut = apOut;

    ring[ptr] = apOut;
    ptr = (ptr + 1) % intDelay;

    // Soft attack shaping (first 2ms) + release fade (last 30ms) to avoid clicks
    let env = 1;
    const attackSamples = Math.floor(sr * 0.0022);
    const releaseSamples = Math.floor(sr * 0.032);
    if (i < attackSamples) env = i / attackSamples;
    else if (i > numSamples - releaseSamples) env = (numSamples - i) / releaseSamples;

    // Warm electric pickup tone shaping (gentle high roll-off + remove sub-DC)
    eqLp = eqLp * 0.28 + apOut * 0.72;
    const hpOut = eqLp - eqHpPrevIn + 0.995 * eqHpPrevOut;
    eqHpPrevIn = eqLp;
    eqHpPrevOut = hpOut;

    out[i] = Math.tanh(hpOut * 1.35) * env;
  }

  return buf;
}

/**
 * Computes a complete, musical drum hit specification for ANY time signature
 * (3/4, 4/4, 5/4, 6/4, 7/4, or arbitrary N/4) on a 16th-note grid (pos16 = 0..3 within each beat),
 * with 4-bar phrasing (Crash on bar 1, Open Hat turnarounds, Ghost snares, and Bar-4 Tom fills).
 */
function getMeterAwareDrumHit(
  pattern: Exclude<DrumPattern, 'click' | 'none'>,
  beatsPerBar: number,
  bar: number,
  beat: number,
  pos16: 0 | 1 | 2 | 3,
  enableFills: boolean
): DrumHitSpec {
  const hit: DrumHitSpec = {};
  const barInPhrase = bar % 4; // 0, 1, 2, 3
  const isLastBeat = beat === beatsPerBar - 1;
  const isFillBar = enableFills && barInPhrase === 3;

  // Crash cymbal at the start of every 4-bar phrase
  if (barInPhrase === 0 && beat === 0 && pos16 === 0) {
    hit.crash = 0.68;
  }

  // Musical Bar-4 Tom & Snare Fill on the final beat (or final 1.5 beats for >=4/4)
  if (isFillBar) {
    if (pattern === 'rock-8' && isLastBeat) {
      if (pos16 === 0) hit.snare = 0.78;
      if (pos16 === 2) hit.tomHigh = 0.82;
      if (pos16 === 3) hit.tomMid = 0.8;
      return hit;
    }
    if ((pattern === 'jrock-16' || pattern === 'math-groove') && isLastBeat) {
      if (pos16 === 0) hit.snare = 0.86;
      if (pos16 === 1) hit.tomHigh = 0.76;
      if (pos16 === 2) hit.tomMid = 0.8;
      if (pos16 === 3) hit.tomFloor = 0.88;
      return hit;
    }
    // Lead-in accent on beat before last beat in 4/4+ J-Rock
    if (pattern === 'jrock-16' && beatsPerBar >= 4 && beat === beatsPerBar - 2 && pos16 === 2) {
      hit.snare = 0.72;
      hit.kick = 0.65;
      return hit;
    }
  }

  // ---- Determine backbeat snare positions & kick accents by meter ----
  // Grouping strategy:
  //   3/4 -> [3]        snare on 2 (beat 1) or 3 (beat 2)
  //   4/4 -> [2+2]      snare on 2 & 4 (beats 1, 3)
  //   5/4 -> [3+2]      kick on 1, 4 (beats 0, 3); snare on 3 & 5 (beats 2, 4)
  //   6/4 -> [3+3]      kick on 1, 4 (beats 0, 3); snare on 2.5/3 & 5/6 (beats 1, 4)
  //   7/4 -> [4+3]      kick on 1, 5 (beats 0, 4); snare on 2, 4, 6 (beats 1, 3, 5)
  //   N/4 -> alternating 2-beat cells with strong beat 1
  const isSnareBeat = (() => {
    if (beatsPerBar === 3) return beat === 2;
    if (beatsPerBar === 4) return beat === 1 || beat === 3;
    if (beatsPerBar === 5) return beat === 2 || beat === 4;
    if (beatsPerBar === 6) return beat === 2 || beat === 5;
    if (beatsPerBar === 7) return beat === 1 || beat === 3 || beat === 5;
    return beat % 2 === 1;
  })();

  const isPrimaryKickBeat = (() => {
    if (beatsPerBar === 3) return beat === 0;
    if (beatsPerBar === 4) return beat === 0 || beat === 2;
    if (beatsPerBar === 5) return beat === 0 || beat === 3;
    if (beatsPerBar === 6) return beat === 0 || beat === 3;
    if (beatsPerBar === 7) return beat === 0 || beat === 2 || beat === 4;
    return beat % 2 === 0;
  })();

  // ---- Pattern 1: ROCK-8 (Driving 8-beat rock across ALL meters) ----
  if (pattern === 'rock-8') {
    if (pos16 === 0 || pos16 === 2) {
      // Open hi-hat lift on the very last "&" of bars 2 & 4
      if (isLastBeat && pos16 === 2 && barInPhrase % 2 === 1) {
        hit.ohh = 0.42;
      } else if (!hit.crash) {
        // Humanized breathing hi-hat velocity
        hit.chh = pos16 === 0 ? (beat === 0 ? 0.44 : 0.34) : 0.21;
      }
    }

    if (isPrimaryKickBeat && pos16 === 0) {
      hit.kick = beat === 0 ? 0.92 : 0.78;
    }
    // Driving syncopated "&" kick before second snare or turnaround
    if (
      pos16 === 2 &&
      ((beatsPerBar === 4 && beat === 2) ||
        (beatsPerBar === 3 && beat === 1) ||
        (beatsPerBar === 5 && (beat === 1 || beat === 3)) ||
        (beatsPerBar === 6 && (beat === 1 || beat === 4)) ||
        (beatsPerBar === 7 && (beat === 2 || beat === 6)) ||
        (beatsPerBar > 7 && beat === beatsPerBar - 2))
    ) {
      hit.kick = 0.72;
    }

    if (isSnareBeat && pos16 === 0) {
      hit.snare = 0.85;
    }
    return hit;
  }

  // ---- Pattern 2: JROCK-16 (Energetic Bocchi / Kessoku Band anime rock!) ----
  if (pattern === 'jrock-16') {
    // Crisp 16th hi-hats with strong musical accent shape (1 e & a)
    if (isLastBeat && pos16 === 2 && barInPhrase % 2 === 1) {
      hit.ohh = 0.46;
    } else if (!hit.crash) {
      const hatCurve = [0.42, 0.14, 0.28, 0.16];
      hit.chh = hatCurve[pos16] * (beat === 0 ? 1.12 : 1);
    }

    // Driving double-kick / syncopated anime kick
    if (isPrimaryKickBeat && pos16 === 0) {
      hit.kick = beat === 0 ? 0.95 : 0.8;
    }
    // Signature J-Rock "da-da" 16th pickup kicks
    if ((beat === 0 && pos16 === 3) || (isSnareBeat && pos16 === 2) || (isLastBeat && pos16 === 3 && !isFillBar)) {
      hit.kick = 0.72;
    }
    if (beatsPerBar >= 5 && beat === beatsPerBar - 2 && pos16 === 2) {
      hit.kick = 0.74;
    }

    // Punchy backbeat snare + subtle 16th ghost notes
    if (isSnareBeat && pos16 === 0) {
      hit.snare = 0.9;
    } else if (
      (pos16 === 3 && !isSnareBeat && beat > 0) ||
      (pos16 === 1 && isSnareBeat)
    ) {
      hit.ghostSnare = 0.24;
    }
    return hit;
  }

  // ---- Pattern 3: MATH-GROOVE (Crisp Ride + syncopated kicks + ghost notes — shines in 4/4, 5/4, 7/4!) ----
  if (!hit.crash) {
    // Shimmering Ride cymbal on 8ths with syncopated bell-like pulse
    if (pos16 === 0) hit.ride = beat === 0 ? 0.54 : 0.4;
    else if (pos16 === 2) hit.ride = 0.27;
    else if (pos16 === 3 && beat % 2 === 0) hit.chh = 0.18;
  }

  if (beat === 0 && pos16 === 0) {
    hit.kick = 0.92;
  } else if (
    (beat === 1 && pos16 === 2) ||
    (beat === 2 && pos16 === 3 && beatsPerBar >= 4) ||
    (beat === 3 && pos16 === 0 && beatsPerBar === 5) ||
    (beat === 4 && pos16 === 0 && beatsPerBar >= 6) ||
    (beat === 5 && pos16 === 2 && beatsPerBar >= 7)
  ) {
    hit.kick = 0.76;
  }

  // Syncopated snare & funky ghost notes
  if (isSnareBeat && pos16 === 0) {
    hit.snare = 0.84;
  } else if (
    (pos16 === 2 && beat === 0) ||
    (pos16 === 1 && isSnareBeat) ||
    (pos16 === 3 && isLastBeat)
  ) {
    hit.ghostSnare = 0.28;
  }

  return hit;
}

export class GuitarAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private saturationCurve: Float32Array<ArrayBuffer> | null = null;

  // Studio Master Bus & Per-Channel Sub-Buses
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private clickBus: GainNode | null = null;
  private kickBus: GainNode | null = null;
  private snareBus: GainNode | null = null;
  private cymbalBus: GainNode | null = null;
  private guitarBus: GainNode | null = null;
  private guitarCache = new Map<string, AudioBuffer>();

  private timerId: number | null = null;
  private isRunning = false;

  private nextNoteTime = 0;
  private currentStepInBar = 0;
  private currentBar = 0;
  private totalTabStep = 0;
  private countInBeatsLeft = 0;
  private activeTimeouts: number[] = [];

  private config: AudioEngineConfig;
  private onTick?: (ev: EngineTickEvent) => void;
  private onBpmChange?: (bpm: number) => void;

  constructor(initialConfig: Partial<AudioEngineConfig> = {}) {
    const mixer: AudioMixerSettings = {
      ...DEFAULT_MIXER,
      ...(initialConfig.mixer || {}),
    };
    this.config = {
      bpm: 80,
      beatsPerBar: 4,
      subdivision: 2,
      beatStates: ['accent', 'normal', 'normal', 'normal'],
      drumPattern: 'click',
      drumFills: true,
      countIn: false,
      volume: mixer.master,
      mixer,
      gapClick: { enabled: false, playBars: 3, muteBars: 1 },
      speedRamp: { enabled: false, stepBpm: 4, everyBars: 4, maxBpm: 140 },
      tab: null,
      fretOffset: 0,
      playTabAudio: true,
      tuningStrings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
      referenceHz: 440,
      ...initialConfig,
    };
  }

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      this.saturationCurve = createWarmSaturationCurve();

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -13;
      comp.knee.value = 18;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;

      const master = ctx.createGain();
      master.gain.value = this.config.mixer.master;

      // Safety output limiter so loudness boost (>100%) stays loud & clean without digital clipping
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 3;
      limiter.ratio.value = 18;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.06;

      const dry = ctx.createGain();
      dry.gain.value = 1.0;

      const revSend = ctx.createGain();
      revSend.gain.value = 0.22 * this.config.mixer.reverb;

      const convolver = ctx.createConvolver();
      convolver.buffer = createStudioRoomIR(ctx);

      const revFilter = ctx.createBiquadFilter();
      revFilter.type = 'lowpass';
      revFilter.frequency.value = 4200;

      dry.connect(comp);
      revSend.connect(convolver);
      convolver.connect(revFilter);
      revFilter.connect(comp);
      comp.connect(master);
      master.connect(limiter);
      limiter.connect(ctx.destination);

      this.dryBus = dry;
      this.reverbSend = revSend;
      this.masterGain = master;

      // Build independent sub-buses so mixer faders work live without restarting playback
      const makeBus = (gainVal: number, revRatio: number) => {
        const bus = ctx.createGain();
        bus.gain.value = gainVal;
        bus.connect(dry);
        if (revRatio > 0) {
          const send = ctx.createGain();
          send.gain.value = revRatio;
          bus.connect(send);
          send.connect(revSend);
        }
        return bus;
      };

      this.clickBus = makeBus(this.config.mixer.click, 0.06);
      this.kickBus = makeBus(this.config.mixer.kick, 0.16);
      this.snareBus = makeBus(this.config.mixer.snare, 0.34);
      this.cymbalBus = makeBus(this.config.mixer.cymbals, 0.28);
      this.guitarBus = makeBus(this.config.mixer.guitar, 0.24);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.syncMixerGains();
    return this.ctx;
  }

  private syncMixerGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const m = this.config.mixer;
    this.masterGain?.gain.setTargetAtTime(m.master, now, 0.015);
    this.clickBus?.gain.setTargetAtTime(m.click, now, 0.015);
    this.kickBus?.gain.setTargetAtTime(m.kick, now, 0.015);
    this.snareBus?.gain.setTargetAtTime(m.snare, now, 0.015);
    this.cymbalBus?.gain.setTargetAtTime(m.cymbals, now, 0.015);
    this.guitarBus?.gain.setTargetAtTime(m.guitar, now, 0.015);
    this.reverbSend?.gain.setTargetAtTime(0.22 * m.reverb, now, 0.015);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public updateConfig(partial: Partial<AudioEngineConfig>) {
    const nextMixer: AudioMixerSettings = {
      ...this.config.mixer,
      ...(partial.mixer || {}),
      ...(typeof partial.volume === 'number' && !partial.mixer ? { master: partial.volume } : {}),
    };
    this.config = {
      ...this.config,
      ...partial,
      mixer: nextMixer,
      volume: nextMixer.master,
    };
    this.syncMixerGains();
  }

  public setCallbacks(onTick?: (ev: EngineTickEvent) => void, onBpmChange?: (bpm: number) => void) {
    this.onTick = onTick;
    this.onBpmChange = onBpmChange;
  }

  public get running() {
    return this.isRunning;
  }

  public start() {
    const ctx = this.ensureContext();
    this.stop();
    this.isRunning = true;
    this.currentBar = 0;
    this.currentStepInBar = 0;
    this.totalTabStep = 0;
    this.countInBeatsLeft = this.config.countIn ? this.config.beatsPerBar : 0;
    this.nextNoteTime = ctx.currentTime + 0.06;

    this.timerId = window.setInterval(() => this.scheduler(), 25);
  }

  public stop() {
    this.isRunning = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const id of this.activeTimeouts) {
      window.clearTimeout(id);
    }
    this.activeTimeouts = [];
  }

  public dispose() {
    this.stop();
    this.guitarCache.clear();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private getEffectiveSubdivision(): number {
    const isGrooveDrum =
      this.config.drumPattern === 'rock-8' ||
      this.config.drumPattern === 'jrock-16' ||
      this.config.drumPattern === 'math-groove';

    if (this.config.tab) {
      // If a 16th-based groove is paired with an 8th-note TAB (stepsPerBeat=2),
      // run scheduler at 4 ticks/beat so drum fills & 16ths stay crisp while TAB steps advance every 2 ticks.
      if (isGrooveDrum && this.config.tab.stepsPerBeat === 2) return 4;
      if (isGrooveDrum && this.config.tab.stepsPerBeat === 1) return 4;
      return this.config.tab.stepsPerBeat;
    }
    if (isGrooveDrum) {
      return 4;
    }
    return this.config.subdivision;
  }

  private scheduler() {
    if (!this.ctx || !this.isRunning) return;
    const lookahead = 0.12;
    while (this.nextNoteTime < this.ctx.currentTime + lookahead) {
      this.scheduleNextTick(this.nextNoteTime);
    }
  }

  private scheduleNextTick(time: number) {
    const ctx = this.ctx!;
    const secondsPerBeat = 60 / this.config.bpm;

    if (this.countInBeatsLeft > 0) {
      const remaining = this.countInBeatsLeft;
      const countInBeatIdx = this.config.beatsPerBar - remaining;
      this.playWoodblockClick(time, countInBeatIdx === 0 ? 'countin-accent' : 'countin');
      this.scheduleUiCallback(time, {
        isCountIn: true,
        countInRemaining: remaining,
        bar: 0,
        beat: countInBeatIdx,
        subIndex: 0,
        tabStep: null,
        isGapMuted: false,
        bpm: this.config.bpm,
      });
      this.countInBeatsLeft -= 1;
      this.nextNoteTime += secondsPerBeat;
      return;
    }

    const sub = this.getEffectiveSubdivision();
    const stepsPerBar = this.config.beatsPerBar * sub;
    const stepInBar = this.currentStepInBar;
    const beat = Math.floor(stepInBar / sub);
    const subIndex = stepInBar % sub;
    const bar = this.currentBar;

    let isGapMuted = false;
    if (this.config.gapClick.enabled) {
      const cycle = Math.max(1, this.config.gapClick.playBars) + Math.max(1, this.config.gapClick.muteBars);
      isGapMuted = bar % cycle >= this.config.gapClick.playBars;
    }

    // Schedule metronome click or studio drums
    if (!isGapMuted) {
      if (this.config.drumPattern === 'click') {
        const beatState = this.config.beatStates[beat] || 'normal';
        if (subIndex === 0) {
          if (beatState !== 'mute') {
            this.playWoodblockClick(time, beatState === 'accent' ? 'accent' : 'normal');
          }
        } else if (this.config.subdivision > 1) {
          const stepStride = sub / this.config.subdivision;
          if (Number.isInteger(stepStride) && subIndex % stepStride === 0 && beatState !== 'mute') {
            this.playWoodblockClick(time, 'sub');
          }
        }
      } else if (this.config.drumPattern !== 'none') {
        // Map current subdivision tick onto 16th-note grid (0, 1, 2, 3)
        const mapped = (subIndex / sub) * 4;
        const pos16 = Math.round(mapped);
        if (Math.abs(mapped - pos16) < 0.01 && pos16 >= 0 && pos16 <= 3) {
          const hit = getMeterAwareDrumHit(
            this.config.drumPattern,
            this.config.beatsPerBar,
            bar,
            beat,
            pos16 as 0 | 1 | 2 | 3,
            this.config.drumFills
          );
          this.triggerDrumHit(time, hit);
        }
      }
    }

    // Schedule TAB playback (aligning sub -> tab.stepsPerBeat cleanly)
    let activeTabStep: number | null = null;
    if (this.config.tab) {
      const tabSub = this.config.tab.stepsPerBeat;
      const ratio = sub / tabSub;
      const isTabBoundary = Number.isInteger(ratio) ? subIndex % ratio === 0 : true;
      const tabLen = Math.max(1, this.config.tab.totalSteps);
      activeTabStep = this.totalTabStep % tabLen;

      if (isTabBoundary) {
        if (this.config.playTabAudio) {
          const matchingSteps = this.config.tab.steps.filter((s) => s.step === activeTabStep);
          for (const st of matchingSteps) {
            const noteDur = Math.max(0.28, (secondsPerBeat / tabSub) * 1.9);
            for (const note of st.notes) {
              if (note.fret === 'x' || note.technique === 'mute') {
                this.playMutedScratch(time, st.accent ? 0.95 : 0.72);
              } else {
                const shiftedFret = Math.max(0, Math.min(24, note.fret + this.config.fretOffset));
                const midi = stringFretToMidi(note.string, shiftedFret, this.config.tuningStrings);
                const freq = midiToFreq(midi, this.config.referenceHz);
                const isPm = Boolean(st.palmMute || note.technique === 'pm');
                this.playGuitarPluck(
                  freq,
                  time,
                  isPm ? Math.min(0.24, noteDur * 0.55) : Math.min(1.1, noteDur),
                  isPm,
                  st.accent ? 0.95 : 0.8
                );
              }
            }
          }
        }
        this.totalTabStep += 1;
      } else {
        // Keep highlighting the most recently triggered TAB step
        activeTabStep = (this.totalTabStep - 1 + tabLen) % tabLen;
      }
    }

    const scheduledBpm = this.config.bpm;
    this.scheduleUiCallback(time, {
      isCountIn: false,
      countInRemaining: 0,
      bar,
      beat,
      subIndex,
      tabStep: activeTabStep,
      isGapMuted,
      bpm: scheduledBpm,
    });

    this.nextNoteTime += secondsPerBeat / sub;
    this.currentStepInBar += 1;

    if (this.currentStepInBar >= stepsPerBar) {
      this.currentStepInBar = 0;
      this.currentBar += 1;

      if (
        this.config.speedRamp.enabled &&
        this.config.speedRamp.everyBars > 0 &&
        this.currentBar > 0 &&
        this.currentBar % this.config.speedRamp.everyBars === 0
      ) {
        const nextBpm = Math.min(
          this.config.speedRamp.maxBpm,
          this.config.bpm + this.config.speedRamp.stepBpm
        );
        if (nextBpm !== this.config.bpm) {
          this.config.bpm = nextBpm;
          const delayMs = Math.max(0, (this.nextNoteTime - ctx.currentTime) * 1000);
          const id = window.setTimeout(() => this.onBpmChange?.(nextBpm), delayMs);
          this.activeTimeouts.push(id);
        }
      }
    }
  }

  private scheduleUiCallback(time: number, ev: EngineTickEvent) {
    if (!this.ctx || !this.onTick) return;
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    const id = window.setTimeout(() => {
      if (this.isRunning) this.onTick?.(ev);
    }, delayMs);
    this.activeTimeouts.push(id);
  }

  private routeToBus(node: AudioNode, channel: 'click' | 'kick' | 'snare' | 'cymbals' | 'guitar') {
    const target =
      channel === 'click'
        ? this.clickBus
        : channel === 'kick'
        ? this.kickBus
        : channel === 'snare'
        ? this.snareBus
        : channel === 'cymbals'
        ? this.cymbalBus
        : this.guitarBus;
    if (target) {
      node.connect(target);
    } else if (this.dryBus) {
      node.connect(this.dryBus);
    }
  }

  private triggerDrumHit(time: number, hit: DrumHitSpec) {
    if (hit.kick) this.playKick(time, hit.kick);
    if (hit.snare) this.playSnare(time, hit.snare, false);
    if (hit.ghostSnare) this.playSnare(time, hit.ghostSnare, true);
    if (hit.chh) this.playMetallicHat(time, hit.chh, false);
    if (hit.ohh) this.playMetallicHat(time, hit.ohh, true);
    if (hit.ride) this.playRide(time, hit.ride);
    if (hit.crash) this.playCrash(time, hit.crash);
    if (hit.tomHigh) this.playTom(time, 215, 132, hit.tomHigh);
    if (hit.tomMid) this.playTom(time, 162, 98, hit.tomMid);
    if (hit.tomFloor) this.playTom(time, 118, 68, hit.tomFloor);
  }

  // ---- Warm Acoustic Woodblock Metronome Click ----
  private playWoodblockClick(time: number, kind: 'accent' | 'normal' | 'sub' | 'countin' | 'countin-accent') {
    const ctx = this.ctx!;
    let centerFreq = 980;
    let peak = 0.65;
    let dur = 0.032;

    if (kind === 'accent') {
      centerFreq = 1480;
      peak = 0.85;
      dur = 0.038;
    } else if (kind === 'sub') {
      centerFreq = 720;
      peak = 0.3;
      dur = 0.022;
    } else if (kind === 'countin-accent') {
      centerFreq = 1680;
      peak = 0.8;
      dur = 0.04;
    } else if (kind === 'countin') {
      centerFreq = 1220;
      peak = 0.6;
      dur = 0.032;
    }

    // Resonant woody sine body + short filtered transient tap
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(centerFreq, time);
    osc.frequency.exponentialRampToValueAtTime(centerFreq * 0.86, time + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peak, time + 0.0018);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(env);
    this.routeToBus(env, 'click');
    osc.start(time);
    osc.stop(time + dur + 0.01);

    if (this.noiseBuffer) {
      const tap = ctx.createBufferSource();
      tap.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(centerFreq * 1.4, time);
      bp.Q.setValueAtTime(4.5, time);
      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(peak * 0.45, time);
      tGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.012);
      tap.connect(bp);
      bp.connect(tGain);
      this.routeToBus(tGain, 'click');
      tap.start(time);
      tap.stop(time + 0.016);
    }
  }

  // ---- Studio Acoustic Kick (2-stage pitch sweep + warm saturation + beater click) ----
  private playKick(time: number, velocity = 0.85) {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.95 * velocity, time);

    // Body oscillator
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(168, time);
    osc.frequency.exponentialRampToValueAtTime(56, time + 0.032);
    osc.frequency.exponentialRampToValueAtTime(41, time + 0.19);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.001, time);
    bodyGain.gain.linearRampToValueAtTime(1.0, time + 0.003);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);

    // Warm saturation for punch on laptop/phone speakers
    const shaper = ctx.createWaveShaper();
    if (this.saturationCurve) shaper.curve = this.saturationCurve;

    osc.connect(bodyGain);
    bodyGain.connect(shaper);
    shaper.connect(out);
    osc.start(time);
    osc.stop(time + 0.26);

    // Crisp beater click transient (audible even on small speakers)
    if (this.noiseBuffer) {
      const click = ctx.createBufferSource();
      click.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2800, time);
      bp.Q.setValueAtTime(1.4, time);
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.28 * velocity, time);
      cGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.015);
      click.connect(bp);
      bp.connect(cGain);
      cGain.connect(out);
      click.start(time);
      click.stop(time + 0.02);
    }

    this.routeToBus(out, 'kick');
  }

  // ---- Studio Acoustic Snare (dual shell resonance + snappy wire rattle + ghost articulation) ----
  private playSnare(time: number, velocity = 0.8, ghost = false) {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.gain.setValueAtTime(velocity, time);

    const decay = ghost ? 0.065 : 0.17;

    // Snare wires (filtered noise + bright crispness)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(ghost ? 2200 : 1200, time);

      const peak = ctx.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.setValueAtTime(4200, time);
      peak.gain.setValueAtTime(4.5, time);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, time);
      nGain.gain.linearRampToValueAtTime(ghost ? 0.42 : 0.65, time + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

      noise.connect(hp);
      hp.connect(peak);
      peak.connect(nGain);
      nGain.connect(out);
      noise.start(time);
      noise.stop(time + decay + 0.02);
    }

    // Wooden shell fundamental + overtone
    const shell = ctx.createOscillator();
    shell.type = 'triangle';
    shell.frequency.setValueAtTime(ghost ? 235 : 208, time);
    shell.frequency.exponentialRampToValueAtTime(145, time + 0.065);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, time);
    sGain.gain.linearRampToValueAtTime(ghost ? 0.25 : 0.52, time + 0.002);
    sGain.gain.exponentialRampToValueAtTime(0.0001, time + (ghost ? 0.045 : 0.095));

    shell.connect(sGain);
    sGain.connect(out);
    shell.start(time);
    shell.stop(time + 0.11);

    this.routeToBus(out, 'snare');
  }

  // ---- Metallic Bronze Hi-Hat (6-oscillator inharmonic metallic bank + shaped shimmer) ----
  private playMetallicHat(time: number, velocity = 0.35, open = false) {
    const ctx = this.ctx!;
    const dur = open ? 0.28 : 0.048;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(velocity * 0.55, time + 0.002);
    out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(open ? 6200 : 7600, time);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(9800, time);
    bp.Q.setValueAtTime(0.9, time);

    // Classic metallic inharmonic partial ratios
    const ratios = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];
    const metalSum = ctx.createGain();
    metalSum.gain.value = 0.16;

    for (const r of ratios) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(r * 1.45, time);
      osc.connect(metalSum);
      osc.start(time);
      osc.stop(time + dur + 0.01);
    }

    metalSum.connect(bp);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.45;
      noise.connect(nGain);
      nGain.connect(bp);
      noise.start(time);
      noise.stop(time + dur + 0.01);
    }

    bp.connect(hp);
    hp.connect(out);
    this.routeToBus(out, 'cymbals');
  }

  // ---- Shimmering Ride Cymbal (bell ping + bronze wash) ----
  private playRide(time: number, velocity = 0.42) {
    const ctx = this.ctx!;
    const dur = 0.42;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(velocity * 0.45, time + 0.002);
    out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    // Crisp bronze stick-tip ping
    const ping = ctx.createOscillator();
    ping.type = 'triangle';
    ping.frequency.setValueAtTime(3420, time);
    const pGain = ctx.createGain();
    pGain.gain.setValueAtTime(0.28, time);
    pGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
    ping.connect(pGain);
    pGain.connect(out);
    ping.start(time);
    ping.stop(time + 0.09);

    // Metallic overtones
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(6400, time);
    bp.Q.setValueAtTime(1.1, time);

    const freqs = [587, 845, 1175, 1590, 2110];
    const sum = ctx.createGain();
    sum.gain.value = 0.14;
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(sum);
      osc.start(time);
      osc.stop(time + dur + 0.01);
    }
    sum.connect(bp);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.32;
      noise.connect(nGain);
      nGain.connect(bp);
      noise.start(time);
      noise.stop(time + dur + 0.01);
    }

    bp.connect(out);
    this.routeToBus(out, 'cymbals');
  }

  // ---- Crash Cymbal (Phrase 1 opener) ----
  private playCrash(time: number, velocity = 0.65) {
    const ctx = this.ctx!;
    const dur = 0.95;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(velocity * 0.42, time + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3400, time);

    const freqs = [312, 468, 635, 912, 1290, 1740];
    const sum = ctx.createGain();
    sum.gain.value = 0.12;
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(sum);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }
    sum.connect(hp);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.5;
      noise.connect(nGain);
      nGain.connect(hp);
      noise.start(time);
      noise.stop(time + dur + 0.02);
    }

    hp.connect(out);
    this.routeToBus(out, 'cymbals');
  }

  // ---- Tuned Acoustic Tom (High / Mid / Floor fills) ----
  private playTom(time: number, startHz: number, endHz: number, velocity = 0.8) {
    const ctx = this.ctx!;
    const dur = 0.24;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(endHz, time + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.78 * velocity, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(gain);
    this.routeToBus(gain, 'kick');
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  // ---- Physical-Modeled Electric Guitar Pluck (Karplus-Strong + Cache) ----
  public playGuitarPluck(
    freq: number,
    startTime?: number,
    duration = 0.85,
    palmMuted = false,
    velocity = 0.85
  ) {
    const ctx = this.ensureContext();
    const time = startTime ?? ctx.currentTime + 0.005;

    const cacheDur = palmMuted ? 0.34 : 1.15;
    const cacheKey = `${Math.round(freq * 10)}-${palmMuted ? 'pm' : 'open'}`;
    let buffer = this.guitarCache.get(cacheKey);
    if (!buffer) {
      buffer = synthesizeGuitarStringBuffer(ctx, freq, cacheDur, palmMuted);
      if (this.guitarCache.size > 120) {
        const oldestKey = this.guitarCache.keys().next().value;
        if (oldestKey) this.guitarCache.delete(oldestKey);
      }
      this.guitarCache.set(cacheKey, buffer);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    // Warm electric guitar amp/cab speaker filter (gentle presence + smooth top end)
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.setValueAtTime(palmMuted ? 420 : 1750, time);
    presence.gain.setValueAtTime(palmMuted ? 3.5 : 2.5, time);
    presence.Q.setValueAtTime(1.1, time);

    const cabLp = ctx.createBiquadFilter();
    cabLp.type = 'lowpass';
    cabLp.frequency.setValueAtTime(palmMuted ? 1150 : 4600, time);

    const env = ctx.createGain();
    const playDur = Math.min(cacheDur, Math.max(0.14, duration));
    const gainLevel = (palmMuted ? 0.85 : 0.72) * velocity;
    env.gain.setValueAtTime(gainLevel, time);
    env.gain.setValueAtTime(gainLevel, time + Math.max(0.04, playDur - 0.05));
    env.gain.exponentialRampToValueAtTime(0.0001, time + playDur);

    src.connect(presence);
    presence.connect(cabLp);
    cabLp.connect(env);
    this.routeToBus(env, 'guitar');

    src.start(time);
    src.stop(time + playDur + 0.02);
  }

  // ---- Realistic Percussive Dead-Note Guitar Mute ("chk!") ----
  public playMutedScratch(startTime?: number, velocity = 0.8) {
    const ctx = this.ensureContext();
    if (!this.noiseBuffer) return;
    const time = startTime ?? ctx.currentTime + 0.005;

    // Short damped string thud + pick scrape
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(190, time);
    thud.frequency.exponentialRampToValueAtTime(88, time + 0.032);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.32 * velocity, time);
    tGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.036);
    thud.connect(tGain);
    this.routeToBus(tGain, 'guitar');
    thud.start(time);
    thud.stop(time + 0.04);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1750, time);
    bp.Q.setValueAtTime(1.8, time);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.45 * velocity, time);
    nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.038);
    noise.connect(bp);
    bp.connect(nGain);
    this.routeToBus(nGain, 'guitar');
    noise.start(time);
    noise.stop(time + 0.045);
  }
}
