/**
 * Persistance locale des réglages (localStorage, avec sanitization).
 * Aucun compte, aucun envoi réseau.
 */

export const STORAGE_KEY = 'gammes:settings:v1';
export const STORAGE_VERSION = 1;
export const MIC_CALIBRATION_KEY = 'gammes:mic-calibration:v1';

export const MODES = ['notes', 'chords', 'degrees', 'songs'];
export const SCALE_MODES = ['major', 'minor'];
export const ANSWER_TYPES = ['notes', 'chords'];
export const DISPLAY_TYPES = ['degrees', 'chords'];
export const DETECTORS = ['builtin', 'basicpitch'];

export const DEFAULT_TIMER_SECONDS = 15;
export const MIN_TIMER_SECONDS = 1;
export const MAX_TIMER_SECONDS = 300;
export const DEFAULT_QUESTION_COUNT = 10;
export const MIN_QUESTION_COUNT = 1;
export const MAX_QUESTION_COUNT = 200;

export function clampTimerSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_TIMER_SECONDS;
  return Math.min(MAX_TIMER_SECONDS, Math.max(MIN_TIMER_SECONDS, Math.round(number)));
}

export function clampQuestionCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_QUESTION_COUNT;
  return Math.min(
    MAX_QUESTION_COUNT,
    Math.max(MIN_QUESTION_COUNT, Math.round(number)),
  );
}

export function sanitizeDegrees(raw) {
  if (!Array.isArray(raw)) return [1, 2, 3, 4, 5, 6, 7];
  const clean = [...new Set(raw.map(Number))].filter(
    (degree) => Number.isInteger(degree) && degree >= 1 && degree <= 7,
  );
  return clean.length > 0 ? clean.sort((a, b) => a - b) : [1];
}

export function defaultSettings() {
  return {
    version: STORAGE_VERSION,
    mode: 'notes',
    tonicPc: 0,
    scaleMode: 'major',
    degrees: [1, 2, 3, 4, 5, 6, 7],
    answerType: 'notes',
    displayType: 'degrees',
    detector: 'builtin',
    micEnabled: true,
    timerSeconds: DEFAULT_TIMER_SECONDS,
    questionCount: DEFAULT_QUESTION_COUNT,
    activeTab: 'config',
  };
}

export function sanitizeSettings(raw) {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const tonicPc = Number(raw.tonicPc);
  return {
    version: STORAGE_VERSION,
    mode: MODES.includes(raw.mode) ? raw.mode : base.mode,
    tonicPc:
      Number.isInteger(tonicPc) && tonicPc >= 0 && tonicPc <= 11
        ? tonicPc
        : base.tonicPc,
    scaleMode: SCALE_MODES.includes(raw.scaleMode) ? raw.scaleMode : base.scaleMode,
    degrees: sanitizeDegrees(raw.degrees),
    answerType: ANSWER_TYPES.includes(raw.answerType)
      ? raw.answerType
      : base.answerType,
    displayType: DISPLAY_TYPES.includes(raw.displayType)
      ? raw.displayType
      : base.displayType,
    detector: DETECTORS.includes(raw.detector) ? raw.detector : base.detector,
    micEnabled:
      typeof raw.micEnabled === 'boolean' ? raw.micEnabled : base.micEnabled,
    timerSeconds: clampTimerSeconds(raw.timerSeconds ?? base.timerSeconds),
    questionCount: clampQuestionCount(raw.questionCount ?? base.questionCount),
    activeTab: raw.activeTab === 'quiz' ? 'quiz' : 'config',
  };
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return defaultSettings();
    const text = storage.getItem(STORAGE_KEY);
    if (!text) return defaultSettings();
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

export function sanitizeCalibration(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const noiseRms = Number(raw.noiseRms);
  if (!Number.isFinite(noiseRms) || noiseRms <= 0) return null;
  return { noiseRms: Math.max(0.0015, Math.min(0.08, noiseRms)) };
}

export function loadMicCalibration(storage = globalThis.localStorage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const text = storage.getItem(MIC_CALIBRATION_KEY);
    if (!text) return null;
    return sanitizeCalibration(JSON.parse(text));
  } catch {
    return null;
  }
}

export function saveMicCalibration(calibration, storage = globalThis.localStorage) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const clean = sanitizeCalibration(calibration);
    if (!clean) return false;
    storage.setItem(MIC_CALIBRATION_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/** Stockage mémoire pour les tests et les contextes sans localStorage. */
export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    dump() {
      return Object.fromEntries(map);
    },
  };
}
