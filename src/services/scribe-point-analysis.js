// Bounded local waveform observations. These features cannot identify words or
// speakers; the caller must separately prove source ownership and turn order.
const EPS = 1e-9;
const round = value => +value.toFixed(6);
const variation = values => {
  const mean = values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length || 1)) / (mean || 1);
};
const range = (frames, key) => Math.max(...frames.map(frame => frame[key])) - Math.min(...frames.map(frame => frame[key]));
const voiced = frame => frame && frame.db > -48 && frame.periodicity >= .57
  && frame.entropy > .12 && frame.entropy < .94 && frame.bandRatio >= .10
  && frame.zcr >= .008 && frame.zcr <= .40;

export function scribePointWindowRange(row) {
  const characters = (String(row?.text ?? '').normalize('NFC').match(/[가-힣]/gu) ?? []).length;
  return { before: characters <= 1 ? .3 : characters === 2 ? .5 : 1,
    after: characters <= 1 ? .8 : characters === 2 ? 1.2 : 3, characters };
}

export function createScribePointInspector(pcm, rate, origin, row, metadata, voiceFeatures) {
  const cache = new Map();
  const width = Math.round(rate * .03);
  const frame = time => {
    const first = Math.round((time - origin) * rate);
    if (first < 0 || first + width > pcm.length) return null;
    if (cache.has(first)) return cache.get(first);
    const samples = pcm.subarray(first, first + width);
    let energy = 0;
    for (const value of samples) energy += value * value;
    const result = { time, db: 10 * Math.log10(energy / width + 1e-15), ...voiceFeatures(samples, rate) };
    cache.set(first, result);
    return result;
  };
  const evidence = () => ({ sampleRate: rate, channels: metadata.channels,
    selectedChannel: metadata.selectedChannel, windowStart: origin,
    windowEnd: round(origin + pcm.length / rate), frameSeconds: .03 });

  // A connection reuses existing positive bounds. It does not estimate a new
  // end for the point. Every intervening 30ms frame must contain signal, with
  // changing voiced features on both sides and no quiet bridge to fill.
  const connection = (start, end) => {
    if (!(end > start) || end - start > 1.2 + EPS) return null;
    const frames = [];
    for (let n = 0; n * .01 <= end - start + EPS; n += 1) {
      const value = frame(start + n * .01);
      if (!value || value.db <= -48) return null;
      frames.push(value);
    }
    const good = frames.filter(voiced);
    if (frames.length < 4 || good.length < Math.ceil(frames.length * .65)
      || !frames.slice(0, 3).some(voiced) || !frames.slice(-3).some(voiced)
      || range(frames, 'db') > 18 || range(frames, 'centroid') < 60
      || range(frames, 'entropy') < .06 || variation(good.map(value => value.pitch)) < .015) return null;
    // Consecutive nonvoiced frames may be consonants, but a long uncertain
    // interval cannot establish continuous ownership of a missing sentence.
    let unvoiced = 0;
    for (const value of frames) {
      unvoiced = voiced(value) ? 0 : unvoiced + 1;
      if (unvoiced > 4) return null;
    }
    return { method: 'adaptive_continuous_voice', frames: frames.length, voicedFrames: good.length,
      hopSeconds: .01, bridgeStart: round(start), bridgeEnd: round(end), ...evidence() };
  };

  // An endpoint is always a listening estimate. Find an observed decaying
  // voiced island followed by sustained lower energy; neither the window
  // boundary nor the next cue supplies an endpoint.
  const candidate = ceiling => {
    const plan = scribePointWindowRange(row);
    const limit = Math.min(row.start + plan.after, ceiling, origin + pcm.length / rate);
    const frames = [];
    for (let n = 0; row.start + n * .02 + .03 <= limit + EPS; n += 1) {
      const value = frame(row.start + n * .02);
      if (!value) break;
      frames.push(value);
    }
    if (frames.length < 8) return { reason: 'next_boundary_or_incomplete_window' };
    const before = [-.12, -.10, -.08, -.06].map(offset => frame(row.start + offset));
    if (before.some(value => !value)) return { reason: 'incomplete_preceding_context' };
    const onset = frames.slice(0, 5).filter(voiced);
    if (onset.length < 3 || !frames.slice(0, 3).some(voiced)) return { reason: 'no_unique_voiced_onset' };
    const peak = Math.max(...frames.slice(0, 7).map(value => value.db));
    if (peak - Math.max(...before.map(value => value.db)) < 12) return { reason: 'preceding_signal_not_separated' };
    for (let last = 3; last + 4 < frames.length; last += 1) {
      const speech = frames.slice(0, last + 1), good = speech.filter(voiced);
      const after = frames.slice(last + 1, last + 5);
      if (!voiced(frames[last]) || good.length < 4 || good.length < Math.ceil(speech.length * .65)
        || after.some(value => voiced(value) || value.db > peak - 10)
        || peak - frames[last].db < 3
        || variation(good.map(value => value.pitch)) < .015
        || variation(good.map(value => value.centroid)) < .04 || range(speech, 'entropy') < .06) continue;
      if (frames.slice(last + 5).some(value => voiced(value) && value.db > peak - 10)) {
        return { reason: 'renewed_or_multiple_voice_islands' };
      }
      const end = round(frames[last].time + .015);
      if (end <= row.start || end - row.start > 3 + EPS || end >= ceiling - EPS) continue;
      return { reason: 'point_waveform_review', end, evidence: { method: 'adaptive_point_voicing',
        automatic: false, ownership: 'unique_source_words', ...evidence(), hopSeconds: .02,
        hangulCharacters: plan.characters, voicedFrames: good.length, inspectedFrames: frames.length,
        endpoint: 'last_voiced_frame_centre', endpointOffsetSeconds: round(end - row.start),
        followingQuietFrames: after.length, onsetSeparationDb: +(peak - Math.max(...before.map(value => value.db))).toFixed(1),
        decayDb: +(peak - frames[last].db).toFixed(1) } };
    }
    return { reason: 'no_separated_voiced_endpoint' };
  };
  return { connection, candidate };
}
