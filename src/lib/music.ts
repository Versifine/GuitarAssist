import type { TuningConfig } from '../types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const FLAT_TO_SHARP: Record<string, string> = {
  Db: 'C#',
  Eb: 'D#',
  Gb: 'F#',
  Ab: 'G#',
  Bb: 'A#',
};

export const TUNING_PRESETS: TuningConfig[] = [
  { name: 'Standard E', referenceHz: 440, strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { name: 'Half-Step Down (Eb)', referenceHz: 440, strings: ['D#2', 'G#2', 'C#3', 'F#3', 'A#3', 'D#4'] },
  { name: 'Drop D', referenceHz: 440, strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { name: 'Math Rock (FACGCE)', referenceHz: 440, strings: ['F2', 'A2', 'C3', 'G3', 'C4', 'E4'] },
];

export interface OverlayPreset {
  id: string;
  label: string;
  intervals: number[]; // semitones from root
}

export const OVERLAY_PRESETS: OverlayPreset[] = [
  { id: 'root', label: '仅根音定位', intervals: [0] },
  { id: 'power', label: '强力和弦 (1-5)', intervals: [0, 7] },
  { id: 'octave', label: '八度 / 根音', intervals: [0] },
  { id: 'minor-pent', label: '小调五声音阶', intervals: [0, 3, 5, 7, 10] },
  { id: 'major', label: '自然大调音阶', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', label: '自然小调音阶', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'maj7', label: 'Maj7 色彩和弦内音', intervals: [0, 4, 7, 11] },
  { id: 'add9', label: 'Add9 色彩和弦内音', intervals: [0, 2, 4, 7] },
];

export function noteNameToMidi(noteStr: string): number {
  const match = /^([A-G])([#b]?)([0-7])$/.exec(noteStr.trim());
  if (!match) return 69;
  const [, letter, accidental, octStr] = match;
  let pitchClassName = `${letter}${accidental}`;
  if (FLAT_TO_SHARP[pitchClassName]) {
    pitchClassName = FLAT_TO_SHARP[pitchClassName];
  }
  const pc = NOTE_NAMES.indexOf(pitchClassName as (typeof NOTE_NAMES)[number]);
  const octave = Number(octStr);
  return (octave + 1) * 12 + pc;
}

export function midiToNoteName(midi: number): { name: string; octave: number; fullName: string; pitchClass: number } {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const name = NOTE_NAMES[pitchClass];
  return { name, octave, fullName: `${name}${octave}`, pitchClass };
}

export function midiToFreq(midi: number, referenceHz = 440): number {
  return referenceHz * Math.pow(2, (midi - 69) / 12);
}

export function freqToNoteInfo(freq: number, referenceHz = 440) {
  const midiFloat = 69 + 12 * Math.log2(freq / referenceHz);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const { name, octave, fullName, pitchClass } = midiToNoteName(midi);
  const targetFreq = midiToFreq(midi, referenceHz);
  return { midi, name, octave, fullName, pitchClass, cents, targetFreq, freq };
}

/**
 * stringNum: 1 = high E (1st string), 6 = low E (6th string)
 * tuningStrings: index 0 = 6th string, index 5 = 1st string
 */
export function stringFretToMidi(
  stringNum: number,
  fret: number,
  tuningStrings: readonly string[] = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']
): number {
  const idx = 6 - stringNum;
  const openNote = tuningStrings[idx] || 'E2';
  return noteNameToMidi(openNote) + fret;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
