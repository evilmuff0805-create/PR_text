export const MAX_PREMIERE_XML_BYTES = 16 * 1024 * 1024;

const MAX_ENTRIES = 20_000;
const INVALID_XML = '프리미어에서 내보낸 Final Cut Pro XML 파일을 선택해 주세요.';
const INVALID_TIMELINE = 'XML의 영상 클립 또는 전환 구간을 확인할 수 없습니다. 시퀀스 전체를 다시 내보내 주세요.';
const TOO_COMPLEX = 'XML에 편집점이나 영상 구간이 너무 많습니다.';

function children(node, tag) {
  return Array.from(node.children).filter(child => child.tagName === tag);
}

// A clip can contain another sequence, source file, filters and markers. Only
// direct children describe the item on the selected sequence's timeline.
function child(node, tag) {
  const items = children(node, tag);
  if (items.length > 1) throw new Error(INVALID_XML);
  return items[0];
}

function value(node, tag) {
  const field = child(node, tag);
  if (field?.children.length) throw new Error(INVALID_XML);
  return field?.textContent.trim();
}

function frame(node, tag) {
  const raw = value(node, tag);
  if (!/^(?:-1|\d{1,10})$/.test(raw)) throw new Error(INVALID_TIMELINE);
  return Number(raw);
}

function flag(node, tag, fallback) {
  const raw = value(node, tag)?.toUpperCase();
  if (raw === undefined) return fallback;
  if (raw !== 'TRUE' && raw !== 'FALSE') throw new Error(INVALID_XML);
  return raw === 'TRUE';
}

async function readSequence(file) {
  if (!Number.isSafeInteger(file?.size) || file.size <= 0) throw new Error(INVALID_XML);
  if (file.size > MAX_PREMIERE_XML_BYTES) throw new Error('XML 파일은 16MB까지 선택할 수 있습니다.');
  let xml;
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error(INVALID_XML);
  }
  // Premiere emits an empty <!DOCTYPE xmeml>. Reject external and internal
  // subsets, custom entities and stylesheet instructions before DOM parsing.
  if (/<!(?:DOCTYPE(?!\s+xmeml\s*>)|ENTITY)|<\?(?!xml\s)|\bxmlns\s*[:=]/i.test(xml)) {
    throw new Error(INVALID_XML);
  }
  // A small file consisting of millions of empty tags can still exhaust the DOM.
  let markup = 0;
  for (let i = xml.indexOf('<'); i !== -1; i = xml.indexOf('<', i + 1)) {
    if (++markup > 600_000) throw new Error(TOO_COMPLEX);
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.documentElement?.tagName !== 'xmeml' || doc.getElementsByTagName('parsererror').length) {
    throw new Error(INVALID_XML);
  }
  const sequences = Array.from(doc.getElementsByTagName('sequence')).filter(node => !node.closest('clipitem'));
  if (sequences.length !== 1) throw new Error('시퀀스 한 개만 선택해 XML로 내보내 주세요.');
  const [sequence] = sequences;
  if (sequence.parentElement !== doc.documentElement && sequence.parentElement?.tagName !== 'children') {
    throw new Error(INVALID_XML);
  }
  return sequence;
}

function isContinuous(left, right) {
  const fileId = child(left, 'file')?.getAttribute('id');
  if (!fileId || fileId !== child(right, 'file')?.getAttribute('id')) return false;
  const outTick = value(left, 'pproTicksOut');
  const inTick = value(right, 'pproTicksIn');
  // A speed change can alter the rounded in/out frames. Keep full tick precision.
  if (outTick !== undefined || inTick !== undefined) {
    return /^\d+$/.test(outTick) && outTick === inTick;
  }
  const outFrame = value(left, 'out');
  return /^\d+$/.test(outFrame) && outFrame === value(right, 'in');
}

function resolveTransition(items, index) {
  const { start, end, alignment } = items[index];
  const before = items[index - 1];
  const after = items[index + 1];
  if (alignment === 'center' && before?.end === -1 && after?.start === -1) {
    const center = (start + end) / 2;
    if (!Number.isInteger(center)) throw new Error(INVALID_TIMELINE);
    before.end = center;
    after.start = center;
  } else if (alignment === 'start-black' && after?.start === -1) {
    after.start = start;
  } else if (alignment === 'end-black' && before?.end === -1) {
    before.end = end;
  } else {
    throw new Error(INVALID_TIMELINE);
  }
}

function readTrack(track, number, durationFrames) {
  const items = Array.from(track.children)
    .filter(node => ['clipitem', 'generatoritem', 'transitionitem'].includes(node.tagName))
    .map(node => {
      if (!flag(node, 'enabled', true)) return null;
      const start = frame(node, 'start');
      const end = frame(node, 'end');
      const transition = node.tagName === 'transitionitem';
      return { node, start, end, transition, alignment: transition ? value(node, 'alignment') : null };
    });
  const transitions = [];
  items.forEach((item, index) => {
    if (!item?.transition) return;
    const { start, end } = item;
    const lastEnd = transitions.at(-1)?.[1] ?? 0;
    if (start < lastEnd || end <= start || end > durationFrames) throw new Error(INVALID_TIMELINE);
    resolveTransition(items, index);
    transitions.push([start, end]);
  });

  const clips = [];
  const cuts = [];
  let previous = null;
  let lastEnd = 0;
  for (const [index, item] of items.entries()) {
    if (!item || item.transition) {
      // Both ends of a short clip may depend on neighboring transitions.
      // Verify spans only after all -1 placeholders have been resolved.
      if (item && ((item.alignment !== 'start-black' && items[index - 1].start > item.start)
        || (item.alignment !== 'end-black' && items[index + 1].end < item.end))) {
        throw new Error(INVALID_TIMELINE);
      }
      // A disabled clip or a fade to/from black breaks visual adjacency.
      if (item?.alignment !== 'center') previous = null;
      continue;
    }
    const { start, end, node } = item;
    if (start < lastEnd || end <= start || end > durationFrames) throw new Error(INVALID_TIMELINE);
    if (previous && start === lastEnd && !isContinuous(previous, node)) {
      cuts.push(start);
      if (cuts.length > MAX_ENTRIES) throw new Error(TOO_COMPLEX);
    }
    clips.push([start, end]);
    previous = node;
    lastEnd = end;
  }
  return { number, cuts, clips, transitions };
}

function union(ranges) {
  const merged = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  if (merged.length > MAX_ENTRIES) throw new Error(TOO_COMPLEX);
  return merged;
}

function countUnprotectedCuts(cuts, protectedRanges) {
  let count = 0;
  let index = 0;
  for (const cut of cuts) {
    while (index < protectedRanges.length && protectedRanges[index][1] < cut) index++;
    if (index === protectedRanges.length || cut < protectedRanges[index][0]) count++;
  }
  return count;
}

export async function readPremiereXml(file) {
  const sequence = await readSequence(file);
  const rate = child(sequence, 'rate');
  if (!rate) throw new Error(INVALID_XML);
  const timebase = frame(rate, 'timebase');
  const ntsc = flag(rate, 'ntsc', false);
  if (![24, 25, 30, 48, 50, 60, 100, 120].includes(timebase) || (ntsc && timebase % 25 === 0)) {
    throw new Error('지원하지 않는 XML 프레임 속도입니다.');
  }
  const durationFrames = frame(sequence, 'duration');
  const fps = ntsc ? timebase * 1000 / 1001 : timebase;
  const duration = durationFrames / fps;
  if (duration <= 0 || duration > 86_400) throw new Error('시퀀스 길이는 0초보다 길고 24시간 이하여야 합니다.');

  const media = child(sequence, 'media');
  const video = media && child(media, 'video');
  const layers = video ? children(video, 'track') : [];
  if (layers.length > 128) throw new Error(TOO_COMPLEX);
  const tracks = [];
  let upperRanges = [];
  let recommendedTrack = null;
  let mostCuts = 0;
  for (let i = layers.length - 1; i >= 0; i--) {
    if (!flag(layers[i], 'enabled', true)) continue;
    const { number, cuts, clips, transitions } = readTrack(layers[i], i + 1, durationFrames);
    if (!clips.length) continue;
    const protectedRanges = union([...upperRanges, ...transitions]);
    const plan = { timebase, ntsc, durationFrames, cuts, protectedRanges };
    tracks.push({ number, clipCount: clips.length, plan });
    // Scan from the top so equal counts favor the higher visible layer.
    const availableCuts = countUnprotectedCuts(cuts, protectedRanges);
    if (availableCuts > mostCuts) {
      mostCuts = availableCuts;
      recommendedTrack = number;
    }
    upperRanges = union([...protectedRanges, ...clips]);
  }
  if (!tracks.length) throw new Error('XML에서 활성 영상 트랙을 찾지 못했습니다.');
  tracks.reverse();
  return { name: value(sequence, 'name') ?? '', fps, duration, tracks, recommendedTrack };
}
