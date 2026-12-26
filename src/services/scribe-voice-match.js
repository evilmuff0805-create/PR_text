// Local acoustic comparison, not word recognition or phoneme alignment.
// Acceptance is deliberately stricter than merely finding a DTW minimum.
const HOP = .01, WIDTH = .025, EPS = 1e-8;
const finite = Number.isFinite;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const rounded = value => finite(value) ? +value.toFixed(6) : null;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const BANKS = 20, FFT = 256;
const mel = hz => 2595 * Math.log10(1 + hz / 700);
const hz = value => 700 * (10 ** (value / 2595) - 1);
const bins = Array.from({ length: BANKS + 2 }, (_, i) => Math.floor((FFT + 1) * hz(mel(4000) * i / (BANKS + 1)) / 8000));
const window = Float64Array.from({ length: 200 }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / 199));
const dct = Array.from({ length: 12 }, (_, k) => Float64Array.from({ length: BANKS }, (_, i) => Math.cos(Math.PI * (k + 1) * (i + .5) / BANKS)));

function spectrum(samples, offset) {
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  let power = 0, mean = 0;
  for (let i = 0; i < 200; i += 1) mean += samples[offset + i];
  mean /= 200;
  for (let i = 0; i < 200; i += 1) {
    const value = samples[offset + i] - mean;
    if (!finite(value) || Math.abs(value) > 4) return null;
    re[i] = value * window[i]; power += value * value;
  }
  for (let i = 1, j = 0; i < FFT; i += 1) {
    let bit = FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let size = 2; size <= FFT; size *= 2) {
    const angle = -2 * Math.PI / size, c = Math.cos(angle), s = Math.sin(angle);
    for (let first = 0; first < FFT; first += size) {
      let wr = 1, wi = 0;
      for (let j = 0; j < size / 2; j += 1) {
        const a = first + j, b = a + size / 2;
        const tr = wr * re[b] - wi * im[b], ti = wr * im[b] + wi * re[b];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const next = wr * c - wi * s; wi = wr * s + wi * c; wr = next;
      }
    }
  }
  const energies = Float64Array.from({ length: BANKS }, (_, k) => {
    let sum = 0;
    for (let i = bins[k]; i < bins[k + 2]; i += 1) {
      const weight = i <= bins[k + 1] ? (i - bins[k]) / Math.max(1, bins[k + 1] - bins[k])
        : (bins[k + 2] - i) / Math.max(1, bins[k + 2] - bins[k + 1]);
      sum += (re[i] ** 2 + im[i] ** 2) * weight;
    }
    return Math.log(Math.max(1e-12, sum));
  });
  const vector = Float64Array.from(dct, row => row.reduce((sum, value, i) => sum + value * energies[i], 0));
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  for (let i = 0; i < vector.length; i += 1) vector[i] /= norm || 1;
  return { vector, db: 10 * Math.log10(power / 200 + 1e-15) };
}

function sequence(channel, origin, start, end) {
  const first = Math.max(0, Math.ceil((start - origin) * 8000 - EPS));
  const last = Math.min(channel.length, Math.floor((end - origin) * 8000 + EPS));
  const frames = [];
  for (let offset = first; offset + 200 <= last; offset += 80) {
    const frame = spectrum(channel, offset);
    if (!frame) return null;
    frames.push({ ...frame, start: origin + offset / 8000 });
  }
  const peak = Math.max(-150, ...frames.map(frame => frame.db));
  for (const frame of frames) frame.level = clamp((frame.db - peak) / 40, -2, 0);
  return frames;
}

function distance(a, b) {
  if (a.db < -55 || b.db < -55) return 1.5;
  let dot = 0;
  for (let i = 0; i < a.vector.length; i += 1) dot += a.vector[i] * b.vector[i];
  return Math.max(0, 1 - dot) + .08 * Math.abs(a.level - b.level);
}

// The two directions are tested separately. Their agreement is a numerical
// consistency check, not independent acoustic proof of a correct word.
function align(query, target, point, reversed = false) {
  const q = reversed ? [...query].reverse() : query;
  const t = reversed ? [...target].reverse() : target;
  const n = t.length, m = q.length;
  let costs = new Float64Array(n + 1), steps = new Uint16Array(n + 1), starts = new Int16Array(n + 1);
  for (let j = 0; j <= n; j += 1) starts[j] = j;
  for (let i = 1; i <= m; i += 1) {
    const next = new Float64Array(n + 1).fill(Infinity), counts = new Uint16Array(n + 1), begin = new Int16Array(n + 1);
    for (let j = 1; j <= n; j += 1) {
      const options = [costs[j - 1], costs[j] + .04, next[j - 1] + .04];
      const choice = options[0] <= options[1] && options[0] <= options[2] ? 0 : options[1] <= options[2] ? 1 : 2;
      next[j] = options[choice] + distance(q[i - 1], t[j - 1]);
      counts[j] = (choice === 0 ? steps[j - 1] : choice === 1 ? steps[j] : counts[j - 1]) + 1;
      begin[j] = choice === 0 ? starts[j - 1] : choice === 1 ? starts[j] : begin[j - 1];
    }
    costs = next; steps = counts; starts = begin;
  }
  let best = null;
  const templateDuration = (m - 1) * HOP + WIDTH;
  for (let j = 1; j <= n; j += 1) {
    const a = starts[j], b = j - 1;
    if (a > b) continue;
    const start = reversed ? t[b].start : t[a].start;
    const end = (reversed ? t[a].start : t[b].start) + WIDTH;
    if (end - start < Math.max(.08, templateDuration * .6) || end - start > templateDuration * 1.7
      || point < start - .035 || point > end + .035) continue;
    const cost = costs[j] / steps[j];
    if (!best || cost < best.cost) best = { start, end, cost };
  }
  return best;
}

function usable(reference, channelCount) {
  return reference && finite(reference.start) && finite(reference.end) && finite(reference.origin)
    && reference.end - reference.start >= .08 - EPS && reference.end - reference.start <= 2
    && reference.start >= reference.origin - EPS && Array.isArray(reference.channels)
    && reference.channels.length === channelCount && reference.channels.every(channel => channel instanceof Float32Array
      && reference.end <= reference.origin + channel.length / 8000 + EPS);
}

export function matchPointVoice({ channels, rate, origin, point, left, right, references = [], alternatives = [] } = {}) {
  const reject = (reason, details = {}) => ({ start: null, end: null, score: 0, accepted: false, reason, ...details });
  if (rate !== 8000 || !Array.isArray(channels) || channels.length < 1 || channels.length > 2
    || channels.some(channel => !(channel instanceof Float32Array)) || ![origin, point, left, right].every(finite)
    || left > point || right < point || right <= left || right - left > 2.001
    || left < origin - EPS || channels.some(channel => right > origin + channel.length / rate + EPS)) return reject('invalid_window');
  if (!Array.isArray(references) || !Array.isArray(alternatives) || references.length > 8 || alternatives.length > 8) return reject('reference_limit');
  const refs = references.filter(reference => usable(reference, channels.length));
  const distinct = new Set(refs.map(reference => `${reference.start}:${reference.end}:${reference.origin}`));
  if (refs.length < 3 || distinct.size < 3) return reject('insufficient_independent_references');
  const controls = alternatives.filter(reference => usable(reference, channels.length));
  if (!controls.length) return reject('missing_contrast_controls');
  const channelResults = [];
  for (let c = 0; c < channels.length; c += 1) {
    const target = sequence(channels[c], origin, left, right);
    if (!target || target.length < 8) return reject('insufficient_window_frames');
    const matches = refs.map(reference => {
      const query = sequence(reference.channels[c], reference.origin, reference.start, reference.end);
      if (!query || query.length < 6) return null;
      const forward = align(query, target, point), backward = align(query, target, point, true);
      if (!forward || !backward) return null;
      return { start: (forward.start + backward.start) / 2, end: (forward.end + backward.end) / 2,
        cost: (forward.cost + backward.cost) / 2, forward, backward,
        disagreement: Math.max(Math.abs(forward.start - backward.start), Math.abs(forward.end - backward.end)) };
    }).filter(Boolean);
    if (matches.length < 3) return reject('insufficient_bidirectional_matches', { matchedReferences: matches.length });
    const start = median(matches.map(match => match.start)), end = median(matches.map(match => match.end));
    const supporting = matches.filter(match => Math.abs(match.start - start) <= .03 + EPS
      && Math.abs(match.end - end) <= .03 + EPS && match.disagreement <= .02 + EPS);
    const cost = median(matches.map(match => match.cost));
    const contrast = controls.map(reference => {
      const query = sequence(reference.channels[c], reference.origin, reference.start, reference.end);
      const forward = query && align(query, target, point), backward = query && align(query, target, point, true);
      return forward && backward ? (forward.cost + backward.cost) / 2 : Infinity;
    });
    const alternativeCost = Math.min(...contrast);
    const voice = target.filter(frame => frame.start >= start - EPS && frame.start + WIDTH <= end + EPS);
    const changes = voice.slice(1).map((frame, i) => distance(frame, voice[i]));
    const variable = changes.length >= 5 && median(changes) > .001;
    const passed = supporting.length >= 3 && supporting.length >= Math.ceil(refs.length * .65)
      && cost <= .28 && finite(alternativeCost) && alternativeCost - cost >= .06
      && alternativeCost >= cost * 1.25 && variable;
    channelResults.push({ channel: c, start, end, cost, alternativeCost, supporting: supporting.length,
      references: refs.length, passed, variable, matches });
  }
  const start = median(channelResults.map(result => result.start)), end = median(channelResults.map(result => result.end));
  const channelAgreement = channelResults.every(result => Math.abs(result.start - start) <= .02 + EPS
    && Math.abs(result.end - end) <= .02 + EPS);
  const cost = median(channelResults.map(result => result.cost));
  const accepted = channelResults.every(result => result.passed) && channelAgreement && start >= left - EPS && end <= right + EPS;
  return { start: rounded(start), end: rounded(end), score: rounded(1 / (1 + cost)), accepted,
    reason: accepted ? 'bidirectional_reference_consensus' : !channelAgreement ? 'channel_boundary_disagreement'
      : channelResults.some(result => !result.variable) ? 'stationary_or_insufficient_voice'
        : channelResults.some(result => result.supporting < 3) ? 'reference_boundary_disagreement'
          : 'insufficient_contrast_or_match',
    method: 'local_logmel_bidirectional_subsequence_dtw', frameSeconds: WIDTH, hopSeconds: HOP,
    rate, origin, left, right, point, referenceCount: refs.length, alternativeCount: controls.length,
    channelResults: channelResults.map(result => ({ ...result, start: rounded(result.start), end: rounded(result.end),
      cost: rounded(result.cost), alternativeCost: rounded(result.alternativeCost), matches: result.matches.map(match => ({
        start: rounded(match.start), end: rounded(match.end), cost: rounded(match.cost), disagreement: rounded(match.disagreement),
        forward: { start: rounded(match.forward.start), end: rounded(match.forward.end), cost: rounded(match.forward.cost) },
        backward: { start: rounded(match.backward.start), end: rounded(match.backward.end), cost: rounded(match.backward.cost) } })) })) };
}
