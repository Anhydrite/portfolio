/**
 * Templates de progressions musicales (inspirés de progressions réelles,
 * jamais tirés au hasard) et catalogue de morceaux connus.
 * Aucun audio, aucune parole : uniquement titre, artiste, mode et degrés.
 */

export const MAJOR_PROGRESSIONS = [
  { id: 'pop', degrees: [1, 5, 6, 4], label: 'I–V–vi–IV' },
  { id: 'jazz', degrees: [2, 5, 1], label: 'ii–V–I' },
  { id: 'doowop', degrees: [1, 6, 4, 5], label: 'I–vi–IV–V' },
  { id: 'sensitive', degrees: [6, 4, 1, 5], label: 'vi–IV–I–V' },
  { id: 'turnaround', degrees: [2, 5, 1, 4], label: 'ii–V–I–IV' },
  { id: 'descending', degrees: [1, 7, 6, 5], label: 'I–VII–vi–V' },
];

export const MINOR_PROGRESSIONS = [
  { id: 'andalusian', degrees: [1, 7, 6, 5], label: 'i–VII–VI–V' },
  { id: 'rising', degrees: [1, 3, 4, 6], label: 'i–III–iv–VI' },
  { id: 'epic', degrees: [1, 6, 3, 7], label: 'i–VI–III–VII' },
  { id: 'minorjazz', degrees: [2, 5, 1], label: 'ii°–V–i' },
  { id: 'lament', degrees: [1, 4, 7, 3], label: 'i–iv–VII–III' },
];

export function progressionsForMode(mode) {
  return mode === 'minor' ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS;
}

/**
 * Catalogue initial de chansons connues. `degrees` est la progression
 * vérifiée, exprimée en degrés de la gamme du mode indiqué.
 */
export const SONG_CATALOG = [
  {
    id: 'stand-by-me',
    title: 'Stand by Me',
    artist: 'Ben E. King',
    mode: 'major',
    degrees: [1, 6, 4, 5],
  },
  {
    id: 'with-or-without-you',
    title: 'With or Without You',
    artist: 'U2',
    mode: 'major',
    degrees: [1, 5, 6, 4],
  },
  {
    id: 'let-it-be',
    title: 'Let It Be',
    artist: 'The Beatles',
    mode: 'major',
    degrees: [1, 5, 6, 4],
  },
  {
    id: 'satin-doll',
    title: 'Satin Doll',
    artist: 'Duke Ellington',
    mode: 'major',
    degrees: [2, 5, 1],
  },
  {
    id: 'autumn-leaves',
    title: 'Autumn Leaves',
    artist: 'Joseph Kosma',
    mode: 'major',
    degrees: [2, 5, 1, 4],
  },
  {
    id: 'house-of-the-rising-sun',
    title: "House of the Rising Sun",
    artist: 'The Animals',
    mode: 'minor',
    degrees: [1, 3, 4, 6],
  },
  {
    id: 'zombie',
    title: 'Zombie',
    artist: 'The Cranberries',
    mode: 'minor',
    degrees: [1, 6, 3, 7],
  },
  {
    id: 'iris',
    title: 'Iris',
    artist: 'Goo Goo Dolls',
    mode: 'minor',
    degrees: [1, 6, 3, 7],
  },
];

export function songsForMode(mode) {
  return SONG_CATALOG.filter((song) => song.mode === mode);
}

/** Signature d'une progression : utilisée pour écarter les options ambiguës. */
export function progressionSignature(mode, degrees) {
  return `${mode}:${degrees.join('-')}`;
}
