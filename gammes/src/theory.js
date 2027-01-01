/**
 * Théorie musicale pure : 12 fondamentales, gamme majeure et mineur naturel,
 * degrés I–VII, orthographe française des notes et triades diatoniques.
 * Aucun accès navigateur : utilisé tel quel par l'application et les tests.
 */

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const FRENCH_LETTERS = {
  C: 'Do',
  D: 'Ré',
  E: 'Mi',
  F: 'Fa',
  G: 'Sol',
  A: 'La',
  B: 'Si',
};
export const LETTER_PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11];
export const NATURAL_MINOR_INTERVALS = [0, 2, 3, 5, 7, 8, 10];

export const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Les 12 tonalité majeurs, orthographiées sans double altération. */
export const MAJOR_KEYS = [
  { id: 'C', letter: 'C', accidental: 0, pc: 0 },
  { id: 'G', letter: 'G', accidental: 0, pc: 7 },
  { id: 'D', letter: 'D', accidental: 0, pc: 2 },
  { id: 'A', letter: 'A', accidental: 0, pc: 9 },
  { id: 'E', letter: 'E', accidental: 0, pc: 4 },
  { id: 'B', letter: 'B', accidental: 0, pc: 11 },
  { id: 'F#', letter: 'F', accidental: 1, pc: 6 },
  { id: 'F', letter: 'F', accidental: 0, pc: 5 },
  { id: 'Bb', letter: 'B', accidental: -1, pc: 10 },
  { id: 'Eb', letter: 'E', accidental: -1, pc: 3 },
  { id: 'Ab', letter: 'A', accidental: -1, pc: 8 },
  { id: 'Db', letter: 'D', accidental: -1, pc: 1 },
];

/** Les 12 tonalité mineures naturelles (orthographe usuelle, dièses côté dièse). */
export const MINOR_KEYS = [
  { id: 'Am', letter: 'A', accidental: 0, pc: 9 },
  { id: 'Em', letter: 'E', accidental: 0, pc: 4 },
  { id: 'Bm', letter: 'B', accidental: 0, pc: 11 },
  { id: 'F#m', letter: 'F', accidental: 1, pc: 6 },
  { id: 'C#m', letter: 'C', accidental: 1, pc: 1 },
  { id: 'G#m', letter: 'G', accidental: 1, pc: 8 },
  { id: 'D#m', letter: 'D', accidental: 1, pc: 3 },
  { id: 'A#m', letter: 'A', accidental: 1, pc: 10 },
  { id: 'Dm', letter: 'D', accidental: 0, pc: 2 },
  { id: 'Gm', letter: 'G', accidental: 0, pc: 7 },
  { id: 'Cm', letter: 'C', accidental: 0, pc: 0 },
  { id: 'Fm', letter: 'F', accidental: 0, pc: 5 },
];

export function accidentalSymbol(accidental) {
  if (accidental === 0) return '';
  return accidental > 0 ? '♯'.repeat(accidental) : '♭'.repeat(-accidental);
}

/** Notation internationale raccourcie d'une note : C, F#, Bb, etc. */
export function shortNoteLabel(letter, accidental) {
  const suffix = accidental > 0 ? '#'.repeat(accidental) : 'b'.repeat(-accidental);
  return `${letter}${suffix}`;
}

/** Orthographie une note : lettre + altération couvrant la pitch class cible. */
export function spellNote(letter, targetPc) {
  const normalised = LETTERS.includes(letter) ? letter : 'C';
  const pc = ((targetPc % 12) + 12) % 12;
  let diff = (((pc - LETTER_PITCH_CLASS[normalised]) % 12) + 12) % 12;
  if (diff > 6) diff -= 12;
  return {
    letter: normalised,
    accidental: diff,
    pc,
    label: `${FRENCH_LETTERS[normalised]}${accidentalSymbol(diff)}`,
  };
}

export function keyLabel(key) {
  return `${FRENCH_LETTERS[key.letter]}${accidentalSymbol(key.accidental)}`;
}

/** Résout la tonalité (fondamentale pc 0–11 + mode) vers son orthographe. */
export function resolveKey(tonicPc, mode) {
  const pc = ((Number(tonicPc) % 12) + 12) % 12;
  const table = mode === 'minor' ? MINOR_KEYS : MAJOR_KEYS;
  const key = table.find((entry) => entry.pc === pc);
  if (!key) throw new RangeError(`Fondamentale inconnue : ${tonicPc}`);
  return { ...key, mode: mode === 'minor' ? 'minor' : 'major', label: keyLabel(key) };
}

/**
 * Construit la gamme (7 notes orthographiées) d'une tonalité.
 * @returns {Array<{letter,accidental,pc,label,degree,roman}>}
 */
export function buildScale(key) {
  const intervals = key.mode === 'minor' ? NATURAL_MINOR_INTERVALS : MAJOR_INTERVALS;
  const letterIndex = LETTERS.indexOf(key.letter);
  return intervals.map((interval, index) => {
    const letter = LETTERS[(letterIndex + index) % 7];
    const note = spellNote(letter, key.pc + interval);
    return {
      ...note,
      degree: index + 1,
      roman: ROMAN_NUMERALS[index],
    };
  });
}

const TRIAD_QUALITIES = [
  { intervals: [0, 4, 7], id: 'major', word: 'majeur', suffix: '', romanCase: 'upper', degreeSuffix: '' },
  { intervals: [0, 3, 7], id: 'minor', word: 'mineur', suffix: 'm', romanCase: 'lower', degreeSuffix: '' },
  { intervals: [0, 3, 6], id: 'diminished', word: 'diminué', suffix: 'dim', romanCase: 'lower', degreeSuffix: '°' },
];

function qualityFor(pcs) {
  const intervals = [
    0,
    ((pcs[1] - pcs[0]) % 12 + 12) % 12,
    ((pcs[2] - pcs[0]) % 12 + 12) % 12,
  ];
  const found = TRIAD_QUALITIES.find(
    (quality) =>
      quality.intervals.every((value, index) => value === intervals[index]),
  );
  if (!found) throw new Error(`Triade non diatonique : ${pcs.join(',')}`);
  return { ...found, intervals };
}

function romanFor(degree, quality) {
  const base = ROMAN_NUMERALS[degree - 1];
  const cased = quality.romanCase === 'lower' ? base.toLowerCase() : base;
  return `${cased}${quality.degreeSuffix}`;
}

/**
 * Triade diatonique du degré `degree` (1–7) dans la gamme.
 * @returns {{degree, roman, quality, qualityWord, name, fullName, notes, pitchClasses, romanLabel}}
 */
export function triadForDegree(scale, degree) {
  if (!Number.isInteger(degree) || degree < 1 || degree > 7) {
    throw new RangeError(`Degré invalide : ${degree}`);
  }
  const indexes = [degree - 1, (degree + 1) % 7, (degree + 3) % 7];
  const notes = indexes.map((index) => scale[index]);
  const pitchClasses = notes.map((note) => note.pc);
  const quality = qualityFor(pitchClasses);
  const roman = romanFor(degree, quality);
  const root = notes[0];
  const rootShort = shortNoteLabel(root.letter, root.accidental);
  const shortName = `${rootShort}${quality.suffix}`;
  return {
    degree,
    roman,
    quality: quality.id,
    qualityWord: quality.word,
    name: `${root.label} ${quality.word}`,
    shortName,
    fullName: `${root.label} ${quality.word}`,
    notes: notes.map((note) => note.label),
    pitchClasses,
    romanLabel: `${shortName} (${roman})`,
  };
}

/** Les 7 triades diatoniques de la gamme, dans l'ordre des degrés. */
export function diatonicTriads(scale) {
  return [1, 2, 3, 4, 5, 6, 7].map((degree) => triadForDegree(scale, degree));
}

/** Description complète d'un degré : note de la gamme + triade. */
export function degreeInfo(scale, degree) {
  const note = scale[degree - 1];
  if (!note) throw new RangeError(`Degré invalide : ${degree}`);
  const triad = triadForDegree(scale, degree);
  return {
    degree,
    roman: note.roman,
    note: note.label,
    notePc: note.pc,
    triad,
  };
}

/** Résumé de la tonalité pour le panneau de référence et les tests. */
export function describeKey(tonicPc, mode) {
  const key = resolveKey(tonicPc, mode);
  const scale = buildScale(key);
  return {
    key,
    scale,
    triads: diatonicTriads(scale),
    title:
      mode === 'minor'
        ? `${key.label} mineur naturel`
        : `${key.label} majeur`,
  };
}
