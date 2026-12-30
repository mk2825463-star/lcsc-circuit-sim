import type { TransientTrace } from '../types/circuit';

export interface TriggerConfig {
  enabled: boolean;
  channelName: string;
  edge: 'rising' | 'falling';
  level: number;
}

export interface TriggeredWindow {
  times: number[];
  traces: TransientTrace[];
  currentTraces: TransientTrace[];
  triggered: boolean;
}

export interface FftHarmonic {
  order: number;
  freqHz: number;
  magDb: number;
  magLinear: number;
}

export interface FftResult {
  freqs: number[];
  magDb: number[];
  magLinear: number[];
  fundamentalHz: number;
  fundamentalDb: number;
  harmonics: FftHarmonic[];
  thdPct: number;
}

export function computeRms(values: number[]): number {
  if (values.length === 0) return 0;
  let sumSq = 0;
  for (const v of values) sumSq += v * v;
  return Math.sqrt(sumSq / values.length);
}

export function computePhaseDiffDeg(times: number[], a: number[], b: number[]): number | null {
  const n = Math.min(times.length, a.length, b.length);
  if (n < 12) return null;

  const avgA = a.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const avgB = b.slice(0, n).reduce((s, v) => s + v, 0) / n;

  const findRising = (arr: number[], avg: number): number[] => {
    const crossings: number[] = [];
    for (let i = 1; i < n; i++) {
      const prev = arr[i - 1] - avg;
      const curr = arr[i] - avg;
      if (prev <= 0 && curr > 0 && curr - prev > 1e-6) {
        const frac = -prev / (curr - prev);
        crossings.push(times[i - 1] + frac * (times[i] - times[i - 1]));
      }
    }
    return crossings;
  };

  const cA = findRising(a, avgA);
  const cB = findRising(b, avgB);
  if (cA.length < 2 || cB.length < 1) return null;

  const period = cA[cA.length - 1] - cA[cA.length - 2];
  if (period <= 1e-12) return null;

  const refA = cA[cA.length - 2];
  let bestDt = Infinity;
  for (const tb of cB) {
    const dt = tb - refA;
    if (Math.abs(dt) < Math.abs(bestDt)) bestDt = dt;
  }
  if (!Number.isFinite(bestDt)) return null;

  let deg = (-bestDt / period) * 360;
  while (deg > 180) deg -= 360;
  while (deg < -180) deg += 360;
  return deg;
}

export function applyTriggerWindow(
  times: number[],
  traces: TransientTrace[],
  currentTraces: TransientTrace[],
  config: TriggerConfig,
): TriggeredWindow {
  if (!config.enabled || times.length < 20 || traces.length === 0) {
    return { times, traces, currentTraces, triggered: false };
  }

  const trigTrace = traces.find((t) => t.name === config.channelName) ?? traces[0];
  if (!trigTrace) {
    return { times, traces, currentTraces, triggered: false };
  }

  const windowLen = Math.max(40, Math.floor(times.length * 0.65));
  const preSamples = Math.floor(windowLen * 0.2); // Lock trigger at 20% horizontal position
  const searchStart = Math.max(1, preSamples);
  const searchEnd = times.length - (windowLen - preSamples);

  if (searchEnd <= searchStart) {
    return { times, traces, currentTraces, triggered: false };
  }

  // Search backwards from newest valid region for most recent matching edge
  let hitIdx = -1;
  for (let i = searchEnd; i >= searchStart; i--) {
    const prev = trigTrace.values[i - 1];
    const curr = trigTrace.values[i];
    if (config.edge === 'rising' && prev < config.level && curr >= config.level) {
      hitIdx = i;
      break;
    }
    if (config.edge === 'falling' && prev > config.level && curr <= config.level) {
      hitIdx = i;
      break;
    }
  }

  if (hitIdx < 0) {
    return { times, traces, currentTraces, triggered: false };
  }

  const sliceStart = hitIdx - preSamples;
  const sliceEnd = sliceStart + windowLen;
  const slicedTimes = times.slice(sliceStart, sliceEnd);

  const sliceTrace = (tr: TransientTrace): TransientTrace => {
    const vals = tr.values.slice(sliceStart, sliceEnd);
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const v of vals) {
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = 0;
    return {
      ...tr,
      values: vals,
      stats: { min, max, vpp: max - min, avg: vals.length > 0 ? sum / vals.length : 0 },
      rms: computeRms(vals),
    };
  };

  return {
    times: slicedTimes,
    traces: traces.map(sliceTrace),
    currentTraces: currentTraces.map(sliceTrace),
    triggered: true,
  };
}

function radix2Fft(re: number[], im: number[]): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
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
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

export function computeFFT(times: number[], values: number[], removeDc = true): FftResult {
  const count = Math.min(times.length, values.length);
  if (count < 16) {
    return {
      freqs: [],
      magDb: [],
      magLinear: [],
      fundamentalHz: 0,
      fundamentalDb: -100,
      harmonics: [],
      thdPct: 0,
    };
  }

  const N = count >= 384 ? 512 : 256;
  const t0 = times[0];
  const t1 = times[count - 1];
  const span = Math.max(1e-12, t1 - t0);
  const dt = span / (N - 1);
  const fs = 1 / dt;

  // Resample uniformly via linear interpolation
  const resampled = new Array<number>(N);
  let srcIdx = 0;
  let mean = 0;
  for (let i = 0; i < N; i++) {
    const t = t0 + i * dt;
    while (srcIdx < count - 2 && times[srcIdx + 1] < t) srcIdx++;
    const x0 = times[srcIdx];
    const x1 = times[srcIdx + 1];
    const alpha = x1 > x0 ? Math.min(1, Math.max(0, (t - x0) / (x1 - x0))) : 0;
    const v = values[srcIdx] + alpha * (values[srcIdx + 1] - values[srcIdx]);
    resampled[i] = v;
    mean += v;
  }
  mean /= N;

  // Apply Hann window (coherent gain = 0.5)
  const re = new Array<number>(N);
  const im = new Array<number>(N).fill(0);
  let winSum = 0;
  for (let i = 0; i < N; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    winSum += w;
    re[i] = (removeDc ? resampled[i] - mean : resampled[i]) * w;
  }

  radix2Fft(re, im);

  const halfN = N >> 1;
  const freqs: number[] = [];
  const magLinear: number[] = [];
  const magDb: number[] = [];
  const normScale = winSum > 0 ? 2 / winSum : 2 / N;

  for (let k = 0; k < halfN; k++) {
    const f = (k * fs) / N;
    const raw = Math.hypot(re[k], im[k]) * (k === 0 ? normScale * 0.5 : normScale);
    const db = 20 * Math.log10(Math.max(1e-6, raw));
    freqs.push(f);
    magLinear.push(raw);
    magDb.push(Math.max(-100, db));
  }

  // Locate fundamental peak (ignore DC bin 0 & bin 1)
  let fundBin = 2;
  for (let k = 2; k < halfN - 1; k++) {
    if (magLinear[k] > magLinear[fundBin]) fundBin = k;
  }
  const fundamentalHz = freqs[fundBin] ?? 0;
  const fundamentalLin = magLinear[fundBin] ?? 0;
  const fundamentalDb = magDb[fundBin] ?? -100;

  // Extract harmonics 1..5 and compute THD%
  const harmonics: FftHarmonic[] = [];
  let harmonicSqSum = 0;
  for (let order = 1; order <= 5; order++) {
    const targetBin = Math.round(fundBin * order);
    if (targetBin >= halfN) break;
    // Search +/- 2 bins for spectral peak
    let bestB = targetBin;
    for (let b = Math.max(2, targetBin - 2); b <= Math.min(halfN - 1, targetBin + 2); b++) {
      if (magLinear[b] > magLinear[bestB]) bestB = b;
    }
    harmonics.push({
      order,
      freqHz: freqs[bestB],
      magDb: magDb[bestB],
      magLinear: magLinear[bestB],
    });
    if (order >= 2) harmonicSqSum += magLinear[bestB] * magLinear[bestB];
  }

  const thdPct = fundamentalLin > 1e-5
    ? Math.min(200, (Math.sqrt(harmonicSqSum) / fundamentalLin) * 100)
    : 0;

  return {
    freqs,
    magDb,
    magLinear,
    fundamentalHz,
    fundamentalDb,
    harmonics,
    thdPct,
  };
}

export interface TraceIntersection {
  t: number;
  v: number;
  traceA: string;
  traceB: string;
}

/**
 * Linearly interpolates a trace value at continuous timestamp `t` using binary search.
 * Enables smooth sub-sample inspection across steep square/comparator edges.
 */
export function interpolateTraceAt(times: number[], values: number[], t: number): number {
  const n = Math.min(times.length, values.length);
  if (n === 0) return 0;
  if (n === 1 || t <= times[0]) return values[0];
  if (t >= times[n - 1]) return values[n - 1];

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const t0 = times[lo];
  const t1 = times[hi];
  const span = t1 - t0;
  if (span <= 0) return values[lo];
  const alpha = Math.min(1, Math.max(0, (t - t0) / span));
  return values[lo] + alpha * (values[hi] - values[lo]);
}

/**
 * Finds exact sub-sample segment intersections between all pairs of visible traces
 * inside the time range [tMin, tMax].
 */
export function findTraceIntersections(
  times: number[],
  traces: TransientTrace[],
  tMin: number,
  tMax: number,
  maxCount = 200,
): TraceIntersection[] {
  const out: TraceIntersection[] = [];
  if (times.length < 2 || traces.length < 2) return out;

  for (let a = 0; a < traces.length; a++) {
    const trA = traces[a];
    for (let b = a + 1; b < traces.length; b++) {
      const trB = traces[b];
      const len = Math.min(times.length, trA.values.length, trB.values.length);
      for (let i = 0; i < len - 1; i++) {
        const t0 = times[i];
        const t1 = times[i + 1];
        if (t1 < tMin || t0 > tMax) continue;

        const d0 = trA.values[i] - trB.values[i];
        const d1 = trA.values[i + 1] - trB.values[i + 1];
        const crosses = (d0 <= 0 && d1 >= 0) || (d0 >= 0 && d1 <= 0);
        if (!crosses || Math.abs(d1 - d0) <= 1e-9) continue;

        const alpha = Math.min(1, Math.max(0, -d0 / (d1 - d0)));
        const t = t0 + alpha * (t1 - t0);
        if (t < tMin || t > tMax) continue;
        const v = trA.values[i] + alpha * (trA.values[i + 1] - trA.values[i]);

        const dup = out.some(
          (ix) =>
            ix.traceA === trA.name &&
            ix.traceB === trB.name &&
            Math.abs(ix.t - t) < 1e-9,
        );
        if (!dup) {
          out.push({ t, v, traceA: trA.name, traceB: trB.name });
          if (out.length >= maxCount) return out;
        }
      }
    }
  }
  return out;
}
