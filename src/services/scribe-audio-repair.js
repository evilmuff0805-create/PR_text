import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { parseNativeWave, tryAcquireLocalAudioAnalysis } from './local-transcript-review.js';
import { scribePointWindowRange } from './scribe-point-analysis.js';

const run = promisify(execFile);
const EPSILON = 1e-9;
const LIMITS = Object.freeze({ rows: 5_000, windows: 192, seconds: 96, bytes: 32 * 1024 * 1024,
  inputBytes: 64 * 1024 * 1024, timeoutMs: 10_000, before: .10, after: .45 });
const finite = value => typeof value === 'number' && Number.isFinite(value);
const lexical = text => String(text ?? '').normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
const valid = row => row && finite(row.start) && finite(row.end) && row.start >= 0 && row.end >= row.start;
const owner = row => Number.isSafeInteger(row?.speaker) ? `speaker:${row.speaker}`
  : Number.isSafeInteger(row?.scribeTurn) ? `turn:${row.scribeTurn}` : null;

function sample(buffer, wave, frame, channel) {
  const offset = wave.start + frame * wave.blockAlign + channel * wave.bytes;
  if (wave.encoding === 3) return wave.bytes === 4 ? buffer.readFloatLE(offset) : buffer.readDoubleLE(offset);
  return wave.bytes === 1 ? (buffer[offset] - 128) / 128
    : buffer.readIntLE(offset, wave.bytes) / 2 ** (wave.bytes * 8 - 1);
}

function windowData(buffer, wave, window, baseFrame = 0) {
  const length = window.last - window.first;
  const channels = Array.from({ length: wave.channels }, () => new Float32Array(length));
  const active = new Uint8Array(length);
  const energy = new Array(wave.channels).fill(0);
  for (let frame = 0; frame < length; frame += 1) {
    for (let channel = 0; channel < wave.channels; channel += 1) {
      const value = sample(buffer, wave, baseFrame + frame, channel);
      if (!finite(value) || Math.abs(value) > 4) return null;
      channels[channel][frame] = value;
      if (value !== 0) active[frame] = 1;
      energy[channel] += value * value;
    }
  }
  const selectedChannel = energy.indexOf(Math.max(...energy));
  return { channels, active, pcm: channels[selectedChannel], selectedChannel };
}

function features(samples, rate) {
  const stride = Math.max(1, Math.floor(rate / 8_000));
  const effectiveRate = rate / stride;
  const values = [];
  let mean = 0;
  for (let i = 0; i < samples.length; i += stride) { values.push(samples[i]); mean += samples[i]; }
  mean /= values.length || 1;
  let power = 0;
  let crossings = 0;
  for (let i = 0; i < values.length; i += 1) {
    values[i] -= mean;
    power += values[i] ** 2;
    if (i && values[i] * values[i - 1] < 0) crossings += 1;
  }
  if (power <= 0) return { periodicity: 0, centroid: 0, entropy: 0, bandRatio: 0, pitch: 0, zcr: 0 };
  let periodicity = 0;
  let pitch = 0;
  for (let lag = Math.ceil(effectiveRate / 400); lag <= Math.floor(effectiveRate / 75) && lag < values.length / 1.5; lag += 1) {
    let product = 0, left = 0, right = 0;
    for (let i = lag; i < values.length; i += 1) {
      product += values[i] * values[i - lag]; left += values[i] ** 2; right += values[i - lag] ** 2;
    }
    const correlation = product / Math.sqrt(left * right || 1);
    if (correlation > periodicity) { periodicity = correlation; pitch = effectiveRate / lag; }
  }
  const bins = [];
  let total = 0, centroid = 0, band = 0;
  for (let k = 1; k <= 24; k += 1) {
    const frequency = k * Math.min(effectiveRate / 2, 4_000) / 25;
    const coefficient = 2 * Math.cos(2 * Math.PI * frequency / effectiveRate);
    let a = 0, b = 0;
    for (const value of values) { const current = value + coefficient * a - b; b = a; a = current; }
    const energy = Math.max(0, a * a + b * b - coefficient * a * b);
    bins.push(energy); total += energy; centroid += frequency * energy;
    if (frequency >= 250 && frequency <= 3_400) band += energy;
  }
  let entropy = 0;
  for (const energy of bins) { const p = energy / (total || 1); if (p) entropy -= p * Math.log(p); }
  return { periodicity, pitch, centroid: centroid / (total || 1), entropy: entropy / Math.log(bins.length),
    bandRatio: band / (total || 1), zcr: crossings / values.length };
}

export { features as scribeVoiceFeatures };

function variation(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length || 1)) / (mean || 1);
}

function inspectIsland(data, window, rate, row) {
  const offset = window.first / rate;
  const point = Math.round(row.start * rate) - window.first;
  const width = Math.max(1, Math.round(rate * .02));
  const hop = Math.max(1, Math.round(rate * .01));
  const blocks = [];
  let peak = 0;
  for (let first = 0; first + width <= data.pcm.length; first += hop) {
    let energy = 0;
    for (let i = first; i < first + width; i += 1) energy += data.pcm[i] ** 2;
    const rms = Math.sqrt(energy / width);
    blocks.push({ first, end: first + width, rms }); peak = Math.max(peak, rms);
  }
  if (!peak) return { reason: 'exact_silence' };
  const energetic = blocks.filter(block => block.rms >= peak * .15 && block.end > point);
  if (energetic.length < 4) return { reason: 'insufficient_voicing' };
  const characteristics = energetic.map(block => features(data.pcm.subarray(block.first, block.end), rate));
  const strongVoiced = characteristics.filter(value => value.periodicity >= .55 && value.bandRatio >= .45
    && value.entropy >= .20 && value.entropy <= .93 && value.zcr >= .015 && value.zcr <= .40);
  // Low-pitched speech can be dominated by its fundamental below 250Hz. This
  // wider feature gate supplies review candidates only, never automatic proof.
  const voiced = characteristics.filter(value => value.periodicity >= .65 && value.bandRatio >= .15
    && value.entropy >= .12 && value.entropy <= .93 && value.zcr >= .01 && value.zcr <= .40);
  const voicedRatio = voiced.length / characteristics.length;
  const centroidVariation = variation(voiced.map(value => value.centroid));
  const pitchVariation = variation(voiced.map(value => value.pitch));
  if (voiced.length < 4 || voicedRatio < .60 || centroidVariation < .035 || pitchVariation < .015) {
    return { reason: 'noise_music_or_stationary_signal', voicedRatio, centroidVariation, pitchVariation };
  }
  let first = data.active.indexOf(1);
  let last = data.active.lastIndexOf(1) + 1;
  const beforeFrames = Math.ceil(rate * .03), afterFrames = Math.ceil(rate * .04);
  const exactIsolated = first >= point && first >= beforeFrames
    && data.active.length - last >= afterFrames && last - first >= rate * .06;
  const firstEnergetic = energetic[0].first;
  const lastEnergetic = energetic.at(-1).end;
  const quietBefore = blocks.filter(block => block.end <= point).slice(0, 3);
  const quietAfter = blocks.filter(block => block.first >= lastEnergetic).slice(-3);
  const backgroundSeparated = quietBefore.length >= 3 && quietAfter.length >= 3
    && quietBefore.every(block => block.rms <= peak * .08) && quietAfter.every(block => block.rms <= peak * .10);
  if (!exactIsolated && !backgroundSeparated) return { reason: 'not_isolated', voicedRatio, centroidVariation, pitchVariation };
  if (!exactIsolated) { first = Math.max(point, firstEnergetic); last = lastEnergetic; }
  const end = offset + last / rate;
  if (end <= row.end + EPSILON || end - row.start > LIMITS.after + EPSILON) return { reason: 'no_supported_extension' };
  const highConfidence = exactIsolated && strongVoiced.length >= 4 && strongVoiced.length / characteristics.length >= .60;
  return { end, exactIsolated, highConfidence, evidence: { method: 'native_channel_voicing', exactZeroEdges: exactIsolated,
    voicedRatio: +voicedRatio.toFixed(3), centroidVariation: +centroidVariation.toFixed(3),
    pitchVariation: +pitchVariation.toFixed(3), sampleRate: rate, channels: data.channels.length } };
}

function sourceAnchors(row, sources) {
  const wanted = lexical(row.text), identity = owner(row);
  if (!wanted || !identity) return [];
  const matches = [];
  for (const source of sources) {
    if (owner(source) !== identity || !Array.isArray(source.sourceWords)) continue;
    const words = source.sourceWords;
    if (lexical(source.text) !== words.map(word => lexical(word?.word)).join('')) continue;
    for (let first = 0; first < words.length; first += 1) {
      if (!valid(words[first]) || Math.abs(words[first].start - row.start) > EPSILON) continue;
      let text = '';
      for (let last = first; last < words.length && last < first + 32; last += 1) {
        if (!valid(words[last]) || (last > first && words[last].start < words[last - 1].end - EPSILON)) break;
        text += lexical(words[last].word);
        if (text.length > wanted.length) break;
        if (text === wanted) matches.push({ source, words: words.slice(first, last + 1), end: words[last].end,
          positive: words.slice(first, last + 1).every(word => word.end > word.start) });
      }
    }
  }
  return matches;
}

function exclusivelyOwned(row, index, end, rows, sources, anchor) {
  for (let i = 0; i < rows.length; i += 1) {
    const other = rows[i];
    if (i === index || !valid(other)) continue;
    if (other.start < end - EPSILON && other.end > row.start + EPSILON) return false;
    if (other.start === other.end && other.start >= row.start && other.start < end) return false;
  }
  for (const source of sources) {
    for (const word of source.sourceWords ?? []) {
      if (anchor.words.includes(word) || !valid(word)) continue;
      if (word.start < end - EPSILON && word.end > row.start + EPSILON) return false;
      if (word.start === word.end && word.start >= row.start && word.start < end) return false;
    }
  }
  return true;
}

// Topology is independent of signal strength. In particular, a loud channel
// cannot decide which of several point rows at one timestamp owns that sound.
function pointContext(row, index, rows) {
  const sameStartIndices = [], touchingPreviousIndices = [], overlappingIndices = [];
  let sameStartCount = 0, touchingPreviousCount = 0, overlappingCount = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const other = rows[i];
    if (i === index || !valid(other)) continue;
    if (Math.abs(other.start - row.start) <= EPSILON) {
      sameStartCount += 1;
      if (sameStartIndices.length < 8) sameStartIndices.push(i);
    } else if (other.start < row.start && Math.abs(other.end - row.start) <= EPSILON) {
      touchingPreviousCount += 1;
      if (touchingPreviousIndices.length < 8) touchingPreviousIndices.push(i);
    } else if (other.start < row.start && other.end > row.start) {
      overlappingCount += 1;
      if (overlappingIndices.length < 8) overlappingIndices.push(i);
    }
  }
  return { ...(index ? { previousIndex: index - 1 } : {}),
    ...(index + 1 < rows.length ? { nextIndex: index + 1 } : {}),
    sameStartIndices, sameStartCount, touchingPreviousIndices, touchingPreviousCount,
    overlappingIndices, overlappingCount };
}

function pointSourceConflicts(row, end, sources, anchor) {
  const sourceConflictIndices = [];
  let sourceConflictCount = 0;
  for (let index = 0; index < sources.length; index += 1) {
    const words = Array.isArray(sources[index]?.sourceWords) ? sources[index].sourceWords : [];
    const conflict = words.some(word => !anchor.words.includes(word) && valid(word)
      && ((word.start < end - EPSILON && word.end > row.start + EPSILON)
        || (word.start === word.end && word.start >= row.start && word.start < end)));
    if (!conflict) continue;
    sourceConflictCount += 1;
    if (sourceConflictIndices.length < 8) sourceConflictIndices.push(index);
  }
  return { sourceConflictIndices, sourceConflictCount };
}

// This is a listening aid, never automatic proof. It follows a changing,
// initially voiced point through a decaying tail and a sustained loss of
// voicing. Constant tones, a high preceding noise floor, renewed voicing, and
// incomplete windows supply no endpoint. All source/row ownership gates still
// apply. The returned centre of an observed frame is explicitly an estimate.
function pointDecayCandidate(data, window, rate, row) {
  const point = Math.round(row.start * rate) - window.first;
  const width = Math.round(rate * .03), hop = Math.round(rate * .01);
  const frame = offset => {
    const first = point + offset * hop;
    if (first < 0 || first + width > data.pcm.length) return null;
    const pcm = data.pcm.subarray(first, first + width);
    let energy = 0;
    for (const value of pcm) energy += value * value;
    return { db: 10 * Math.log10(energy / width + 1e-15), ...features(pcm, rate) };
  };
  const before = [-9, -8, -7, -6].map(frame);
  const frames = Array.from({ length: 41 }, (_, index) => frame(index));
  if (before.some(value => !value) || frames.some(value => !value)) return;
  const voice = value => value.db > -48 && value.periodicity >= .60
    && value.entropy >= .12 && value.entropy <= .93 && value.bandRatio >= .15
    && value.zcr >= .01 && value.zcr <= .40;
  if (frames.slice(0, 5).filter(voice).length < 4 || !frames.slice(0, 2).every(voice)) return;
  const peak = Math.max(...frames.slice(0, 9).map(value => value.db));
  if (peak - Math.max(...before.map(value => value.db)) < 18) return;
  let last = -1;
  for (let index = 0; index < frames.length - 1; index += 1) {
    if (frames[index].periodicity < .55 && frames[index + 1].periodicity < .55) {
      last = index - 1;
      break;
    }
  }
  if (last < 6 || last > 29) return;
  const speech = frames.slice(0, last + 1), tail = speech.slice(-4);
  const after = frames.slice(last + 2, last + 9);
  if (speech.filter(voice).length < Math.ceil(speech.length * .8)
    || peak - tail.at(-1).db < 6 || tail.at(-1).db > tail[0].db - 3
    || after.length < 7 || after.some(value => value.periodicity >= .55 || value.db > peak - 10)
    || frames.slice(last + 2).some(value => voice(value) && value.db > peak - 10)
    || variation(speech.map(value => value.centroid)) < .08
    || variation(speech.map(value => value.pitch)) < .015
    || Math.max(...speech.map(value => value.entropy)) - Math.min(...speech.map(value => value.entropy)) < .08) return;
  const end = +(row.start + last * .01 + .015).toFixed(6);
  return { end, evidence: { method: 'native_point_voiced_decay', exactZeroEdges: false,
    sampleRate: rate, channels: data.channels.length, selectedChannel: data.selectedChannel,
    voicedFrames: speech.filter(voice).length, inspectedFrames: frames.length,
    decayDb: +Math.min(120, peak - tail.at(-1).db).toFixed(1),
    quietFrames: after.length, endpoint: 'last_voiced_frame_centre', automatic: false } };
}

/** Local bounded evidence only. The callback receives one original channel,
 * never an average/downmix; it may inspect a window without changing this repair. */
export async function repairScribeAudio(segments, {
  buffer, originalname, signal, sourceSegments = [], inspectWindow, runProcess = run, reviewUnresolvedPoints = false,
  pointWindowRanges = false, inspectionOnly = false, inspectionRanges,
} = {}) {
  const summary = { version: 1, considered: 0, inspected: 0, repaired: 0, zeroRepaired: 0,
    shortRepaired: 0, candidates: [], reasons: {}, decodedBytes: 0, windows: 0 };
  const rows = Array.isArray(segments) ? segments.map(row => ({ ...row })) : [];
  const pointReviews = new Map();
  const result = () => {
    if (reviewUnresolvedPoints === true) {
      summary.pointReviews = [...pointReviews.values()].map(entry => entry.reason !== 'not_analyzed' ? entry : {
        ...entry, reason: Object.keys(summary.reasons).at(-1) ?? 'not_analyzed',
        reasons: [Object.keys(summary.reasons).at(-1) ?? 'not_analyzed'],
      });
    }
    return { segments: rows, summary };
  };
  const reason = name => { summary.reasons[name] = (summary.reasons[name] ?? 0) + 1; };
  const custom = inspectionOnly && inspectionRanges instanceof Map;
  const targets = custom ? [...inspectionRanges.keys()].slice(0, LIMITS.windows)
    .map(index => ({ index, row: rows[index] })).filter(({ row }) => valid(row))
    : rows.map((row, index) => ({ row, index })).filter(({ row }) => valid(row)
    && lexical(row.text) && row.end - row.start < .2 - EPSILON && !row.scribeRepair
    && (!pointWindowRanges || row.start === row.end && row.scribeTimingMissing && !row.scribeAudioCandidate))
    .sort((a, b) => (a.row.end > a.row.start) - (b.row.end > b.row.start) || a.index - b.index);
  summary.considered = targets.length;
  if (reviewUnresolvedPoints === true && rows.length <= LIMITS.rows) {
    for (const { row, index } of targets) {
      if (row.start !== row.end) continue;
      const context = pointContext(row, index, rows);
      const reasons = [row.speaker != null ? 'speaker_scope' : null,
        row.timingSource === 'manual' || row.fixedCuePlan || row.wordAlignedCues
          || row.subtitleReview?.timingConfirmation ? 'protected_timing' : null,
        context.sameStartCount ? 'same_start_rows' : null,
        context.touchingPreviousCount ? 'previous_boundary_touch' : null,
        context.overlappingCount ? 'overlapping_rows' : null].filter(Boolean);
      pointReviews.set(index, { index, start: row.start, sourceEnd: row.end, status: 'review',
        reason: reasons[0] ?? 'not_analyzed', reasons, context });
    }
  }
  const pointReason = (index, name, details = {}) => {
    const entry = pointReviews.get(index);
    if (!entry) return;
    const reasons = [...new Set([...entry.reasons.filter(value => value !== 'not_analyzed'), name])];
    pointReviews.set(index, { ...entry, ...details, reason: reasons[0], reasons });
  };
  const topologyBlocked = index => pointReviews.get(index)?.reasons.some(name =>
    ['speaker_scope', 'protected_timing', 'same_start_rows', 'previous_boundary_touch', 'overlapping_rows'].includes(name));
  if (!targets.length) return result();
  if (rows.length > LIMITS.rows || !Buffer.isBuffer(buffer) || buffer.length > LIMITS.inputBytes) {
    reason('input_unavailable_or_limit'); return result();
  }
  if (signal?.aborted) { reason('aborted'); return result(); }
  const release = tryAcquireLocalAudioAnalysis();
  if (!release) { reason('busy'); return result(); }
  const deadline = Date.now() + LIMITS.timeoutMs;
  let temporary;
  try {
    let wave = parseNativeWave(buffer, { signal, deadline });
    let sampleRate = wave?.sampleRate, channels = wave?.channels, duration = wave ? wave.frames / wave.sampleRate : null;
    const options = () => ({ timeout: Math.max(1, deadline - Date.now()), maxBuffer: LIMITS.bytes,
      signal, windowsHide: true, encoding: 'buffer' });
    if (!wave) {
      if (buffer.toString('ascii', 0, 4) === 'RIFF' || !/\.mp3$/iu.test(String(originalname ?? ''))) {
        reason('unsupported_audio'); return result();
      }
      temporary = join(tmpdir(), `scribe-repair-${randomUUID()}.mp3`);
      await writeFile(temporary, buffer, { signal });
      const probe = await runProcess('ffprobe', ['-v', 'error', '-f', 'mp3', '-protocol_whitelist', 'file', '-select_streams', 'a:0', '-show_entries',
        'stream=codec_name,sample_rate,channels:format=duration', '-of', 'json', temporary], options());
      const parsed = JSON.parse(probe.stdout.toString());
      const stream = parsed.streams?.[0];
      sampleRate = Number(stream?.sample_rate); channels = Number(stream?.channels); duration = Number(parsed.format?.duration);
      if (stream?.codec_name !== 'mp3' || !Number.isSafeInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000
        || !Number.isSafeInteger(channels) || channels < 1 || channels > 8 || !finite(duration) || duration <= 0) {
        reason('unsupported_decode_format'); return result();
      }
    }
    // Reference clips and targets must go through exactly the same resampler.
    // Crop by sample index after resampling, never by approximate MP3 seeks.
    if (custom && !wave) sampleRate = 8000;
    const windows = [];
    let totalFrames = 0;
    for (const target of targets) {
      const { before, after } = pointWindowRanges ? scribePointWindowRange(target.row) : LIMITS;
      const range = custom && inspectionRanges.get(target.index);
      if (custom && (!finite(range?.start) || !finite(range?.end) || range.start < 0 || range.end <= range.start
        || range.end - range.start > 8 || range.start > target.row.start || range.end < target.row.start)) continue;
      const first = Math.max(0, Math.floor((custom ? range.start : target.row.start - before) * sampleRate));
      const last = Math.min(Math.floor(duration * sampleRate), Math.ceil((custom ? range.end : target.row.start + after) * sampleRate));
      const frames = last - first;
      if ((!custom && last < Math.ceil((target.row.start + .24) * sampleRate)) || frames <= 0
        || windows.length >= LIMITS.windows || (totalFrames + frames) / sampleRate > LIMITS.seconds
        || (totalFrames + frames) * channels * 4 > LIMITS.bytes) {
        reason('window_or_budget_limit'); pointReason(target.index, 'window_or_budget_limit'); continue;
      }
      windows.push({ ...target, first, last }); totalFrames += frames;
    }
    // Decode in temporal order: future concat branches must not retain a full
    // earlier timeline while waiting for a later requested window.
    windows.sort((a, b) => a.first - b.first || a.index - b.index);
    summary.windows = windows.length;
    if (!windows.length) return result();
    let decoded;
    if (!wave) {
      const labels = windows.map((_, index) => `[w${index}]`).join('');
      const filters = [`[0:a:0]${custom ? 'aresample=8000,' : ''}asplit=${windows.length}${labels}`,
        ...windows.map((window, index) => `[w${index}]atrim=start_sample=${window.first}:end_sample=${window.last},asetpts=PTS-STARTPTS[t${index}]`),
        `${windows.map((_, index) => `[t${index}]`).join('')}concat=n=${windows.length}:v=0:a=1[out]`].join(';');
      const response = await runProcess('ffmpeg', ['-nostdin', '-xerror', '-hide_banner', '-loglevel', 'error', '-threads', '1',
        '-filter_complex_threads', '1', '-f', 'mp3', '-protocol_whitelist', 'file', '-c:a', 'mp3float', '-i', temporary, '-filter_complex', filters, '-map', '[out]',
        '-vn', '-sn', '-dn', '-c:a', 'pcm_f32le', '-threads', '1', '-f', 'f32le', 'pipe:1'], options());
      decoded = response.stdout;
      if (!Buffer.isBuffer(decoded) || decoded.length !== totalFrames * channels * 4) {
        reason('decoded_frame_mismatch'); return result();
      }
      summary.decodedBytes = decoded.length;
    }
    let cursor = 0;
    const sources = Array.isArray(sourceSegments) ? sourceSegments : [];
    for (const window of windows) {
      if (signal?.aborted || Date.now() >= deadline) { reason(signal?.aborted ? 'aborted' : 'analysis_limit'); break; }
      const data = wave ? windowData(buffer, wave, window, window.first)
        : windowData(decoded, { start: 0, encoding: 3, bytes: 4, blockAlign: channels * 4, channels }, window, cursor);
      cursor += window.last - window.first;
      if (!data) { reason('invalid_samples'); pointReason(window.index, 'invalid_samples'); continue; }
      summary.inspected += 1;
      if (typeof inspectWindow === 'function') {
        try { await inspectWindow(window.index, data.pcm, sampleRate, window.first / sampleRate,
          { channels, selectedChannel: data.selectedChannel, origin: 'decoded_sample_zero',
            windowStart: window.first / sampleRate, windowEnd: window.last / sampleRate },
          custom ? data.channels : undefined); }
        catch { reason('inspection_callback_failed'); }
      }
      if (inspectionOnly) continue;
      const detection = inspectIsland(data, window, sampleRate, window.row);
      if (!detection.end) {
        reason(detection.reason); pointReason(window.index, detection.reason);
        // The opt-in review path adds a bounded estimate without relaxing any
        // automatic repair threshold or changing the ordinary/batch defaults.
        if (pointReviews.has(window.index) && !topologyBlocked(window.index)) {
          const anchors = sourceAnchors(window.row, sources);
          if (anchors.length !== 1) {
            pointReason(window.index, anchors.length ? 'ambiguous_word_anchor' : 'missing_word_anchor'); continue;
          }
          const anchor = anchors[0];
          const candidate = !anchor.positive && pointDecayCandidate(data, window, sampleRate, window.row);
          if (candidate && exclusivelyOwned(window.row, window.index, candidate.end, rows, sources, anchor)) {
            const entry = pointReviews.get(window.index);
            pointReviews.set(window.index, { ...entry, reason: 'voiced_decay_review',
              reasons: ['voiced_decay_review', ...entry.reasons], candidateEnd: candidate.end,
              evidence: candidate.evidence });
            summary.candidates.push({ index: window.index, start: window.row.start, end: candidate.end,
              kind: 'point_voice_decay', evidence: candidate.evidence, status: 'review' });
          } else if (candidate) pointReason(window.index, 'source_or_row_conflict', {
            context: { ...pointReviews.get(window.index).context,
              ...pointSourceConflicts(window.row, candidate.end, sources, anchor) },
          });
        }
        continue;
      }
      const anchors = sourceAnchors(window.row, sources);
      if (anchors.length !== 1) {
        const name = anchors.length ? 'ambiguous_word_anchor' : 'missing_word_anchor';
        reason(name); pointReason(window.index, name); continue;
      }
      const anchor = anchors[0];
      // Positive word anchors are a hard ceiling. Point anchors can only gain
      // an endpoint from a fully isolated, varying voiced signal island.
      const repairedEnd = anchor.positive ? Math.min(anchor.end, detection.end) : detection.end;
      if (repairedEnd <= window.row.end + EPSILON || !exclusivelyOwned(window.row, window.index, repairedEnd, rows, sources, anchor)) {
        reason('overlap_or_no_extension');
        if (pointReviews.has(window.index)) pointReason(window.index, 'source_or_row_conflict', {
          context: { ...pointReviews.get(window.index).context,
            ...pointSourceConflicts(window.row, repairedEnd, sources, anchor) },
        });
        continue;
      }
      if (topologyBlocked(window.index)) { reason('point_ownership_unresolved'); continue; }
      const candidate = { index: window.index, start: window.row.start, end: repairedEnd,
        kind: anchor.positive ? 'word_anchor_end' : 'isolated_point_voice', evidence: detection.evidence };
      if (!detection.highConfidence || (!anchor.positive && window.row.end !== window.row.start)) {
        const entry = pointReviews.get(window.index);
        if (entry) pointReviews.set(window.index, { ...entry, reason: 'isolated_point_review',
          reasons: ['isolated_point_review', ...entry.reasons], candidateEnd: repairedEnd, evidence: detection.evidence });
        summary.candidates.push({ ...candidate, status: 'review' }); reason('review_required'); continue;
      }
      const row = rows[window.index];
      rows[window.index] = { ...row, end: repairedEnd,
        scribeRepair: { version: 1, kind: candidate.kind, originalStart: row.start, originalEnd: row.end,
          repairedStart: row.start, repairedEnd, ...detection.evidence } };
      delete rows[window.index].scribeTimingMissing;
      summary.repaired += 1;
      pointReviews.delete(window.index);
      if (row.end === row.start) summary.zeroRepaired += 1; else summary.shortRepaired += 1;
      summary.candidates.push({ ...candidate, status: 'applied' });
    }
    return result();
  } catch {
    reason(signal?.aborted ? 'aborted' : 'audio_analysis_unavailable');
    return result();
  } finally {
    if (temporary) await unlink(temporary).catch(() => {});
    release();
  }
}
