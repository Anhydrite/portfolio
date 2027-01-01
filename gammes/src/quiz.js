/**
 * Moteur de quiz pur : séquence de questions, minuteur, score et erreurs
 * par degré ou par morceau. Sans dépendance DOM, testé avec node:test.
 */

import {
  generateNoteQuestion,
  generateChordQuestion,
  generateDegreesSeries,
  generateSongQuestion,
} from './generators.js';

export function createQuiz(
  { settings, scale, rng = Math.random, now = () => Date.now() },
) {
  const state = {
    settings,
    scale,
    rng,
    now,
    questions: [],
    index: 0,
    stepIndex: 0,
    started: false,
    finished: false,
    results: [],
    questionStartedAt: 0,
    current: null,
  };

  function buildQuestion() {
    const { mode, degrees, answerType, displayType, scaleMode } = settings;
    if (mode === 'notes') return generateNoteQuestion(scale, degrees, rng);
    if (mode === 'chords') return generateChordQuestion(scale, degrees, rng);
    if (mode === 'degrees') {
      return generateDegreesSeries(scale, scaleMode, degrees, answerType, rng);
    }
    return generateSongQuestion(scale, scaleMode, displayType, rng);
  }

  function currentStep() {
    const question = state.current;
    if (!question) return null;
    if (question.mode === 'degrees') return question.steps[state.stepIndex] || null;
    return question;
  }

  function start() {
    state.questions = [];
    state.index = 0;
    state.stepIndex = 0;
    state.results = [];
    state.started = true;
    state.finished = false;
    state.current = buildQuestion();
    state.questionStartedAt = now();
    return currentStep();
  }

  function recordResult(ok, extra = {}) {
    const step = currentStep();
    const question = state.current;
    state.results.push({
      ok,
      mode: question.mode,
      degree: step ? step.degree : null,
      label: step ? step.roman || step.answerLabel || step.label : question.progressionLabel,
      prompt: step ? step.prompt : question.progressionLabel,
      songId: question.mode === 'songs' ? question.songId : null,
      songTitle: question.mode === 'songs' ? question.reveal.title : null,
      ...extra,
    });
  }

  /** Valide la réponse courante. Retourne {correct, finished, next}. */
  function answer(ok) {
    if (!state.started || state.finished || !state.current) {
      return { correct: false, finished: state.finished, next: null };
    }
    const question = state.current;
    recordResult(Boolean(ok));
    if (question.mode === 'degrees' && ok && state.stepIndex < question.steps.length - 1) {
      state.stepIndex += 1;
      state.questionStartedAt = now();
      return { correct: true, finished: false, next: currentStep(), advanced: true };
    }
    advance();
    return { correct: Boolean(ok), finished: state.finished, next: currentStep() };
  }

  function advance() {
    state.index += 1;
    state.stepIndex = 0;
    if (state.index >= settings.questionCount) {
      state.finished = true;
      state.current = null;
      return;
    }
    state.current = buildQuestion();
    state.questionStartedAt = now();
  }

  /** Skip : compte comme une erreur et passe à la question suivante. */
  function skip() {
    if (!state.started || state.finished || !state.current) return null;
    recordResult(false, { skipped: true });
    advance();
    return currentStep();
  }

  /** Temps écoulé / restant pour la question courante (secondes). */
  function timerState() {
    if (!state.started || state.finished || !state.current) {
      return { elapsed: 0, remaining: 0, ratio: 0, expired: false };
    }
    const total = settings.timerSeconds;
    const elapsed = Math.max(0, (now() - state.questionStartedAt) / 1000);
    const remaining = Math.max(0, total - elapsed);
    return {
      elapsed,
      remaining,
      ratio: total > 0 ? remaining / total : 0,
      expired: remaining <= 0,
    };
  }

  /** Score final : réussites, erreurs par degré ou par morceau. */
  function summary() {
    const total = state.results.length;
    const correct = state.results.filter((result) => result.ok).length;
    const errors = new Map();
    for (const result of state.results) {
      if (result.ok) continue;
      const key =
        result.mode === 'songs'
          ? `song:${result.songId}`
          : `degree:${result.degree}`;
      const label =
        result.mode === 'songs'
          ? `${result.songTitle}`
          : `Degré ${result.label}`;
      const entry = errors.get(key) || { key, label, count: 0 };
      entry.count += 1;
      errors.set(key, entry);
    }
    return {
      total,
      correct,
      wrong: total - correct,
      errors: [...errors.values()],
      results: [...state.results],
    };
  }

  return {
    state,
    start,
    answer,
    skip,
    timerState,
    summary,
    currentStep,
    get current() {
      return state.current;
    },
    get finished() {
      return state.finished;
    },
    get progress() {
      return {
        index: state.index,
        total: settings.questionCount,
        stepIndex: state.stepIndex,
        stepCount: state.current && state.current.mode === 'degrees'
          ? state.current.steps.length
          : 1,
      };
    },
  };
}
