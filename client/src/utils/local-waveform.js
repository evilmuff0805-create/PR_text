// Display-only peak envelope. It never supplies or changes subtitle boundaries.
export function buildLocalWaveform(buffer, maxBins = 120_000) {
  if (!Number.isFinite(buffer?.duration) || buffer.duration <= 0 || buffer.duration > 3600
    || !Number.isSafeInteger(buffer.length) || buffer.length <= 0
    || !Number.isSafeInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1
    || buffer.numberOfChannels > 8 || buffer.length * buffer.numberOfChannels > 120_000_000) {
    throw new Error('이 파일은 파형 표시 한도를 넘었습니다. 원본 플레이어로 들으며 시간을 입력해 주세요.');
  }
  const bins = Math.min(buffer.length, Math.max(1, Math.floor(maxBins)));
  const peaks = new Float32Array(bins);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let bin = 0; bin < bins; bin++) {
      const from = Math.floor(bin * buffer.length / bins), to = Math.floor((bin + 1) * buffer.length / bins);
      for (let sample = from; sample < to; sample++) {
        const amplitude = Math.abs(samples[sample]);
        if (Number.isFinite(amplitude)) peaks[bin] = Math.max(peaks[bin], Math.min(1, amplitude));
      }
    }
  }
  return { duration: buffer.duration, peaks };
}

export function getLocalWaveformWindow(waveform, start, end, maxPoints = 240) {
  if (!waveform?.peaks?.length || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const first = Math.max(0, Math.floor(start / waveform.duration * waveform.peaks.length));
  const last = Math.min(waveform.peaks.length, Math.ceil(end / waveform.duration * waveform.peaks.length));
  const count = Math.min(Math.max(1, Math.floor(maxPoints)), last - first);
  return Array.from({ length: count }, (_, index) => {
    const from = first + Math.floor(index * (last - first) / count);
    const to = first + Math.floor((index + 1) * (last - first) / count);
    let peak = 0;
    for (let bin = from; bin < to; bin++) peak = Math.max(peak, waveform.peaks[bin]);
    return { time: (from + to) / 2 / waveform.peaks.length * waveform.duration, peak };
  });
}
