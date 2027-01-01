/**
 * Générateurs de questions des quatre modes. Module pur : le hasard est
 * injecté (`rng`) pour des tests déterministes.
 */

import { degreeInfo, diatonicTriads } from './theory.js';
import {
  progressionsForMode,
  SONG_CATALOG,
  progressionSignature,
} from './progressions.js';

function pick(list, rng) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('pick : liste vide');
  }
  return list[Math.floor(rng() * list.length) % list.length];
}

function shuffled(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1)) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function normalizeDegrees(degrees) {
  const clean = [...new Set((degrees || []).map(Number))].filter(
    (degree) => Number.isInteger(degree) && degree >= 1 && degree <= 7,
  );
  return clean.sort((a, b) => a - b);
}

/** Mode Notes : une note d'un degré coché. */
export function generateNoteQuestion(scale, degrees, rng = Math.random) {
  const pool = normalizeDegrees(degrees);
  if (pool.length === 0) throw new Error('Aucun degré sélectionné');
  const degree = pick(pool, rng);
  const info = degreeInfo(scale, degree);
  return {
    mode: 'notes',
    degree,
    roman: info.roman,
    prompt: `Joue la note du degré ${info.roman}`,
    answerLabel: info.note,
    targetPitchClasses: [info.notePc],
    // En mode Notes, seule la hauteur de la note compte : les autres pitch
    // classes entendues ne sont pas des erreurs.
    allowedPitchClasses: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    correction: `Degré ${info.roman} : ${info.note}`,
  };
}

/** Mode Accords : un accord nommé avec son degré romain. */
export function generateChordQuestion(scale, degrees, rng = Math.random) {
  const pool = normalizeDegrees(degrees);
  if (pool.length === 0) throw new Error('Aucun degré sélectionné');
  const degree = pick(pool, rng);
  const info = degreeInfo(scale, degree);
  return {
    mode: 'chords',
    degree,
    roman: info.triad.roman,
    prompt: `Joue l'accord ${info.triad.romanLabel}`,
    answerLabel: info.triad.shortName,
    targetPitchClasses: info.triad.pitchClasses,
    // Qualité stricte : toute note étrangère à la triade est une erreur,
    // donc un accord de qualité différente n'est jamais validé.
    allowedPitchClasses: info.triad.pitchClasses,
    correction: `${info.triad.romanLabel} : ${info.triad.notes.join(' – ')}`,
    chordNotes: info.triad.notes,
  };
}

/**
 * Mode Degrés : une série issue d'un template de progression réelle,
 * transposée dans la tonalité, validée étape par étape.
 * `answerType` vaut 'notes' ou 'chords'.
 */
export function generateDegreesSeries(
  scale,
  mode,
  degrees,
  answerType,
  rng = Math.random,
) {
  const pool = normalizeDegrees(degrees);
  const templates = progressionsForMode(mode);
  const within = templates.filter((template) =>
    template.degrees.every((degree) => pool.includes(degree)),
  );
  const template = pick(within.length > 0 ? within : templates, rng);
  const steps = template.degrees.map((degree) => {
    const info = degreeInfo(scale, degree);
    if (answerType === 'chords') {
      return {
        mode: 'chords',
        degree,
        roman: info.triad.roman,
        prompt: `Joue l'accord ${info.triad.romanLabel}`,
        answerLabel: info.triad.shortName,
        targetPitchClasses: info.triad.pitchClasses,
        allowedPitchClasses: info.triad.pitchClasses,
        correction: `${info.triad.romanLabel} : ${info.triad.notes.join(' – ')}`,
        chordNotes: info.triad.notes,
      };
    }
    return {
      mode: 'notes',
      degree,
      roman: info.roman,
      prompt: `Joue la note du degré ${info.roman}`,
      answerLabel: info.note,
      targetPitchClasses: [info.notePc],
      allowedPitchClasses: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      correction: `Degré ${info.roman} : ${info.note}`,
    };
  });
  return {
    mode: 'degrees',
    templateId: template.id,
    templateLabel: template.label,
    answerType,
    steps,
  };
}

/**
 * Mode Morceaux : une progression issue d'une vraie chanson, présentée en
 * degrés ou en accords nommés dans la tonalité choisie, avec quatre titres
 * proposés puis révélation du titre et de l'artiste.
 * La chanson réponse est tirée dans le mode choisi ; les leurres peuvent
 * venir de tout le catalogue tant que leur signature (mode + degrés)
 * diffère, ce qui exclut toute ambiguïté. `displayType` vaut 'degrees'
 * (numéros romains) ou 'chords' (accords nommés).
 */
export function generateSongQuestion(
  scale,
  mode,
  displayType,
  rng = Math.random,
  catalog = null,
) {
  const all = catalog || SONG_CATALOG;
  const answers = all.filter((song) => song.mode === mode);
  if (answers.length === 0) throw new Error('Catalogue insuffisant pour ce mode');
  const song = pick(answers, rng);
  const signature = progressionSignature(song.mode, song.degrees);
  // Leurres sans ambiguïté : signature (mode + degrés) différente de la réponse.
  const distractors = shuffled(
    all.filter(
      (other) =>
        other.id !== song.id &&
        progressionSignature(other.mode, other.degrees) !== signature,
    ),
    rng,
  ).slice(0, 3);
  if (distractors.length < 3) {
    throw new Error('Catalogue insuffisant pour proposer quatre titres');
  }
  const options = shuffled([song, ...distractors], rng);
  const steps = song.degrees.map((degree) => {
    const info = degreeInfo(scale, degree);
    return displayType === 'chords'
      ? { degree, label: info.triad.romanLabel, roman: info.triad.roman }
      : { degree, label: info.triad.roman, roman: info.triad.roman };
  });
  return {
    mode: 'songs',
    songId: song.id,
    displayType,
    progression: steps,
    progressionLabel: steps.map((step) => step.label).join(' – '),
    options: options.map((option) => ({
      id: option.id,
      title: option.title,
      artist: option.artist,
    })),
    answerId: song.id,
    reveal: { title: song.title, artist: song.artist },
  };
}

/** Boutons de repli (clic) pour un degré donné, si le micro est inactif. */
export function clickFallbackOptions(scale, question) {
  if (question.mode === 'chords' || question.answerType === 'chords') {
    return diatonicTriads(scale).map((triad) => ({
      id: `degree-${triad.degree}`,
      label: triad.romanLabel,
      correct:
        triad.degree === question.degree &&
        triad.pitchClasses.join(',') === question.targetPitchClasses.join(','),
    }));
  }
  return scale.map((note) => ({
    id: `degree-${note.degree}`,
    label: `${note.label} (${note.roman})`,
    correct: note.pc === question.targetPitchClasses[0],
  }));
}
