/**
 * Analyse audio et comparaison d'accords, sans dépendance au micro réel.
 *
 * Chaîne : échantillons temporels -> FFT -> détection de pics -> suppression
 * des harmoniques -> chroma par pitch class -> accumulation dans une fenêtre
 * tolérante (jeu plaqué ou arpégé) -> comparaison à l'accord cible.
 *
 * Tout est en JavaScript pur : les tests injectent des signaux synthétiques.
 */

export const DEFAULT_ANALYSIS_OPTIONS = {
  minFrequency: 50,
  maxFrequency: 2200,
  relativeThreshold: 0.045,
  noiseRatio: 3.5,
  silenceRms: 0.0015,
  tuningToleranceCents: 42,
  harmonicToleranceCents: 35,
  harmonicAttenuation: 0.08,
  maxHarmonicRatio: 0.6,
  maxHarmonic: 8,
  minFundamentalRatio: 0.08,
  chromaThreshold: 0.12,
};

export const DEFAULT_MATCH_OPTIONS = {
  decayTauMs: 2400,
  targetThreshold: 0.22,
  extraThreshold: 0.35,
  heardThreshold: 0.15,
};

/** FFT radix-2 en place (Cooley-Tukey). re et im ont une longueur puissance de 2. */
export function fft(re, im) {
  const n = re.length;
  if (n !== im.length || n === 0 || (n & (n - 1)) !== 0) {
    throw new RangeError('FFT : longueurs égales puissance de 2 attendues.');
  }
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(angle);
    const wlenIm = Math.sin(angle);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vIndex = i + j + half;
        const vRe = re[vIndex] * wRe - im[vIndex] * wIm;
        const vIm = re[vIndex] * wIm + im[vIndex] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[vIndex] = uRe - vRe;
        im[vIndex] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

/** Spectre d'amplitude (fenêtre de Hann, amplitude sinusoïdale ≈ 1 pour A=1). */
export function magnitudeSpectrum(samples) {
  const n = samples.length;
  if (n < 2 || (n & (n - 1)) !== 0) {
    throw new RangeError('Spectre : longueur puissance de 2 attendue.');
  }
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += samples[i];
  mean /= n;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let sumSq = 0;
  let windowSum = 0;
  const denominator = Math.max(1, n - 1);
  for (let i = 0; i < n; i += 1) {
    const x = samples[i] - mean;
    sumSq += x * x;
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / denominator);
    windowSum += w;
    re[i] = x * w;
  }
  fft(re, im);
  const half = n / 2 + 1;
  const magnitudes = new Float64Array(half);
  const scale = windowSum > 0 ? 2 / windowSum : 0;
  for (let k = 0; k < half; k += 1) {
    magnitudes[k] = Math.hypot(re[k], im[k]) * scale;
  }
  return { magnitudes, rms: Math.sqrt(sumSq / n) };
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function emptyAnalysis(rms = 0) {
  return {
    pitchClassStrengths: new Float64Array(12),
    fundamentalStrengths: new Float64Array(12),
    fundamentalPitchClasses: [],
    detectedPitchClasses: [],
    peaks: [],
    rms,
    silent: true,
  };
}

/**
 * Transforme un bloc temporel en forces par pitch class (0..1).
 * @param {Float32Array|Float64Array|number[]} samples
 * @param {number} sampleRate
 * @param {object} options
 */
export function analyzeTimeDomain(samples, sampleRate, options = {}) {
  const opts = { ...DEFAULT_ANALYSIS_OPTIONS, ...options };
  const n = samples.length;
  const { magnitudes, rms } = magnitudeSpectrum(samples);
  if (!Number.isFinite(rms) || rms < opts.silenceRms) {
    return emptyAnalysis(Number.isFinite(rms) ? rms : 0);
  }

  const minBin = Math.max(2, Math.ceil((opts.minFrequency * n) / sampleRate));
  const maxBin = Math.min(n / 2 - 2, Math.floor((opts.maxFrequency * n) / sampleRate));
  if (maxBin <= minBin) return emptyAnalysis(rms);

  const region = [];
  let maxMagnitude = 0;
  for (let i = minBin; i <= maxBin; i += 1) {
    region.push(magnitudes[i]);
    if (magnitudes[i] > maxMagnitude) maxMagnitude = magnitudes[i];
  }
  if (maxMagnitude <= 0) return emptyAnalysis(rms);

  const noiseFloor = median(region);
  const threshold = Math.max(
    maxMagnitude * opts.relativeThreshold,
    noiseFloor * opts.noiseRatio,
  );

  const parsedPeaks = [];
  for (let i = minBin; i <= maxBin; i += 1) {
    const mag = magnitudes[i];
    if (mag <= threshold) continue;
    if (!(mag >= magnitudes[i - 1] && mag > magnitudes[i + 1])) continue;

    const left = Math.max(magnitudes[i - 1], 1e-12);
    const center = Math.max(mag, 1e-12);
    const right = Math.max(magnitudes[i + 1], 1e-12);
    const a = Math.log(left);
    const b = Math.log(center);
    const c = Math.log(right);
    const denom = a - 2 * b + c;
    let delta = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    delta = Math.max(-0.5, Math.min(0.5, delta));
    const frequency = ((i + delta) * sampleRate) / n;
    if (frequency < opts.minFrequency || frequency > opts.maxFrequency) continue;
    const amplitude = Math.exp(b - 0.25 * (a - c) * delta);

    const midi = 69 + 12 * Math.log2(frequency / 440);
    const nearestMidi = Math.round(midi);
    const cents = (midi - nearestMidi) * 100;
    if (Math.abs(cents) > opts.tuningToleranceCents) continue;
    const pc = ((nearestMidi % 12) + 12) % 12;
    parsedPeaks.push({
      frequency,
      amplitude,
      midi: nearestMidi,
      pc,
      cents,
      isHarmonic: false,
      harmonicOf: null,
      harmonicNumber: null,
      effectiveAmplitude: amplitude,
    });
  }

  if (parsedPeaks.length === 0) return emptyAnalysis(rms);

  // Suppression des harmoniques : un pic dont la fréquence est un multiple
  // entier (2..8) d'un pic fondamental plus grave est fortement atténué.
  parsedPeaks.sort((a, b) => a.frequency - b.frequency);
  const fundamentals = [];
  for (const peak of parsedPeaks) {
    for (const fundamental of fundamentals) {
      const ratio = peak.frequency / fundamental.frequency;
      if (ratio < 1.9) continue;
      const harmonicNumber = Math.round(ratio);
      if (harmonicNumber < 2 || harmonicNumber > opts.maxHarmonic) continue;
      const centsError = Math.abs(1200 * Math.log2(ratio / harmonicNumber));
      if (centsError > opts.harmonicToleranceCents) continue;
      if (fundamental.amplitude < peak.amplitude * opts.minFundamentalRatio) continue;
      if (peak.amplitude > fundamental.amplitude * opts.maxHarmonicRatio) continue;
      peak.isHarmonic = true;
      peak.harmonicOf = fundamental.frequency;
      peak.harmonicNumber = harmonicNumber;
      peak.effectiveAmplitude = peak.amplitude * opts.harmonicAttenuation;
      break;
    }
    if (!peak.isHarmonic) fundamentals.push(peak);
  }

  const rawChroma = new Float64Array(12);
  const fundamentalChroma = new Float64Array(12);
  for (const peak of parsedPeaks) {
    rawChroma[peak.pc] += peak.effectiveAmplitude;
    if (!peak.isHarmonic) fundamentalChroma[peak.pc] += peak.amplitude;
  }
  let maxChroma = 0;
  for (let pc = 0; pc < 12; pc += 1) {
    if (rawChroma[pc] > maxChroma) maxChroma = rawChroma[pc];
  }
  if (maxChroma <= 0) return emptyAnalysis(rms);

  const strengths = new Float64Array(12);
  for (let pc = 0; pc < 12; pc += 1) {
    const normalized = rawChroma[pc] / maxChroma;
    strengths[pc] = normalized >= 0.04 ? normalized : 0;
  }
  const detectedPitchClasses = [];
  for (let pc = 0; pc < 12; pc += 1) {
    if (strengths[pc] >= opts.chromaThreshold) detectedPitchClasses.push(pc);
  }
  detectedPitchClasses.sort((a, b) => strengths[b] - strengths[a]);

  let maxFundamental = 0;
  for (let pc = 0; pc < 12; pc += 1) {
    if (fundamentalChroma[pc] > maxFundamental) maxFundamental = fundamentalChroma[pc];
  }
  const fundamentalPresent = [];
  const fundamentalStrengths = new Float64Array(12);
  for (let pc = 0; pc < 12; pc += 1) {
    if (maxFundamental > 0 && fundamentalChroma[pc] > 0) fundamentalPresent.push(pc);
    if (maxFundamental > 0) fundamentalStrengths[pc] = fundamentalChroma[pc] / maxFundamental;
  }

  return {
    pitchClassStrengths: strengths,
    fundamentalStrengths,
    fundamentalPitchClasses: fundamentalPresent,
    detectedPitchClasses,
    peaks: parsedPeaks,
    rms,
    silent: false,
  };
}

/**
 * Matcher à fenêtre tolérante : accumule les indices de pitch class avec
 * décroissance exponentielle, ce qui accepte un accord plaqué (une frame) ou
 * un arpège (notes successives sur quelques secondes).
 */
export class ChordMatcher {
  constructor({
    targetPitchClasses = [],
    allowedPitchClasses = null,
    decayTauMs = DEFAULT_MATCH_OPTIONS.decayTauMs,
    targetThreshold = DEFAULT_MATCH_OPTIONS.targetThreshold,
    extraThreshold = DEFAULT_MATCH_OPTIONS.extraThreshold,
    heardThreshold = DEFAULT_MATCH_OPTIONS.heardThreshold,
  } = {}) {
    this.options = {
      decayTauMs,
      targetThreshold,
      extraThreshold,
      heardThreshold,
    };
    this.evidence = new Float64Array(12);
    this.lastTimestamp = null;
    this.targetPitchClasses = [];
    this.allowedPitchClasses = [];
    this.setTarget(targetPitchClasses, allowedPitchClasses);
  }

  setTarget(targetPitchClasses = [], allowedPitchClasses = null) {
    const clean = (list) =>
      [...new Set((list || []).map(Number).filter((pc) => Number.isInteger(pc) && pc >= 0 && pc <= 11))].sort(
        (a, b) => a - b,
      );
    this.targetPitchClasses = clean(targetPitchClasses);
    this.allowedPitchClasses =
      allowedPitchClasses === null || allowedPitchClasses === undefined
        ? [...this.targetPitchClasses]
        : clean(allowedPitchClasses);
    this.reset();
  }

  reset() {
    this.evidence.fill(0);
    this.lastTimestamp = null;
  }

  _applyDecay(timestamp) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return;
    if (this.lastTimestamp !== null && timestamp > this.lastTimestamp) {
      const dt = timestamp - this.lastTimestamp;
      const factor = Math.exp(-dt / this.options.decayTauMs);
      for (let pc = 0; pc < 12; pc += 1) this.evidence[pc] *= factor;
    }
    this.lastTimestamp = timestamp;
  }

  /**
   * @param {ArrayLike<number>|object} frame forces par pitch class, ou { pitchClassStrengths, timestamp }
   * @param {number} timestampMs horodatage en millisecondes
   */
  addFrame(frame, timestampMs) {
    let strengths = frame;
    let timestamp = timestampMs;
    if (frame && !Array.isArray(frame) && !ArrayBuffer.isView(frame) && typeof frame === 'object') {
      strengths = frame.pitchClassStrengths || frame.strengths || [];
      if (timestamp === undefined) timestamp = frame.timestamp;
    }
    this._applyDecay(timestamp);
    if (strengths) {
      for (let pc = 0; pc < 12; pc += 1) {
        const raw = Number(strengths[pc] ?? 0);
        if (!Number.isFinite(raw) || raw <= 0) continue;
        const value = Math.min(1, raw);
        if (value > this.evidence[pc]) this.evidence[pc] = value;
      }
    }
    return this.evaluate();
  }

  addTimeDomain(samples, sampleRate, timestampMs, analysisOptions) {
    const analysis = analyzeTimeDomain(samples, sampleRate, analysisOptions);
    this.addFrame(analysis.pitchClassStrengths, timestampMs);
    return analysis;
  }

  evaluate() {
    const { targetThreshold, extraThreshold, heardThreshold } = this.options;
    const targetSet = new Set(this.targetPitchClasses);
    const allowedSet = new Set(this.allowedPitchClasses);
    const missing = this.targetPitchClasses.filter(
      (pc) => this.evidence[pc] < targetThreshold,
    );
    const extra = [];
    const heard = [];
    for (let pc = 0; pc < 12; pc += 1) {
      if (this.evidence[pc] >= heardThreshold) heard.push(pc);
      if (!allowedSet.has(pc) && this.evidence[pc] >= extraThreshold) extra.push(pc);
    }
    heard.sort((a, b) => this.evidence[b] - this.evidence[a]);
    const correct =
      this.targetPitchClasses.length > 0 && missing.length === 0 && extra.length === 0;
    let status = 'waiting';
    if (correct) status = 'correct';
    else if (extra.length > 0) status = 'incorrect';
    else if (heard.length > 0) status = 'partial';
    return {
      correct,
      status,
      missing,
      extra,
      heard,
      targetPitchClasses: [...this.targetPitchClasses],
      allowedPitchClasses: [...this.allowedPitchClasses],
      evidence: Array.from(this.evidence, (value) => Math.round(value * 1000) / 1000),
      hasTarget: targetSet.size > 0,
    };
  }
}

/** Comparaison en une seule frame (aide aux tests et à l'usage simple). */
export function matchChord(
  pitchClassStrengths,
  targetPitchClasses,
  allowedPitchClasses = null,
  options = {},
) {
  const matcher = new ChordMatcher({
    targetPitchClasses,
    allowedPitchClasses,
    ...options,
  });
  return matcher.addFrame(pitchClassStrengths, 0);
}
