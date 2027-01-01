/**
 * Application Gammes : onglets Config/Quiz, quatre modes (Notes, Accords,
 * Degrés, Morceaux), vérification au micro ou au clic, score final.
 */

import {
  describeKey,
  MAJOR_KEYS,
  MINOR_KEYS,
  keyLabel,
  ROMAN_NUMERALS,
} from './theory.js';
import { createQuiz } from './quiz.js';
import { clickFallbackOptions } from './generators.js';
import { songsForMode } from './progressions.js';
import {
  loadSettings,
  saveSettings,
  clampTimerSeconds,
  clampQuestionCount,
  sanitizeDegrees,
} from './storage.js';
import { createMicController } from './mic.js';

const $ = (id) => document.getElementById(id);

const MODE_HINTS = {
  notes: 'Jouez la note du degré demandé, vérifiée au micro ou au clic.',
  chords: 'Jouez l’accord nommé (par exemple « Sol majeur (V) ») ; la correction affiche ses notes.',
  degrees: 'Jouez une série issue d’une vraie progression, validée étape par étape.',
  songs: 'Reconnaissez la progression d’une chanson connue, puis découvrez le titre et l’artiste.',
};

let settings = loadSettings();
let keyInfo = describeKey(settings.tonicPc, settings.scaleMode);
let quiz = null;
let mic = null;
let timerHandle = null;
let feedbackHandle = null;
let locked = false;

function persist() {
  saveSettings(settings);
}

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

function tonicOptions() {
  const table = settings.scaleMode === 'minor' ? MINOR_KEYS : MAJOR_KEYS;
  return table
    .map((key) => ({ pc: key.pc, label: keyLabel(key) }))
    .sort((a, b) => a.pc - b.pc);
}

function renderTonicSelect() {
  const select = $('tonic-select');
  select.innerHTML = '';
  for (const option of tonicOptions()) {
    const element = document.createElement('option');
    element.value = String(option.pc);
    element.textContent = option.label;
    select.append(element);
  }
  select.value = String(settings.tonicPc);
}

function renderConfig() {
  keyInfo = describeKey(settings.tonicPc, settings.scaleMode);
  renderTonicSelect();
  $('key-badge').textContent = keyInfo.title;

  for (const button of document.querySelectorAll('.mode-btn')) {
    button.classList.toggle('is-active', button.dataset.mode === settings.mode);
  }
  for (const button of document.querySelectorAll('.seg-btn')) {
    button.classList.toggle('is-active', button.dataset.scaleMode === settings.scaleMode);
  }
  $('mode-hint').textContent = MODE_HINTS[settings.mode] || '';

  const chips = $('degree-chips');
  chips.innerHTML = '';
  for (let degree = 1; degree <= 7; degree += 1) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.degree = String(degree);
    button.textContent = ROMAN_NUMERALS[degree - 1];
    button.classList.toggle('is-active', settings.degrees.includes(degree));
    button.setAttribute('aria-pressed', String(settings.degrees.includes(degree)));
    button.addEventListener('click', () => {
      const active = settings.degrees.includes(degree);
      settings.degrees = active
        ? settings.degrees.filter((item) => item !== degree)
        : sanitizeDegrees([...settings.degrees, degree]);
      if (settings.degrees.length === 0) settings.degrees = [degree];
      persist();
      renderConfig();
    });
    chips.append(button);
  }
  $('degrees-count').textContent = `${settings.degrees.length} / 7`;
  $('degrees-card').hidden = settings.mode === 'songs';

  $('answer-type-row').hidden = settings.mode !== 'degrees';
  $('display-type-row').hidden = settings.mode !== 'songs';
  $('answer-card').hidden = !['degrees', 'songs'].includes(settings.mode);
  $('answer-type').value = settings.answerType;
  $('display-type').value = settings.displayType;

  $('question-count').value = String(settings.questionCount);
  $('timer-input').value = String(settings.timerSeconds);
  $('detector').value = settings.detector;
  $('enable-mic').checked = settings.micEnabled;

  renderReference();
  renderIdleSummary();
}

function renderReference() {
  $('reference-title').textContent = keyInfo.title;
  const body = $('reference-body');
  body.innerHTML = '';
  keyInfo.scale.forEach((note, index) => {
    const triad = keyInfo.triads[index];
    const row = document.createElement('tr');
    const cells = [
      triad.roman,
      note.label,
      triad.shortName,
      triad.notes.join(' – '),
    ];
    for (const text of cells) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    body.append(row);
  });
}

function renderIdleSummary() {
  const songs = songsForMode(settings.scaleMode).length;
  const parts = [
    `${keyInfo.title}`,
    `mode ${modeLabel(settings.mode)}`,
    `${settings.questionCount} question(s)`,
    `${settings.timerSeconds} s par question`,
  ];
  if (settings.mode === 'songs') parts.push(`${songs} morceau(x) au catalogue`);
  $('quiz-idle-summary').textContent = parts.join(' · ');
}

function modeLabel(mode) {
  return { notes: 'Notes', chords: 'Accords', degrees: 'Degrés', songs: 'Morceaux' }[mode] || mode;
}

/* ------------------------------------------------------------------ */
/* Onglets                                                             */
/* ------------------------------------------------------------------ */

function setActiveTab(tab) {
  settings.activeTab = tab === 'config' ? 'config' : 'quiz';
  persist();
  for (const button of document.querySelectorAll('.tab-btn')) {
    const active = button.dataset.tab === settings.activeTab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  }
  $('panel-config').hidden = settings.activeTab !== 'config';
  $('panel-quiz').hidden = settings.activeTab !== 'quiz';
  $('main').dataset.activeTab = settings.activeTab;
}

/* ------------------------------------------------------------------ */
/* Quiz                                                                */
/* ------------------------------------------------------------------ */

function stopTimer() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

function stopFeedbackTimer() {
  if (feedbackHandle) {
    clearTimeout(feedbackHandle);
    feedbackHandle = null;
  }
}

function startQuiz() {
  if (settings.mode !== 'songs' && settings.degrees.length === 0) {
    $('selection-errors').textContent = 'Choisissez au moins un degré.';
    $('selection-errors').hidden = false;
    return;
  }
  $('selection-errors').hidden = true;
  stopFeedbackTimer();
  locked = false;
  quiz = createQuiz({ settings, scale: keyInfo.scale });
  quiz.start();
  setActiveTab('quiz');
  $('quiz-idle').hidden = true;
  $('quiz-result').hidden = true;
  $('quiz-body').hidden = false;
  $('quiz-skip').hidden = false;
  $('quiz-quit').hidden = false;
  renderQuestion();
  startTimer();
  if (settings.micEnabled && !(mic && mic.active)) toggleMic(true);
}

function startTimer() {
  stopTimer();
  $('quiz-timer-row').hidden = false;
  $('quiz-timer-text').hidden = false;
  timerHandle = setInterval(() => {
    if (!quiz || quiz.finished || locked) return;
    const timer = quiz.timerState();
    const bar = $('timer-bar');
    bar.style.width = `${Math.max(0, timer.ratio * 100)}%`;
    bar.classList.toggle('is-low', timer.remaining <= 5);
    $('quiz-timer-text').textContent = `${Math.ceil(timer.remaining)} s`;
    if (timer.expired) handleTimeout();
  }, 100);
}

function currentStepData() {
  if (!quiz || !quiz.current) return null;
  return quiz.currentStep();
}

function renderQuestion() {
  const question = quiz.current;
  const step = currentStepData();
  if (!question || !step) return;
  locked = false;
  $('quiz-feedback').hidden = true;
  $('quiz-feedback').className = 'feedback';
  $('quiz-live').hidden = true;
  $('mic-result').textContent = '';

  const progress = quiz.progress;
  $('progress-label').textContent = `${Math.min(progress.index + 1, progress.total)} / ${progress.total}`;
  $('progress-bar').style.width = `${(progress.index / progress.total) * 100}%`;

  const timer = quiz.timerState();
  $('timer-bar').style.width = `${timer.ratio * 100}%`;
  $('quiz-timer-text').textContent = `${Math.ceil(timer.remaining)} s`;

  if (question.mode === 'songs') {
    renderSongQuestion(question);
    return;
  }

  $('song-options').hidden = true;
  $('quiz-eyebrow').textContent =
    question.mode === 'degrees'
      ? `Degrés — ${question.templateLabel} (étape ${progress.stepIndex + 1}/${progress.stepCount})`
      : modeLabel(question.mode);
  $('quiz-prompt').textContent = step.prompt;
  $('quiz-subprompt').textContent =
    question.mode === 'degrees'
      ? `Progression : ${question.templateLabel}`
      : 'Jouez au micro, ou cliquez ci-dessous.';

  if (question.mode === 'degrees') {
    renderProgressionSteps(question, progress.stepIndex);
  }

  renderClickFallback(step);
  syncMicTarget(step);
}

function renderProgressionSteps(question, stepIndex) {
  let container = $('progression-steps');
  if (!container) {
    container = document.createElement('div');
    container.id = 'progression-steps';
    container.className = 'progression-display';
    $('quiz-subprompt').after(container);
  }
  container.hidden = false;
  container.innerHTML = '';
  question.steps.forEach((step, index) => {
    const chip = document.createElement('span');
    chip.className = 'progression-step';
    if (index < stepIndex) chip.classList.add('is-done');
    if (index === stepIndex) chip.classList.add('is-current');
    chip.textContent = step.roman;
    container.append(chip);
  });
}

function renderSongQuestion(question) {
  $('quiz-eyebrow').textContent = 'Morceaux — reconnaissez la progression';
  $('quiz-prompt').textContent = 'De quelle chanson vient cette progression ?';
  $('quiz-subprompt').textContent = '';
  const old = $('progression-steps');
  if (old) old.hidden = true;

  let container = $('song-progression');
  if (!container) {
    container = document.createElement('div');
    container.id = 'song-progression';
    container.className = 'progression-display';
    $('quiz-subprompt').after(container);
  }
  container.hidden = false;
  container.innerHTML = '';
  for (const step of question.progression) {
    const chip = document.createElement('span');
    chip.className = 'progression-step';
    chip.textContent = step.label;
    container.append(chip);
  }

  const options = $('song-options');
  options.hidden = false;
  options.innerHTML = '';
  for (const option of question.options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'song-option';
    button.dataset.songId = option.id;
    const title = document.createElement('span');
    title.className = 'song-title';
    title.textContent = option.title;
    const artist = document.createElement('span');
    artist.className = 'song-artist';
    artist.textContent = option.artist;
    button.append(title, artist);
    button.addEventListener('click', () => handleSongAnswer(option.id, button));
    options.append(button);
  }
  $('click-fallback').hidden = true;
  syncMicTarget(null);
}

function renderClickFallback(step) {
  const container = $('click-fallback');
  const options = $('click-options');
  options.innerHTML = '';
  if (mic && mic.active) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  for (const option of clickFallbackOptions(keyInfo.scale, step)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.textContent = option.label;
    button.addEventListener('click', () => handleClickAnswer(option.correct, option.label));
    options.append(button);
  }
}

function syncMicTarget(step) {
  if (!mic || !mic.active) return;
  if (!step || !step.targetPitchClasses) {
    mic.setTarget(null);
    return;
  }
  mic.setTarget(step.targetPitchClasses, step.allowedPitchClasses);
}

function showFeedback(ok, text) {
  const feedback = $('quiz-feedback');
  feedback.hidden = false;
  feedback.className = `feedback ${ok ? 'is-correct' : 'is-wrong'}`;
  feedback.textContent = text;
}

function scheduleNext(delay = 1600) {
  locked = true;
  stopFeedbackTimer();
  feedbackHandle = setTimeout(() => {
    feedbackHandle = null;
    if (!quiz || quiz.finished) {
      finishQuiz();
      return;
    }
    renderQuestion();
  }, delay);
}

function handleAnswer(ok, { viaMic = false, reason = '' } = {}) {
  if (!quiz || quiz.finished || locked) return;
  const step = currentStepData();
  const result = quiz.answer(ok);
  if (ok) {
    const correction = step && step.correction ? ` — ${step.correction}` : '';
    showFeedback(true, `Correct${correction}`);
  } else {
    const correction = step && step.correction ? step.correction : '';
    showFeedback(false, `${reason}${reason ? ' ' : ''}Raté. ${correction}`.trim());
  }
  if (viaMic && mic) mic.resetTarget();
  if (result.advanced) {
    // Étape suivante de la série : on enchaîne rapidement.
    scheduleNext(900);
    return;
  }
  if (result.finished) {
    scheduleNext(1400);
    return;
  }
  scheduleNext(ok ? 1100 : 2200);
}

function handleClickAnswer(correct, label) {
  if (locked) return;
  handleAnswer(correct);
}

function handleSongAnswer(optionId, button) {
  if (!quiz || quiz.finished || locked) return;
  const question = quiz.current;
  const ok = optionId === question.answerId;
  locked = true;
  for (const element of $('song-options').querySelectorAll('.song-option')) {
    element.disabled = true;
    if (element.dataset.songId === question.answerId) element.classList.add('is-correct');
    else if (element === button) element.classList.add('is-wrong');
  }
  const reveal = question.reveal;
  showFeedback(
    ok,
    ok
      ? `Exact : « ${reveal.title} » de ${reveal.artist}.`
      : `C’était « ${reveal.title} » de ${reveal.artist}.`,
  );
  quiz.answer(ok);
  if (quiz.finished) {
    scheduleNext(2200);
  } else {
    scheduleNext(2600);
  }
}

function handleTimeout() {
  if (!quiz || quiz.finished || locked) return;
  handleAnswer(false, { reason: 'Temps écoulé.' });
}

function skipQuestion() {
  if (!quiz || quiz.finished || locked) return;
  stopFeedbackTimer();
  locked = false;
  quiz.skip();
  if (quiz.finished) {
    finishQuiz();
    return;
  }
  renderQuestion();
}

function quitQuiz() {
  stopTimer();
  stopFeedbackTimer();
  locked = false;
  quiz = null;
  if (mic && mic.active) mic.setTarget(null);
  $('quiz-body').hidden = true;
  $('quiz-result').hidden = true;
  $('quiz-idle').hidden = false;
  $('quiz-skip').hidden = true;
  $('quiz-quit').hidden = true;
  $('quiz-timer-row').hidden = true;
  $('quiz-timer-text').hidden = true;
  $('progress-bar').style.width = '0%';
  $('progress-label').textContent = '0 / 0';
  renderIdleSummary();
}

function finishQuiz() {
  stopTimer();
  stopFeedbackTimer();
  locked = false;
  if (mic && mic.active) mic.setTarget(null);
  const summary = quiz.summary();
  $('quiz-body').hidden = true;
  $('quiz-skip').hidden = true;
  $('quiz-quit').hidden = true;
  $('quiz-timer-row').hidden = true;
  $('quiz-timer-text').hidden = true;
  $('quiz-result').hidden = false;
  $('progress-bar').style.width = '100%';
  $('quiz-score-text').textContent = `${summary.correct} / ${summary.total} réussi(s), ${summary.wrong} erreur(s).`;
  const errors = $('quiz-errors');
  errors.innerHTML = '';
  if (summary.errors.length === 0) {
    const row = document.createElement('p');
    row.className = 'summary';
    row.textContent = 'Aucune erreur, bravo !';
    errors.append(row);
  } else {
    const title = document.createElement('p');
    title.className = 'hint';
    title.textContent = 'Erreurs par ' + (settings.mode === 'songs' ? 'morceau' : 'degré') + ' :';
    errors.append(title);
    for (const error of summary.errors) {
      const row = document.createElement('div');
      row.className = 'error-row';
      const label = document.createElement('span');
      label.textContent = error.label;
      const count = document.createElement('span');
      count.className = 'error-count';
      count.textContent = `×${error.count}`;
      row.append(label, count);
      errors.append(row);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Micro                                                               */
/* ------------------------------------------------------------------ */

function ensureMic() {
  if (mic) return mic;
  mic = createMicController({
    onStatus: (text) => {
      $('mic-status-text').textContent = text;
    },
    onError: (text) => {
      $('mic-error').textContent = text;
      $('mic-error').hidden = false;
      renderMicBadge();
      if (quiz && !quiz.finished && !locked) renderClickFallback(currentStepData());
    },
    onResult: (result, analysis) => {
      renderMicLive(result, analysis);
      if (result.correct && quiz && !quiz.finished && !locked) {
        handleAnswer(true, { viaMic: true });
      }
    },
  });
  return mic;
}

function renderMicBadge() {
  const active = mic && mic.active;
  const badge = $('mic-status-badge');
  badge.textContent = active ? 'Actif' : 'Inactif';
  badge.classList.toggle('is-on', Boolean(active));
  $('mic-toggle').textContent = active ? 'Couper le micro' : 'Activer le micro';
  $('mic-toggle').setAttribute('aria-pressed', String(Boolean(active)));
  $('mic-panel').hidden = !active;
}

function renderMicLive(result, analysis) {
  if (!result) return;
  const live = $('quiz-live');
  const heard = result.heard
    .map((pc) => keyInfo.scale.find((note) => note.pc === pc))
    .filter(Boolean)
    .map((note) => note.label);
  if (heard.length > 0) {
    live.hidden = false;
    live.textContent = `Entendu : ${heard.join(' – ')}`;
  }
  const micResult = $('mic-result');
  if (result.status === 'correct') {
    micResult.textContent = 'Accord reconnu !';
    micResult.className = 'feedback is-correct';
  } else if (result.status === 'incorrect') {
    micResult.textContent = 'Notes étrangères à l’accord cible entendues.';
    micResult.className = 'feedback is-wrong';
  } else if (result.status === 'partial') {
    micResult.textContent = 'Partiel… continuez.';
    micResult.className = 'feedback';
  } else {
    micResult.textContent = '';
    micResult.className = 'feedback';
  }
}

async function toggleMic(forceOn = false) {
  const controller = ensureMic();
  if (controller.active && !forceOn) {
    controller.stop();
    renderMicBadge();
    if (quiz && !quiz.finished && !locked) renderClickFallback(currentStepData());
    return;
  }
  if (controller.active) return;
  $('mic-error').hidden = true;
  const ok = await controller.start(settings.detector);
  renderMicBadge();
  if (ok) {
    settings.micEnabled = true;
    persist();
    if (quiz && !quiz.finished) {
      syncMicTarget(currentStepData());
      renderClickFallback(currentStepData());
    }
  } else {
    settings.micEnabled = false;
    persist();
    if (quiz && !quiz.finished && !locked) renderClickFallback(currentStepData());
  }
}

/* ------------------------------------------------------------------ */
/* Événements                                                          */
/* ------------------------------------------------------------------ */

function bindEvents() {
  for (const button of document.querySelectorAll('.tab-btn')) {
    button.addEventListener('click', () => setActiveTab(button.dataset.tab));
  }
  for (const button of document.querySelectorAll('.mode-btn')) {
    button.addEventListener('click', () => {
      settings.mode = button.dataset.mode;
      persist();
      renderConfig();
    });
  }
  for (const button of document.querySelectorAll('.seg-btn')) {
    button.addEventListener('click', () => {
      settings.scaleMode = button.dataset.scaleMode === 'minor' ? 'minor' : 'major';
      persist();
      renderConfig();
    });
  }
  $('tonic-select').addEventListener('change', (event) => {
    const pc = Number(event.target.value);
    settings.tonicPc = Number.isInteger(pc) && pc >= 0 && pc <= 11 ? pc : 0;
    persist();
    renderConfig();
  });
  $('answer-type').addEventListener('change', (event) => {
    settings.answerType = event.target.value === 'chords' ? 'chords' : 'notes';
    persist();
  });
  $('display-type').addEventListener('change', (event) => {
    settings.displayType = event.target.value === 'chords' ? 'chords' : 'degrees';
    persist();
  });
  $('question-count').addEventListener('change', (event) => {
    settings.questionCount = clampQuestionCount(event.target.value);
    event.target.value = String(settings.questionCount);
    persist();
    renderIdleSummary();
  });
  $('timer-input').addEventListener('change', (event) => {
    settings.timerSeconds = clampTimerSeconds(event.target.value);
    event.target.value = String(settings.timerSeconds);
    persist();
    renderIdleSummary();
  });
  $('detector').addEventListener('change', (event) => {
    settings.detector = event.target.value === 'basicpitch' ? 'basicpitch' : 'builtin';
    persist();
    if (mic && mic.active) {
      mic.stop();
      renderMicBadge();
      toggleMic(true);
    }
  });
  $('enable-mic').addEventListener('change', (event) => {
    settings.micEnabled = event.target.checked;
    persist();
    if (!settings.micEnabled && mic && mic.active) {
      mic.stop();
      renderMicBadge();
    }
  });
  $('start-quiz').addEventListener('click', startQuiz);
  $('quiz-start').addEventListener('click', startQuiz);
  $('quiz-restart').addEventListener('click', startQuiz);
  $('quiz-skip').addEventListener('click', skipQuestion);
  $('quiz-quit').addEventListener('click', quitQuiz);
  $('mic-toggle').addEventListener('click', () => toggleMic(false));
  $('mic-reset').addEventListener('click', () => {
    if (mic) mic.recalibrate();
  });
}

/* ------------------------------------------------------------------ */
/* Démarrage                                                           */
/* ------------------------------------------------------------------ */

renderConfig();
setActiveTab(settings.activeTab);
bindEvents();
renderMicBadge();
