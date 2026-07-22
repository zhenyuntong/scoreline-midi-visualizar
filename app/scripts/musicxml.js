// MusicXML playback extraction. Engraving stays with OpenSheetMusicDisplay;
// this module turns notation semantics into the same timed-note shape as MIDI.

const DYNAMIC_LEVELS = {
  pppp: 22, ppp: 30, pp: 40, p: 52, mp: 66,
  mf: 80, f: 96, ff: 111, fff: 121, ffff: 126,
  sf: 108, sfz: 114, sffz: 120, fp: 88, rf: 104, rfz: 110,
};

const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const STEP_ORDER = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const encoder = new TextDecoder('utf-8');

// Quarter-note BPM regions used to validate imported tempo metadata. MusicXML
// exporters occasionally write a plausible Italian marking beside a broken
// <sound tempo> value. Italian character constrains inferred/sound-only data;
// an explicit written metronome equation remains authoritative after its beat
// unit and dots are converted to quarter-note BPM.
export const ITALIAN_TEMPO_REGIONS = Object.freeze([
  { name: 'Larghissimo', min: 20, max: 24 },
  { name: 'Lentissimo', min: 20, max: 40 },
  { name: 'Grave', min: 25, max: 44 },
  { name: 'Largo', min: 45, max: 50 },
  { name: 'Lento', min: 51, max: 54 },
  { name: 'Larghetto', min: 55, max: 69 },
  { name: 'Adagio', min: 55, max: 65 },
  { name: 'Adagietto', min: 66, max: 72 },
  { name: 'Sostenuto', min: 60, max: 88 },
  { name: 'Andante', min: 73, max: 86 },
  { name: 'Andante moderato', min: 80, max: 96 },
  { name: 'Andante con moto', min: 87, max: 108 },
  { name: 'Andantino', min: 87, max: 92 },
  { name: 'Comodo', min: 76, max: 100 },
  { name: 'Commodo', min: 76, max: 100 },
  { name: 'Marcia moderato', min: 83, max: 100 },
  { name: 'Tempo giusto', min: 80, max: 120 },
  { name: 'Moderato', min: 93, max: 108 },
  { name: 'Allegretto', min: 109, max: 119 },
  { name: 'Allegro moderato', min: 112, max: 132 },
  { name: 'Allegro ma non troppo', min: 116, max: 140 },
  { name: 'Allegro', min: 120, max: 156 },
  { name: 'Allegro con brio', min: 132, max: 168 },
  { name: 'Allegro con fuoco', min: 138, max: 176 },
  { name: 'Allegro assai', min: 144, max: 176 },
  { name: 'Molto allegro', min: 144, max: 176 },
  { name: 'Allegro vivace', min: 144, max: 176 },
  { name: 'Vivace', min: 157, max: 176 },
  { name: 'Molto vivace', min: 168, max: 184 },
  { name: 'Vivacissimo', min: 172, max: 188 },
  { name: 'Allegrissimo', min: 172, max: 190 },
  { name: 'Presto', min: 177, max: 200 },
  { name: 'Prestissimo', min: 201, max: 240 },
]);

const TEMPO_TERMS = [
  { pattern: /\bnon\s+allegro\b/i, region: { name: 'Non allegro', min: 93, max: 119 } },
  ...[...ITALIAN_TEMPO_REGIONS].sort((a, b) => b.name.length - a.name.length).map((region) => ({
    pattern: new RegExp(`\\b${region.name.toLocaleLowerCase().replace(/\s+/g, '\\s+')}\\b`, 'i'),
    region,
  })),
];
const RELATIVE_TEMPO_TERMS = [
  { pattern: /\b(?:tempo\s+(?:primo|i)|a\s+tempo)\b/i, name: 'A tempo', restoreTempo: true },
];
const BEAT_UNIT_QUARTERS = {
  maxima: 32, long: 16, breve: 8, whole: 4, half: 2, quarter: 1,
  eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625,
};

const children = (element, name) => Array.from(element?.children || []).filter((item) => item.localName === name);
const child = (element, name) => children(element, name)[0] || null;
const descendants = (element, name) => Array.from(element?.getElementsByTagNameNS?.('*', name) || element?.getElementsByTagName?.(name) || []);
const hasDescendant = (element, name) => Boolean(element?.getElementsByTagNameNS?.('*', name)?.length || element?.getElementsByTagName?.(name)?.length);
const text = (element, name) => child(element, name)?.textContent?.trim() || '';
const number = (element, name, fallback = 0) => {
  const raw = text(element, name);
  if (raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const normalizeMusicXMLVoice = (value) => {
  const source = String(value || '').trim();
  if (!source) return '1';
  const numeric = source.match(/^(?:voice\s*)?0*(\d+)$/i);
  if (numeric) return String(Math.max(1, Number.parseInt(numeric[1], 10) || 1));
  return source.toLocaleLowerCase().replace(/\s+/g, ' ');
};

function decodeArchive(buffer) {
  if (!globalThis.fflate?.unzipSync) throw new Error('Compressed MusicXML support is unavailable');
  const unpacked = globalThis.fflate.unzipSync(new Uint8Array(buffer));
  // Some Windows ZIP tools write backslashes into archive entry names and
  // container.xml root paths. MXL paths are portable paths, so normalize both
  // sides before resolving the score document.
  const archive = Object.fromEntries(Object.entries(unpacked).map(([name, bytes]) => [name.replace(/\\/g, '/'), bytes]));
  const containerBytes = archive['META-INF/container.xml'];
  let root = '';
  if (containerBytes) {
    const container = new DOMParser().parseFromString(encoder.decode(containerBytes), 'application/xml');
    root = (descendants(container, 'rootfile')[0]?.getAttribute('full-path') || '').replace(/\\/g, '/');
  }
  const scoreName = root && archive[root]
    ? root
    : Object.keys(archive).find((name) => /(^|\/)[^/]+\.(musicxml|xml)$/i.test(name) && !/container\.xml$/i.test(name));
  if (!scoreName) throw new Error('The MXL archive does not contain a MusicXML score');
  return encoder.decode(archive[scoreName]);
}

export function readMusicXML(buffer, name = 'score.musicxml') {
  const bytes = new Uint8Array(buffer);
  const zipped = /\.mxl$/i.test(name) || bytes[0] === 0x50 && bytes[1] === 0x4b;
  let xml = zipped ? decodeArchive(buffer) : encoder.decode(bytes);
  if (!/<score-(partwise|timewise)[\s>]/.test(xml)) throw new Error('This file is not a MusicXML score');
  if (/<score-timewise[\s>]/.test(xml)) xml = timewiseToPartwise(xml);
  return xml;
}

function timewiseToPartwise(xml) {
  const documentNode = new DOMParser().parseFromString(xml, 'application/xml');
  if (documentNode.querySelector('parsererror')) throw new Error('The MusicXML document is malformed');
  const source = documentNode.documentElement;
  const target = documentNode.createElement('score-partwise');
  for (const attribute of source.attributes) target.setAttribute(attribute.name, attribute.value);

  const parts = new Map();
  for (const item of Array.from(source.children)) {
    if (item.localName === 'measure') continue;
    target.append(item.cloneNode(true));
  }
  for (const definition of descendants(child(source, 'part-list'), 'score-part')) {
    const id = definition.getAttribute('id');
    if (!id || parts.has(id)) continue;
    const part = documentNode.createElement('part');
    part.setAttribute('id', id);
    parts.set(id, part);
  }
  for (const sourceMeasure of children(source, 'measure')) {
    for (const sourcePart of children(sourceMeasure, 'part')) {
      const id = sourcePart.getAttribute('id') || `P${parts.size + 1}`;
      if (!parts.has(id)) {
        const part = documentNode.createElement('part');
        part.setAttribute('id', id);
        parts.set(id, part);
      }
      const measure = documentNode.createElement('measure');
      for (const attribute of sourceMeasure.attributes) measure.setAttribute(attribute.name, attribute.value);
      for (const item of Array.from(sourcePart.childNodes)) measure.append(item.cloneNode(true));
      parts.get(id).append(measure);
    }
  }
  for (const part of parts.values()) target.append(part);
  documentNode.replaceChild(target, source);
  return new XMLSerializer().serializeToString(documentNode);
}

function dynamicName(direction) {
  const dynamics = children(direction, 'direction-type').flatMap((item) => children(item, 'dynamics'))[0];
  return dynamics?.firstElementChild?.localName || '';
}

function writtenTempo(direction) {
  const words = children(direction, 'direction-type')
    .flatMap((item) => children(item, 'words'))
    .map((item) => item.textContent?.trim())
    .filter(Boolean)
    .join(' ');
  const matched = TEMPO_TERMS.find(({ pattern }) => pattern.test(words));
  const relative = RELATIVE_TEMPO_TERMS.find(({ pattern }) => pattern.test(words));
  return matched ? { words, region: matched.region, relative: null } : { words, region: null, relative: relative || null };
}

function metronomeTempo(direction) {
  const metronome = children(direction, 'direction-type')
    .flatMap((item) => children(item, 'metronome'))[0];
  if (!metronome) return null;
  const perMinute = number(metronome, 'per-minute', NaN);
  const unit = text(metronome, 'beat-unit').toLocaleLowerCase();
  const quarters = BEAT_UNIT_QUARTERS[unit];
  const dots = children(metronome, 'beat-unit-dot').length;
  const dotFactor = dots ? 2 - 1 / (2 ** dots) : 1;
  if (Number.isFinite(perMinute) && perMinute > 0 && quarters) {
    return {
      quarterBpm: perMinute * quarters * dotFactor,
      perMinute,
      unit,
      dots,
      text: `${unit}${dots ? ` + ${dots} dot${dots > 1 ? 's' : ''}` : ''} = ${perMinute}`,
    };
  }

  // MusicXML can encode metric modulation as note = note, without a numeric
  // per-minute value. Convert that relationship into a quarter-note ratio.
  const metronomeNotes = children(metronome, 'metronome-note');
  if (metronomeNotes.length >= 2) {
    const noteQuarters = (note) => {
      const type = text(note, 'metronome-type').toLocaleLowerCase();
      const base = BEAT_UNIT_QUARTERS[type];
      const noteDots = children(note, 'metronome-dot').length;
      return base ? base * (noteDots ? 2 - 1 / (2 ** noteDots) : 1) : NaN;
    };
    const left = noteQuarters(metronomeNotes[0]);
    const right = noteQuarters(metronomeNotes[1]);
    if (Number.isFinite(left) && Number.isFinite(right) && left > 0 && right > 0) {
      return { relativeFactor: right / left, text: `${text(metronomeNotes[0], 'metronome-type')} = ${text(metronomeNotes[1], 'metronome-type')}` };
    }
  }
  return null;
}

function resolvedTempoEvent(direction, beat) {
  const sound = child(direction, 'sound');
  const soundTempo = Number(sound?.getAttribute('tempo'));
  const metronome = metronomeTempo(direction);
  const explicitMetronome = Number.isFinite(metronome?.quarterBpm) && metronome.quarterBpm > 0;
  const numeric = explicitMetronome
    ? metronome.quarterBpm
    : (Number.isFinite(soundTempo) && soundTempo > 0 ? soundTempo : null);
  const marking = writtenTempo(direction);
  if (!marking.region && !marking.relative && numeric === null && !metronome?.relativeFactor) return null;
  const notationMetadata = {
    marking: marking.words || '',
    metronomeText: metronome?.text || '',
    metronomeUnit: metronome?.unit || '',
    metronomePerMinute: metronome?.perMinute,
    explicitMetronome,
    notationDriven: Boolean(marking.region || marking.relative || metronome),
  };
  if (!marking.region) {
    if (numeric !== null) return { beat, bpm: numeric, sourceBpm: numeric, priority: metronome ? 4 : 1, tempoName: metronome ? 'Metronome' : '', ...notationMetadata };
    const relative = marking.relative;
    return {
      beat,
      relativeFactor: metronome?.relativeFactor || relative?.factor,
      restoreTempo: Boolean(relative?.restoreTempo),
      tempoName: relative?.name || 'Metric modulation',
      priority: 3,
      ...notationMetadata,
    };
  }

  const { min, max } = marking.region;
  const fallback = Math.round((min + max) * 0.5);
  // An explicit metronome equation is the most precise written instruction.
  // Convert its beat unit to quarter-note BPM and preserve it exactly; Italian
  // character constrains only inferred or <sound>-only numeric metadata.
  const bpm = numeric === null ? fallback : (explicitMetronome ? numeric : clamp(numeric, min, max));
  return {
    beat,
    bpm,
    sourceBpm: numeric,
    ...notationMetadata,
    tempoName: marking.region.name,
    min,
    max,
    adjusted: !explicitMetronome && numeric !== null && Math.abs(bpm - numeric) > 0.01,
    priority: explicitMetronome ? 4 : 3,
  };
}

function parseDirection(direction, beat, divisions, partIndex, staff, tempoEvents, tempoChecks, dynamicEvents, pedalEvents, wedgeEvents) {
  const offset = number(direction, 'offset', 0) / divisions;
  const at = Math.max(0, beat + offset);
  const sound = child(direction, 'sound');
  const tempoEvent = resolvedTempoEvent(direction, at);
  if (tempoEvent) {
    tempoEvents.push(tempoEvent);
    if (tempoEvent.tempoName) tempoChecks.push({ ...tempoEvent });
  }

  const soundDynamicAttribute = sound?.getAttribute('dynamics');
  const soundDynamic = soundDynamicAttribute === null || soundDynamicAttribute === undefined || soundDynamicAttribute === ''
    ? NaN
    : Number(soundDynamicAttribute);
  const namedDynamic = dynamicName(direction);
  if (Number.isFinite(soundDynamic)) {
    // MusicXML expresses sound dynamics as a percentage of MIDI forte (90),
    // rather than directly as a 0–127 velocity.
    dynamicEvents.push({ beat: at, partIndex, staff, value: clamp(Math.round(soundDynamic * 0.9), 8, 127) });
  } else if (DYNAMIC_LEVELS[namedDynamic]) {
    dynamicEvents.push({ beat: at, partIndex, staff, value: DYNAMIC_LEVELS[namedDynamic] });
  }

  for (const pedal of children(direction, 'direction-type').flatMap((item) => children(item, 'pedal'))) {
    pedalEvents.push({ beat: at, partIndex, staff, type: pedal.getAttribute('type') || 'start' });
  }
  for (const wedge of children(direction, 'direction-type').flatMap((item) => children(item, 'wedge'))) {
    wedgeEvents.push({
      beat: at,
      partIndex,
      staff,
      type: wedge.getAttribute('type') || 'stop',
      number: wedge.getAttribute('number') || '1',
    });
  }
}

function articulation(note) {
  const result = { duration: 1, velocity: 0, arpeggiate: false, trill: false, legato: false, names: [] };
  const notations = child(note, 'notations');
  if (!notations) return result;
  if (hasDescendant(notations, 'staccatissimo')) { result.duration = 0.3; result.names.push('staccatissimo'); }
  else if (hasDescendant(notations, 'spiccato')) { result.duration = 0.36; result.names.push('spiccato'); }
  else if (hasDescendant(notations, 'staccato')) { result.duration = 0.5; result.names.push('staccato'); }
  else if (hasDescendant(notations, 'detached-legato')) { result.duration = 0.76; result.names.push('detached-legato'); }
  else if (hasDescendant(notations, 'tenuto')) { result.duration = 1.08; result.names.push('tenuto'); }
  if (hasDescendant(notations, 'strong-accent')) { result.velocity += 22; result.names.push('strong-accent'); }
  else if (hasDescendant(notations, 'accent')) { result.velocity += 14; result.names.push('accent'); }
  else if (hasDescendant(notations, 'soft-accent')) { result.velocity += 7; result.names.push('soft-accent'); }
  if (hasDescendant(notations, 'breath-mark')) { result.duration *= 0.78; result.names.push('breath-mark'); }
  if (hasDescendant(notations, 'fermata')) { result.duration *= 1.45; result.names.push('fermata'); }
  result.arpeggiate = hasDescendant(notations, 'arpeggiate');
  if (result.arpeggiate) result.names.push('arpeggiate');
  result.trill = hasDescendant(notations, 'trill-mark');
  if (result.trill) result.names.push('trill-mark');
  return result;
}

function clefRole(sign) {
  return String(sign || '').toLocaleUpperCase() === 'F' ? 'bass' : 'treble';
}

function pitchOf(note) {
  const pitch = child(note, 'pitch');
  if (!pitch) return null;
  const step = text(pitch, 'step');
  const octave = number(pitch, 'octave', 4);
  const alter = number(pitch, 'alter', 0);
  if (!(step in STEP_SEMITONES)) return null;
  return { step, octave, alter };
}

function midiOf(note) {
  const pitch = pitchOf(note);
  if (!pitch) return null;
  return clamp(Math.round((pitch.octave + 1) * 12 + STEP_SEMITONES[pitch.step] + pitch.alter), 0, 127);
}

function keyAlterFor(step, fifths) {
  if (fifths > 0 && SHARP_ORDER.slice(0, Math.min(7, fifths)).includes(step)) return 1;
  if (fifths < 0 && FLAT_ORDER.slice(0, Math.min(7, -fifths)).includes(step)) return -1;
  return 0;
}

function accidentalAlter(value, fallback) {
  const name = String(value || '').trim().toLocaleLowerCase();
  if (['sharp', 'quarter-sharp'].includes(name)) return 1;
  if (['flat', 'quarter-flat'].includes(name)) return -1;
  if (['double-sharp', 'sharp-sharp'].includes(name)) return 2;
  if (['flat-flat', 'double-flat'].includes(name)) return -2;
  if (name === 'natural') return 0;
  return fallback;
}

function upperTrillMidi(note, fifths = 0) {
  const pitch = pitchOf(note);
  if (!pitch) return null;
  const index = STEP_ORDER.indexOf(pitch.step);
  const upperStep = STEP_ORDER[(index + 1) % STEP_ORDER.length];
  const upperOctave = pitch.octave + (pitch.step === 'B' ? 1 : 0);
  const mark = descendants(child(note, 'notations'), 'accidental-mark')[0]?.textContent;
  const alter = accidentalAlter(mark, keyAlterFor(upperStep, fifths));
  return clamp(Math.round((upperOctave + 1) * 12 + STEP_SEMITONES[upperStep] + alter), 0, 127);
}

const scopeKey = (partIndex, staff) => `${partIndex}:${staff || 0}`;

function indexByScope(events) {
  const index = new Map();
  for (const event of events) {
    const key = scopeKey(event.partIndex, event.staff);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(event);
  }
  for (const list of index.values()) list.sort((a, b) => a.beat - b.beat);
  return index;
}

function eventBefore(list, beat) {
  if (!list?.length) return null;
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (list[middle].beat <= beat + 1e-8) low = middle + 1;
    else high = middle;
  }
  return low ? list[low - 1] : null;
}

function eventAfter(list, beat) {
  if (!list?.length) return null;
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (list[middle].beat < beat - 1e-8) low = middle + 1;
    else high = middle;
  }
  return list[low] || null;
}

function scopedEvent(index, beat, partIndex, staff, direction = 'before') {
  const find = direction === 'after' ? eventAfter : eventBefore;
  const local = find(index.get(scopeKey(partIndex, staff)), beat);
  const shared = find(index.get(scopeKey(partIndex, 0)), beat);
  if (!local) return shared;
  if (!shared) return local;
  return direction === 'after'
    ? (local.beat <= shared.beat ? local : shared)
    : (local.beat >= shared.beat ? local : shared);
}

function valueAt(index, beat, partIndex, staff, fallback = 80) {
  return scopedEvent(index, beat, partIndex, staff)?.value ?? fallback;
}

function wedgeSpans(events, dynamicIndex) {
  const open = new Map();
  const spans = [];
  for (const event of events.sort((a, b) => a.beat - b.beat)) {
    const key = `${event.partIndex}:${event.staff}:${event.number}`;
    if (event.type === 'crescendo' || event.type === 'diminuendo') {
      open.set(key, event);
    } else if (event.type === 'stop' && open.has(key)) {
      const start = open.get(key);
      const from = valueAt(dynamicIndex, start.beat, start.partIndex, start.staff);
      const following = scopedEvent(dynamicIndex, event.beat, start.partIndex, start.staff, 'after');
      const fallback = from + (start.type === 'crescendo' ? 18 : -18);
      spans.push({ beat: start.beat, start: start.beat, end: event.beat, partIndex: start.partIndex, staff: start.staff, from, to: following?.value ?? clamp(fallback, 8, 127) });
      open.delete(key);
    }
  }
  return indexByScope(spans);
}

function expressiveDynamic(dynamicIndex, spanIndex, beat, partIndex, staff) {
  const base = valueAt(dynamicIndex, beat, partIndex, staff);
  const span = scopedEvent(spanIndex, beat, partIndex, staff);
  if (!span || span.end <= span.start) return base;
  if (beat < span.start || beat > span.end) return base;
  const progress = (beat - span.start) / (span.end - span.start);
  return span.from + (span.to - span.from) * progress;
}

function pedalIntervals(events, durationBeat) {
  const open = new Map();
  const result = new Map();
  for (const event of events.sort((a, b) => a.beat - b.beat)) {
    const key = scopeKey(event.partIndex, event.staff);
    if (event.type === 'start' || event.type === 'resume') {
      if (!open.has(key)) open.set(key, event.beat);
    } else if (event.type === 'change') {
      if (open.has(key)) (result.get(key) || result.set(key, []).get(key)).push([open.get(key), event.beat]);
      open.set(key, event.beat);
    } else if (event.type === 'stop' || event.type === 'discontinue') {
      if (open.has(key)) (result.get(key) || result.set(key, []).get(key)).push([open.get(key), event.beat]);
      open.delete(key);
    }
  }
  for (const [key, start] of open) (result.get(key) || result.set(key, []).get(key)).push([start, durationBeat]);
  return result;
}

function sustainingInterval(intervals, beat) {
  if (!intervals?.length) return null;
  let low = 0;
  let high = intervals.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (intervals[middle][0] <= beat + 1e-8) low = middle + 1;
    else high = middle;
  }
  const interval = low ? intervals[low - 1] : null;
  return interval && beat < interval[1] ? interval : null;
}

function tempoMapOf(events) {
  const sorted = [{ beat: 0, bpm: 120 }, ...events]
    .filter((event) => Number.isFinite(event.beat) && (Number.isFinite(event.bpm) && event.bpm > 0 || Number.isFinite(event.relativeFactor) && event.relativeFactor > 0 || event.restoreTempo))
    .sort((a, b) => a.beat - b.beat);
  const unique = [];
  for (const event of sorted) {
    if (unique.length && Math.abs(unique.at(-1).beat - event.beat) < 1e-8) {
      const previous = unique.at(-1);
      const eventWins = (event.priority || 0) >= (previous.priority || 0);
      const winner = eventWins ? event : previous;
      const other = eventWins ? previous : event;
      const combined = {
        ...other,
        ...winner,
        marking: winner.marking || other.marking || '',
        metronomeText: winner.metronomeText || other.metronomeText || '',
        metronomeUnit: winner.metronomeUnit || other.metronomeUnit || '',
        metronomePerMinute: winner.metronomePerMinute ?? other.metronomePerMinute,
        tempoName: winner.tempoName === 'Metronome' && other.tempoName ? other.tempoName : (winner.tempoName || other.tempoName || ''),
        adjusted: winner.explicitMetronome ? false : Boolean(winner.adjusted ?? other.adjusted),
        notationDriven: Boolean(winner.notationDriven || other.notationDriven),
      };
      if (!Number.isFinite(winner.bpm) && (Number.isFinite(winner.relativeFactor) || winner.restoreTempo)) delete combined.bpm;
      unique[unique.length - 1] = combined;
    }
    else unique.push(event);
  }
  let seconds = 0;
  let lastAbsoluteBpm = 120;
  for (let index = 0; index < unique.length; index++) {
    const event = unique[index];
    if (!Number.isFinite(event.bpm)) {
      const previousBpm = unique[index - 1]?.bpm || lastAbsoluteBpm;
      event.bpm = event.restoreTempo ? lastAbsoluteBpm : previousBpm * event.relativeFactor;
    } else if (!event.relativeFactor && !event.restoreTempo) {
      lastAbsoluteBpm = event.bpm;
    }
    if (index) seconds += (unique[index].beat - unique[index - 1].beat) * 60 / unique[index - 1].bpm;
    unique[index].seconds = seconds;
  }
  return unique;
}

export function significantTempoMap(tempoMap) {
  if (!tempoMap?.length) return [{ beat: 0, bpm: 120 }];
  const result = [{ ...tempoMap[0] }];
  for (let index = 1; index < tempoMap.length; index++) {
    const event = tempoMap[index];
    const displayedPrevious = result.at(-1);
    // Sheet music is intentionally strict: playback can honor sound-tempo
    // metadata, but the displayed BPM changes only for visible score evidence
    // (tempo words, a metronome beat unit, or metric modulation).
    if (!event.notationDriven && !event.tempoName && !event.marking && !event.metronomeText) continue;
    if (Math.abs(event.beat - displayedPrevious.beat) < 1e-8) result[result.length - 1] = { ...event };
    else result.push({ ...event });
  }
  return result;
}

export function beatToSeconds(beat, tempoMap) {
  let low = 0;
  let high = tempoMap.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (tempoMap[middle].beat <= beat) low = middle;
    else high = middle;
  }
  const event = tempoMap[low];
  return event.seconds + (beat - event.beat) * 60 / event.bpm;
}

export function secondsToBeat(seconds, tempoMap) {
  let low = 0;
  let high = tempoMap.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (tempoMap[middle].seconds <= seconds) low = middle;
    else high = middle;
  }
  const event = tempoMap[low];
  return event.beat + (seconds - event.seconds) * event.bpm / 60;
}

function endingNumbers(value) {
  const result = new Set();
  for (const token of String(value || '').split(/\s*,\s*/)) {
    const range = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const first = Number(range[1]);
      const last = Number(range[2]);
      for (let number = first; number <= last; number++) result.add(number);
      continue;
    }
    const parsed = Number.parseInt(token, 10);
    if (Number.isFinite(parsed)) result.add(parsed);
  }
  return result;
}

function playbackOrderOf(measures) {
  if (!measures.some((measure) => measure.forwardRepeat || measure.backwardRepeat)) return null;
  const order = [];
  let index = 0;
  let repeatStart = null;
  let pass = 1;
  let guard = 0;
  const guardLimit = Math.max(2000, measures.length * 16);

  while (index < measures.length && guard++ < guardLimit) {
    const measure = measures[index];
    if (measure.forwardRepeat && repeatStart === null) {
      repeatStart = index;
      pass = 1;
    }

    const belongsToPass = !measure.endings.size || measure.endings.has(pass);
    if (belongsToPass) order.push(index);

    if (measure.backwardRepeat) {
      const totalPasses = Math.max(2, measure.repeatTimes || 2);
      if (pass < totalPasses) {
        pass++;
        index = repeatStart ?? 0;
        continue;
      }
      repeatStart = null;
    }
    index++;
  }

  // Malformed navigation should never hang or erase the score. Falling back to
  // written order is safer than returning a partial performance.
  if (guard >= guardLimit || !order.length) return null;
  return order;
}

function playbackSegmentsOf(measures, order, tempoMap) {
  if (!order) return null;
  let playbackSeconds = 0;
  return order.map((measureIndex) => {
    const measure = measures[measureIndex];
    const writtenStartSeconds = beatToSeconds(measure.startBeat, tempoMap);
    const writtenEndSeconds = beatToSeconds(measure.endBeat, tempoMap);
    const duration = Math.max(0, writtenEndSeconds - writtenStartSeconds);
    const segment = {
      measureIndex,
      writtenStartBeat: measure.startBeat,
      writtenEndBeat: measure.endBeat,
      writtenStartSeconds,
      playbackStart: playbackSeconds,
      playbackEnd: playbackSeconds + duration,
    };
    playbackSeconds += duration;
    return segment;
  });
}

function mapBeatFromOccurrence(targetBeat, occurrenceIndex, playbackMap, tempoMap) {
  let segment = playbackMap[occurrenceIndex];
  if (!segment) return beatToSeconds(targetBeat, tempoMap);
  if (targetBeat <= segment.writtenEndBeat + 1e-8) {
    return segment.playbackStart + beatToSeconds(targetBeat, tempoMap) - segment.writtenStartSeconds;
  }

  // Follow ties and pedal spans through adjacent written measures, but stop at
  // a repeat jump. This prevents a held note from leaking across the return bar.
  for (let index = occurrenceIndex + 1; index < playbackMap.length; index++) {
    const next = playbackMap[index];
    if (Math.abs(next.writtenStartBeat - segment.writtenEndBeat) > 1e-7) return segment.playbackEnd;
    segment = next;
    if (targetBeat <= segment.writtenEndBeat + 1e-8) {
      return segment.playbackStart + beatToSeconds(targetBeat, tempoMap) - segment.writtenStartSeconds;
    }
  }
  return segment.playbackEnd;
}

export function playbackSecondsToBeat(seconds, playbackMap, tempoMap) {
  if (!playbackMap?.length) return secondsToBeat(seconds, tempoMap);
  let low = 0;
  let high = playbackMap.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (playbackMap[middle].playbackStart <= seconds + 1e-8) low = middle + 1;
    else high = middle;
  }
  const segment = playbackMap[Math.max(0, low - 1)];
  const localSeconds = Math.max(0, Math.min(segment.playbackEnd - segment.playbackStart, seconds - segment.playbackStart));
  return Math.max(segment.writtenStartBeat, Math.min(
    segment.writtenEndBeat,
    secondsToBeat(segment.writtenStartSeconds + localSeconds, tempoMap),
  ));
}

export function parseMusicXML(xml) {
  const documentNode = new DOMParser().parseFromString(xml, 'application/xml');
  const parseError = documentNode.querySelector('parsererror');
  if (parseError) throw new Error('The MusicXML document is malformed');
  const root = documentNode.documentElement;
  if (root.localName === 'score-timewise') return parseMusicXML(timewiseToPartwise(xml));
  if (root.localName !== 'score-partwise') throw new Error('This XML file does not contain a MusicXML score');

  const title = root.querySelector('work > work-title')?.textContent?.trim()
    || root.querySelector('movement-title')?.textContent?.trim()
    || 'Untitled score';
  const composer = Array.from(root.querySelectorAll('identification > creator'))
    .find((item) => item.getAttribute('type') === 'composer')?.textContent?.trim() || 'MusicXML score';

  const rawNotes = [];
  const tempoEvents = [];
  const tempoChecks = [];
  const dynamicEvents = [];
  const pedalEvents = [];
  const wedgeEvents = [];
  const articulationCounts = {};
  const measureSpans = [];
  const activeEndings = new Set();
  let durationBeat = 0;

  for (const [partIndex, part] of children(root, 'part').entries()) {
    let partBeat = 0;
    let divisions = 1;
    let measureLength = 4;
    let unmetered = false;
    const activeClefs = new Map([[1, 'treble'], [2, 'bass']]);
    const activeKeys = new Map([[0, 0]]);
    const openTies = new Map();
    const activeSlurs = new Set();
    const partMeasures = children(part, 'measure');
    for (const [measureIndex, measure] of partMeasures.entries()) {
      const measureStartBeat = partBeat;
      let position = 0;
      let extent = 0;
      const lastStarts = new Map();
      const lastVoiceByStaff = new Map();
      const graceSteps = new Map();
      for (const item of Array.from(measure.children)) {
        if (item.localName === 'attributes') {
          divisions = Math.max(1, number(item, 'divisions', divisions));
          const time = child(item, 'time');
          const beats = number(time, 'beats', 0);
          const beatType = number(time, 'beat-type', 0);
          if (time) {
            unmetered = Boolean(child(time, 'senza-misura'));
            if (beats > 0 && beatType > 0) {
              measureLength = beats * 4 / beatType;
              unmetered = false;
            }
          }
          for (const clef of children(item, 'clef')) {
            const staffNumber = Number.parseInt(clef.getAttribute('number') || '1', 10) || 1;
            activeClefs.set(staffNumber, clefRole(text(clef, 'sign')));
          }
          for (const key of children(item, 'key')) {
            const staffNumber = Number.parseInt(key.getAttribute('number') || '0', 10) || 0;
            activeKeys.set(staffNumber, number(key, 'fifths', 0));
          }
          continue;
        }
        if (item.localName === 'backup') {
          position = Math.max(0, position - number(item, 'duration', 0) / divisions);
          continue;
        }
        if (item.localName === 'forward') {
          position += number(item, 'duration', 0) / divisions;
          extent = Math.max(extent, position);
          continue;
        }
        if (item.localName === 'direction') {
          parseDirection(item, partBeat + position, divisions, partIndex, number(item, 'staff', 0), tempoEvents, tempoChecks, dynamicEvents, pedalEvents, wedgeEvents);
          continue;
        }
        if (item.localName === 'sound') {
          const bpm = Number(item.getAttribute('tempo'));
          if (Number.isFinite(bpm) && bpm > 0) tempoEvents.push({ beat: partBeat + position, bpm });
          continue;
        }
        if (item.localName !== 'note') continue;

        const duration = number(item, 'duration', 0) / divisions;
        const staff = number(item, 'staff', 1);
        const isChord = Boolean(child(item, 'chord'));
        const isGrace = Boolean(child(item, 'grace'));
        const voice = normalizeMusicXMLVoice(text(item, 'voice') || (isChord ? lastVoiceByStaff.get(staff) : '') || '1');
        if (!isChord) lastVoiceByStaff.set(staff, voice);
        const lane = `${voice}:${staff}`;
        const startBeat = isChord ? (lastStarts.get(lane) ?? position) : position;
        if (!isChord) lastStarts.set(lane, startBeat);
        if (isGrace && !isChord) graceSteps.set(lane, (graceSteps.get(lane) || 0) + 1);
        const graceStep = isGrace ? (graceSteps.get(lane) || 1) : 0;
        const notatedDuration = isGrace ? 0.125 : Math.max(duration, 1 / 64);
        const endBeat = startBeat + notatedDuration;
        const midi = midiOf(item);

        if (midi !== null && !child(item, 'rest')) {
          const ties = children(item, 'tie').map((tie) => tie.getAttribute('type'));
          const tieKey = `${partIndex}:${staff}:${voice}:${midi}`;
          const expression = articulation(item);
          const slurMarks = descendants(child(item, 'notations'), 'slur');
          const slurPrefix = `${staff}:${voice}:`;
          expression.legato = slurMarks.length > 0 || Array.from(activeSlurs).some((key) => key.startsWith(slurPrefix));
          if (expression.legato && expression.duration === 1) expression.duration = 1.04;
          for (const slur of slurMarks) {
            if (slur.getAttribute('type') === 'start') activeSlurs.add(`${slurPrefix}${slur.getAttribute('number') || '1'}`);
          }
          for (const name of expression.names) articulationCounts[name] = (articulationCounts[name] || 0) + 1;
          const tied = openTies.get(tieKey);
          if (ties.includes('stop') && tied) {
            tied.endBeat = partBeat + endBeat;
            if (!ties.includes('start')) openTies.delete(tieKey);
          } else {
            const fifths = activeKeys.get(staff) ?? activeKeys.get(0) ?? 0;
            const event = { midi, startBeat: partBeat + startBeat, scoreBeat: partBeat + startBeat, endBeat: partBeat + endBeat, staff, clefRole: activeClefs.get(staff) || (staff > 1 ? 'bass' : 'treble'), voice, partIndex, measureIndex, expression, trillUpperMidi: expression.trill ? upperTrillMidi(item, fifths) : null, grace: isGrace, graceStep };
            rawNotes.push(event);
            if (ties.includes('start')) openTies.set(tieKey, event);
          }
          for (const slur of slurMarks) {
            if (slur.getAttribute('type') === 'stop') activeSlurs.delete(`${slurPrefix}${slur.getAttribute('number') || '1'}`);
          }
        }

        if (!isChord && !isGrace) position += duration;
        if (!isChord && !isGrace) graceSteps.delete(lane);
        extent = Math.max(extent, position, endBeat);
      }
      const implicit = measure.getAttribute('implicit') === 'yes';
      const contentLength = Math.max(extent, 1 / 64);
      // A backup/forward sequence can make an individual voice appear to run
      // beyond the bar even though the engraved measure still has its declared
      // duration. Trust the time signature for normal measures; only pickups
      // and genuinely unmetered writing derive their length from content.
      const unmarkedPickup = (measureIndex === 0 || measureIndex === partMeasures.length - 1)
        && contentLength < measureLength - 1 / 64;
      const resolvedLength = implicit || unmarkedPickup
        ? Math.min(measureLength, contentLength)
        : (unmetered ? contentLength : measureLength);
      partBeat += resolvedLength;

      if (partIndex === 0) {
        const barlines = children(measure, 'barline');
        const endingMarkers = barlines.flatMap((barline) => children(barline, 'ending'));
        for (const marker of endingMarkers) {
          if (marker.getAttribute('type') !== 'start') continue;
          for (const value of endingNumbers(marker.getAttribute('number'))) activeEndings.add(value);
        }
        const backward = barlines.flatMap((barline) => children(barline, 'repeat'))
          .find((repeat) => repeat.getAttribute('direction') === 'backward');
        measureSpans.push({
          index: measureIndex,
          startBeat: measureStartBeat,
          endBeat: partBeat,
          endings: new Set(activeEndings),
          forwardRepeat: barlines.some((barline) => children(barline, 'repeat').some((repeat) => repeat.getAttribute('direction') === 'forward')),
          backwardRepeat: Boolean(backward),
          repeatTimes: Number.parseInt(backward?.getAttribute('times') || '', 10) || 2,
        });
        for (const marker of endingMarkers) {
          if (!['stop', 'discontinue'].includes(marker.getAttribute('type'))) continue;
          for (const value of endingNumbers(marker.getAttribute('number'))) activeEndings.delete(value);
        }
      }
    }
    durationBeat = Math.max(durationBeat, partBeat);
  }

  // Preserve conventional numeric voices exactly (1 → primary, 2 →
  // secondary, 3 → hidden accent). Non-numeric labels are assigned stable,
  // unused slots per part so malformed or unusual exports remain colored.
  const usedVoiceSlots = new Map();
  for (const note of rawNotes) {
    const numeric = /^\d+$/.test(note.voice) ? Math.max(0, Number.parseInt(note.voice, 10) - 1) : null;
    if (numeric === null) continue;
    note.voiceIndex = numeric;
    if (!usedVoiceSlots.has(note.partIndex)) usedVoiceSlots.set(note.partIndex, new Set());
    usedVoiceSlots.get(note.partIndex).add(numeric);
  }
  const namedVoiceSlots = new Map();
  for (const note of rawNotes) {
    if (Number.isFinite(note.voiceIndex)) continue;
    const key = `${note.partIndex}:${note.voice}`;
    if (!namedVoiceSlots.has(key)) {
      const used = usedVoiceSlots.get(note.partIndex) || new Set();
      let slot = 0;
      while (used.has(slot)) slot++;
      used.add(slot);
      usedVoiceSlots.set(note.partIndex, used);
      namedVoiceSlots.set(key, slot);
    }
    note.voiceIndex = namedVoiceSlots.get(key);
  }

  // Consecutive grace notes share a written anchor but must remain a sequence,
  // not a single accidental chord. Chord members retain the same grace step.
  const graceGroups = new Map();
  let openingGraceLead = 0;
  for (const note of rawNotes) {
    if (!note.grace) continue;
    const key = `${note.partIndex}:${note.staff}:${note.voice}:${note.startBeat}`;
    if (!graceGroups.has(key)) graceGroups.set(key, []);
    graceGroups.get(key).push(note);
  }
  for (const group of graceGroups.values()) {
    const steps = Math.max(...group.map((note) => note.graceStep));
    const slot = Math.min(0.14, 0.46 / Math.max(1, steps));
    const anchorBeat = group[0].startBeat;
    if (anchorBeat <= 1e-8) {
      openingGraceLead = Math.max(openingGraceLead, slot * steps);
      for (const note of group) {
        note.startBeat = slot * (note.graceStep - 1);
        note.endBeat = note.startBeat + slot * 0.78;
      }
    } else {
      for (const note of group) {
        note.startBeat = Math.max(0, anchorBeat - slot * (steps - note.graceStep + 1));
        note.endBeat = note.startBeat + slot * 0.78;
      }
    }
  }
  if (openingGraceLead) {
    for (const note of rawNotes) {
      if (!note.grace && note.startBeat <= 1e-8) {
        note.startBeat += openingGraceLead;
        note.endBeat += openingGraceLead;
      }
    }
  }

  dynamicEvents.sort((a, b) => a.beat - b.beat);
  const dynamicIndex = indexByScope(dynamicEvents);
  const wedges = wedgeSpans(wedgeEvents, dynamicIndex);
  const intervals = pedalIntervals(pedalEvents, durationBeat);
  for (const note of rawNotes) {
    const expressiveDuration = Math.max(1 / 64, (note.endBeat - note.startBeat) * note.expression.duration);
    note.visualEndBeat = note.startBeat + expressiveDuration;
    note.endBeat = note.visualEndBeat;
    const localPedal = sustainingInterval(intervals.get(scopeKey(note.partIndex, note.staff)), note.endBeat);
    const sharedPedal = sustainingInterval(intervals.get(scopeKey(note.partIndex, 0)), note.endBeat);
    if (localPedal && note.startBeat < localPedal[1]) note.endBeat = Math.max(note.endBeat, localPedal[1]);
    if (sharedPedal && note.startBeat < sharedPedal[1]) note.endBeat = Math.max(note.endBeat, sharedPedal[1]);
  }

  const tempoMap = tempoMapOf(tempoEvents);
  const playbackOrder = playbackOrderOf(measureSpans);
  const playbackMap = playbackSegmentsOf(measureSpans, playbackOrder, tempoMap);
  const occurrences = new Map();
  for (const [index, segment] of (playbackMap || []).entries()) {
    if (!occurrences.has(segment.measureIndex)) occurrences.set(segment.measureIndex, []);
    occurrences.get(segment.measureIndex).push(index);
  }

  const notatedNoteCount = rawNotes.reduce((count, note) => count + (playbackMap ? (occurrences.get(note.measureIndex) || []).length : 1), 0);
  const performedNotes = rawNotes.flatMap((note) => {
    const velocity = clamp(Math.round(expressiveDynamic(dynamicIndex, wedges, note.startBeat, note.partIndex, note.staff)) + note.expression.velocity, 8, 127);
    const noteOccurrences = playbackMap ? (occurrences.get(note.measureIndex) || []) : [null];
    return noteOccurrences.map((occurrenceIndex) => {
      const mapBeat = (beat) => occurrenceIndex === null
        ? beatToSeconds(beat, tempoMap)
        : mapBeatFromOccurrence(beat, occurrenceIndex, playbackMap, tempoMap);
      const start = mapBeat(note.startBeat);
      const keyDuration = Math.max(0.035, mapBeat(note.visualEndBeat) - start);
      const soundingDuration = Math.max(keyDuration, mapBeat(note.endBeat) - start);
      return {
        midi: note.midi,
        start,
        visualEnd: start + keyDuration,
        end: start + soundingDuration,
        velocity,
        staff: note.staff,
        staffRole: note.clefRole,
        clefRole: note.clefRole,
        voice: note.voice,
        voiceIndex: note.voiceIndex,
        partIndex: note.partIndex,
        beat: note.startBeat,
        scoreBeat: note.scoreBeat,
        arpeggiate: note.expression.arpeggiate,
        trill: note.expression.trill,
        trillUpperMidi: note.trillUpperMidi,
      };
    });
  }).sort((a, b) => a.start - b.start || a.midi - b.midi);

  for (let first = 0; first < performedNotes.length;) {
    let last = first + 1;
    while (last < performedNotes.length && Math.abs(performedNotes[last].start - performedNotes[first].start) < 0.0001) last++;
    const simultaneous = performedNotes.slice(first, last);
    const lanes = new Map();
    for (const note of simultaneous) {
      const key = `${note.partIndex}:${note.staff}:${note.voice}`;
      if (!lanes.has(key)) lanes.set(key, []);
      lanes.get(key).push(note);
    }
    for (const lane of lanes.values()) {
      if (!lane.some((note) => note.arpeggiate)) continue;
      lane.sort((a, b) => a.midi - b.midi).forEach((note, index) => {
        const delay = index * 0.022;
        note.start += delay;
        note.visualEnd += delay;
        note.end += delay;
      });
    }
    first = last;
  }
  const notes = performedNotes.flatMap((note) => {
    if (!note.trill || !Number.isFinite(note.trillUpperMidi) || note.trillUpperMidi === note.midi) return [note];
    const keyDuration = note.visualEnd - note.start;
    if (keyDuration < 0.11) return [note];
    let count = clamp(Math.round(keyDuration / 0.075), 3, 31);
    if (count % 2 === 0) count = Math.min(31, count + 1);
    const slot = keyDuration / count;
    return Array.from({ length: count }, (_, index) => ({
      ...note,
      midi: index % 2 ? note.trillUpperMidi : note.midi,
      displayMidi: note.midi,
      start: note.start + slot * index,
      visualEnd: note.start + slot * (index + 0.88),
      end: index === count - 1 ? Math.max(note.start + slot * (index + 0.88), note.end) : note.start + slot * (index + 0.88),
      velocity: index % 2 ? Math.max(8, note.velocity - 3) : note.velocity,
      arpeggiate: index === 0 && note.arpeggiate,
      ornament: 'trill',
    }));
  }).sort((a, b) => a.start - b.start || a.midi - b.midi);
  const writtenMeasureAt = (beat) => {
    let low = 0;
    let high = measureSpans.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (measureSpans[middle].startBeat <= beat + 1e-8) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, Math.min(measureSpans.length - 1, low - 1));
  };
  const pedals = [...intervals.entries()].flatMap(([scope, spans]) => spans.flatMap(([startBeat, endBeat]) => {
    const measureIndex = writtenMeasureAt(startBeat);
    const pedalOccurrences = playbackMap ? (occurrences.get(measureIndex) || []) : [null];
    return pedalOccurrences.map((occurrenceIndex) => ({
      partIndex: Number(scope.split(':')[0]),
      staff: Number(scope.split(':')[1]),
      startBeat,
      endBeat,
      start: occurrenceIndex === null ? beatToSeconds(startBeat, tempoMap) : mapBeatFromOccurrence(startBeat, occurrenceIndex, playbackMap, tempoMap),
      end: occurrenceIndex === null ? beatToSeconds(endBeat, tempoMap) : mapBeatFromOccurrence(endBeat, occurrenceIndex, playbackMap, tempoMap),
    }));
  }));
  const playbackDuration = playbackMap?.at(-1)?.playbackEnd ?? beatToSeconds(durationBeat, tempoMap);
  const duration = notes.reduce((maximum, note) => Math.max(maximum, note.end), playbackDuration);
  const resolvedTempoChecks = tempoMap.filter((event) => event.notationDriven);

  return {
    format: 'musicxml', title, composer, notes, pedals, duration,
    bpm: tempoMap[0]?.bpm || 120, tempoMap, displayTempoMap: significantTempoMap(tempoMap), durationBeat, playbackMap,
    repeatMeasures: playbackMap ? playbackMap.length - measureSpans.length : 0,
    tempoChecks: resolvedTempoChecks,
    tempoMarking: resolvedTempoChecks[0]?.marking || '',
    tempoName: resolvedTempoChecks[0]?.tempoName || '',
    articulationCounts,
    notatedNoteCount,
  };
}
