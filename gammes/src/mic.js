/**
 * Capture micro et détection de notes : détecteur interne (FFT + chroma)
 * ou Basic Pitch (IA). Calibration persistée dans localStorage.
 * Module navigateur uniquement ; la logique de matching est dans
 * audio-matcher.js (pur, testée).
 */

import { analyzeTimeDomain, ChordMatcher } from './audio-matcher.js';
import { loadMicCalibration, saveMicCalibration } from './storage.js';

const BP_WINDOW_SECONDS = 1.6;
const BP_FRAME_TAIL = 40;
const BP_AMPLITUDE_FLOOR = 0.3;
const BP_SAMPLE_RATE = 22050;

function computeRms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function silenceThresholdFor(noiseRms) {
  return Math.max(0.0015, Math.min(0.08, noiseRms * 3));
}

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => reject(new Error(`Script introuvable : ${src}`)), {
      once: true,
    });
    document.head.append(script);
  });
}

function resampleTo(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    out[i] = (samples[i0] || 0) * (1 - frac) + (samples[i0 + 1] || 0) * frac;
  }
  return out;
}

export function createMicController({ onResult, onStatus, onError, storage } = {}) {
  const mic = {
    active: false,
    loading: false,
    ctx: null,
    stream: null,
    analyser: null,
    silentGain: null,
    processor: null,
    buffer: null,
    timer: null,
    matcher: null,
    history: [],
    calibration: loadMicCalibration(storage),
    calibrating: 0,
    calibrationSamples: [],
    bp: null,
    bpChunks: [],
    bpLength: 0,
    bpRunning: false,
    bpLoading: false,
    bpGen: 0,
    detector: 'builtin',
  };

  function emitStatus(text) {
    if (typeof onStatus === 'function') onStatus(text);
  }

  function emitError(text) {
    if (typeof onError === 'function') onError(text);
  }

  function emitResult(result, analysis) {
    if (typeof onResult === 'function') onResult(result, analysis);
  }

  function saveCalibration() {
    saveMicCalibration(mic.calibration, storage);
  }

  function cleanup() {
    if (mic.timer) {
      clearInterval(mic.timer);
      mic.timer = null;
    }
    mic.bpGen += 1;
    mic.bpRunning = false;
    mic.bpLoading = false;
    mic.bpChunks = [];
    mic.bpLength = 0;
    mic.matcher = null;
    mic.history = [];
    mic.buffer = null;
    if (mic.processor) {
      try {
        mic.processor.onaudioprocess = null;
        mic.processor.disconnect();
      } catch {
        // Déjà déconnecté.
      }
      mic.processor = null;
    }
    if (mic.stream) {
      for (const track of mic.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignoré.
        }
      }
      mic.stream = null;
    }
    if (mic.ctx) {
      const ctx = mic.ctx;
      mic.ctx = null;
      if (typeof ctx.close === 'function') ctx.close().catch(() => {});
    }
    mic.analyser = null;
    mic.silentGain = null;
    mic.active = false;
    mic.loading = false;
  }

  async function requestStream() {
    const constraints = {
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    };
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (error && (error.name === 'OverconstrainedError' || error.name === 'TypeError')) {
        return navigator.mediaDevices.getUserMedia({ audio: true });
      }
      throw error;
    }
  }

  function errorMessage(error) {
    if (!error) return 'Micro indisponible.';
    if (error.name === 'NotAllowedError') {
      return 'Accès au micro refusé. Autorisez le micro ou utilisez le mode clic.';
    }
    if (error.name === 'NotFoundError') {
      return 'Aucun micro détecté. Le mode clic reste disponible.';
    }
    return `Micro indisponible (${error.name || 'erreur'}). Le mode clic reste disponible.`;
  }

  async function ensureBasicPitch() {
    if (mic.bp) return mic.bp;
    if (!window.tf) await loadScriptOnce(new URL('../vendor/tf.min.js', import.meta.url).href);
    const module = await import(new URL('../vendor/basic-pitch.js', import.meta.url).href);
    const modelUrl = new URL('../vendor/model/model.json', import.meta.url).href;
    const detector = new module.BasicPitch(modelUrl);
    await detector.model;
    mic.bp = detector;
    return detector;
  }

  function attachBasicPitchCapture(ctx, source, silentGain) {
    if (mic.processor) return;
    const create = ctx.createScriptProcessor || ctx.createJavaScriptNode;
    if (typeof create !== 'function') return;
    const processor = create.call(ctx, 4096, 1, 1);
    processor.onaudioprocess = (event) => {
      if (!mic.active) return;
      const input = event.inputBuffer.getChannelData(0);
      mic.bpChunks.push(Float32Array.from(input));
      mic.bpLength += input.length;
      const maxLength = Math.round(ctx.sampleRate * (BP_WINDOW_SECONDS + 0.5));
      while (mic.bpLength > maxLength && mic.bpChunks.length > 1) {
        mic.bpLength -= mic.bpChunks.shift().length;
      }
    };
    source.connect(processor);
    processor.connect(silentGain);
    mic.processor = processor;
  }

  async function start(detector = 'builtin') {
    if (mic.active || mic.loading) return false;
    mic.detector = detector === 'basicpitch' ? 'basicpitch' : 'builtin';
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      emitError('La détection micro exige HTTPS ou localhost. Le mode clic reste disponible.');
      return false;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) {
      emitError('Web Audio est indisponible : détection micro désactivée.');
      return false;
    }
    mic.loading = true;
    emitStatus('Connexion au micro…');
    let stream = null;
    let ctx = null;
    try {
      stream = await requestStream();
      ctx = new AudioCtor();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      try {
        analyser.fftSize = 4096;
      } catch {
        analyser.fftSize = 2048;
      }
      analyser.smoothingTimeConstant = 0;
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(analyser);
      analyser.connect(silentGain);
      silentGain.connect(ctx.destination);

      mic.stream = stream;
      mic.ctx = ctx;
      mic.analyser = analyser;
      mic.silentGain = silentGain;
      mic.buffer = new Float32Array(analyser.fftSize);
      mic.active = true;
      mic.loading = false;
      mic.calibrating =
        mic.detector === 'basicpitch' || mic.calibration ? 0 : 8;
      mic.calibrationSamples = [];
      mic.history = [];
      if (mic.detector === 'basicpitch') attachBasicPitchCapture(ctx, source, silentGain);
      emitStatus(
        mic.detector === 'basicpitch' ? 'En écoute (Basic Pitch).' : 'En écoute…',
      );
      mic.timer = setInterval(processFrame, 40);
      processFrame();
      return true;
    } catch (error) {
      mic.loading = false;
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignoré.
          }
        }
      }
      if (ctx && typeof ctx.close === 'function') ctx.close().catch(() => {});
      emitError(errorMessage(error));
      return false;
    }
  }

  function stop() {
    cleanup();
    emitStatus('Micro coupé.');
  }

  /** Définit la cible de reconnaissance ; null met la détection en pause. */
  function setTarget(targetPitchClasses, allowedPitchClasses = null) {
    if (!targetPitchClasses || targetPitchClasses.length === 0) {
      mic.matcher = null;
      return;
    }
    if (!mic.matcher) mic.matcher = new ChordMatcher({});
    mic.matcher.setTarget(targetPitchClasses, allowedPitchClasses);
  }

  function resetTarget() {
    if (mic.matcher) mic.matcher.reset();
    mic.history = [];
  }

  function recalibrate() {
    mic.calibration = null;
    mic.calibrating = mic.detector === 'basicpitch' ? 0 : 8;
    mic.calibrationSamples = [];
    emitStatus('Calibration… restez silencieux.');
  }

  function stabilizedStrengths(analysis) {
    const source = analysis.fundamentalStrengths;
    const gated = new Float64Array(12);
    if (analysis.silent) {
      mic.history.length = 0;
      return gated;
    }
    mic.history.push(Float64Array.from(source));
    if (mic.history.length > 4) mic.history.shift();
    for (let pc = 0; pc < 12; pc += 1) {
      if (source[pc] < 0.2) continue;
      let hits = 0;
      for (const frame of mic.history) {
        if (frame[pc] >= 0.15) hits += 1;
      }
      if (hits >= 2) gated[pc] = source[pc];
    }
    const ranked = [];
    for (let pc = 0; pc < 12; pc += 1) if (gated[pc] > 0) ranked.push(pc);
    ranked.sort((a, b) => gated[b] - gated[a]);
    const clean = new Float64Array(12);
    for (const pc of ranked.slice(0, 4)) clean[pc] = gated[pc];
    return clean;
  }

  function basicPitchWindow(rate) {
    const want = Math.round(rate * BP_WINDOW_SECONDS);
    const collected = new Float32Array(want);
    let offset = want;
    for (let i = mic.bpChunks.length - 1; i >= 0 && offset > 0; i -= 1) {
      const chunk = mic.bpChunks[i];
      const take = Math.min(offset, chunk.length);
      offset -= take;
      collected.set(chunk.subarray(chunk.length - take), offset);
    }
    return collected.subarray(offset);
  }

  function basicPitchStrengths(frames) {
    const strengths = new Float64Array(12);
    const tail = frames.slice(-BP_FRAME_TAIL);
    for (const row of tail) {
      const limit = Math.min(88, row.length);
      for (let note = 0; note < limit; note += 1) {
        const amplitude = Number(row[note]) || 0;
        if (amplitude <= strengths[(note + 21) % 12]) continue;
        strengths[(note + 21) % 12] = amplitude;
      }
    }
    for (let pc = 0; pc < 12; pc += 1) {
      if (strengths[pc] < BP_AMPLITUDE_FLOOR) strengths[pc] = 0;
    }
    return strengths;
  }

  function scheduleBasicPitch() {
    if (mic.bpRunning || mic.bpLoading) return;
    if (!mic.bp) {
      mic.bpLoading = true;
      emitStatus('Chargement du détecteur…');
      ensureBasicPitch()
        .then(() => {
          if (mic.active) emitStatus('En écoute (Basic Pitch).');
        })
        .catch(() => {
          emitError('Le détecteur Basic Pitch n’a pas pu être chargé.');
          cleanup();
        })
        .finally(() => {
          mic.bpLoading = false;
        });
      return;
    }
    const rate = mic.ctx ? mic.ctx.sampleRate : 44100;
    if (mic.bpLength < Math.round(rate * 0.8)) return;
    runBasicPitch();
  }

  async function runBasicPitch() {
    if (mic.bpRunning || !mic.bp || !mic.active || !mic.ctx || !mic.matcher) return;
    mic.bpRunning = true;
    const gen = mic.bpGen;
    emitStatus('Analyse…');
    const tf = window.tf;
    try {
      const samples = resampleTo(
        basicPitchWindow(mic.ctx.sampleRate),
        mic.ctx.sampleRate,
        BP_SAMPLE_RATE,
      );
      let frames = null;
      if (tf && tf.engine && typeof tf.engine().startScope === 'function') {
        tf.engine().startScope();
      }
      try {
        await mic.bp.evaluateModel(
          samples,
          (result) => {
            frames = result;
          },
          () => {},
        );
      } finally {
        if (tf && tf.engine && typeof tf.engine().endScope === 'function') {
          try {
            tf.engine().endScope();
          } catch {
            // Portée déjà dépilée.
          }
        }
      }
      if (gen !== mic.bpGen || !mic.active || !mic.matcher || !frames || frames.length === 0) return;
      const strengths = basicPitchStrengths(frames);
      const result = mic.matcher.addFrame(strengths, performance.now());
      emitResult(result, { silent: false, detector: 'basicpitch' });
    } catch {
      emitError('Le détecteur Basic Pitch a échoué. Le micro a été coupé.');
      cleanup();
    } finally {
      mic.bpRunning = false;
      if (mic.active && gen === mic.bpGen) emitStatus('En écoute (Basic Pitch).');
    }
  }

  function processFrame() {
    if (!mic.active || !mic.ctx || !mic.matcher) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (mic.detector === 'basicpitch') {
      scheduleBasicPitch();
      return;
    }
    if (!mic.analyser || !mic.buffer) return;
    try {
      mic.analyser.getFloatTimeDomainData(mic.buffer);
      const rms = computeRms(mic.buffer);
      if (!mic.calibration || mic.calibrating > 0) {
        mic.calibrationSamples.push(rms);
        mic.calibrating = Math.max(0, mic.calibrating - 1);
        if (mic.calibrating === 0) {
          const sorted = [...mic.calibrationSamples].sort((a, b) => a - b);
          const median = sorted[sorted.length >> 1] || 0.002;
          mic.calibration = { noiseRms: Math.max(0.0015, Math.min(0.08, median)) };
          mic.calibrationSamples = [];
          saveCalibration();
          emitStatus('En écoute…');
        }
        return;
      }
      if (rms < silenceThresholdFor(mic.calibration.noiseRms) * 0.8) {
        mic.calibration.noiseRms =
          mic.calibration.noiseRms * 0.96 + Math.min(0.08, rms) * 0.04;
        saveCalibration();
      }
      const analysis = analyzeTimeDomain(mic.buffer, mic.ctx.sampleRate, {
        silenceRms: silenceThresholdFor(mic.calibration.noiseRms),
        relativeThreshold: 0.12,
        noiseRatio: 7,
        chromaThreshold: 0.2,
      });
      const result = mic.matcher.addFrame(
        stabilizedStrengths(analysis),
        performance.now(),
      );
      emitResult(result, analysis);
    } catch {
      emitError('L’analyse audio a échoué. Le micro a été coupé ; le mode clic reste disponible.');
      cleanup();
    }
  }

  return {
    start,
    stop,
    setTarget,
    resetTarget,
    recalibrate,
    get active() {
      return mic.active;
    },
    get loading() {
      return mic.loading;
    },
    get detector() {
      return mic.detector;
    },
    get calibration() {
      return mic.calibration;
    },
    _internals: mic,
  };
}
