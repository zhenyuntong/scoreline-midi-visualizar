// Minimal Standard MIDI File parser. Returns notes with absolute times in seconds.

function readVarLen(view, pos) {
  let value = 0, byte;
  do {
    if (pos.i >= view.byteLength) throw new Error('Unexpected end of MIDI data.');
    byte = view.getUint8(pos.i++);
    value = (value << 7) | (byte & 0x7f);
  } while (byte & 0x80);
  return value;
}

function parseTrack(view, start, length) {
  const pos = { i: start };
  const end = Math.min(start + length, view.byteLength);
  const events = [];
  let running = 0;

  while (pos.i < end) {
    const delta = readVarLen(view, pos);
    let status = view.getUint8(pos.i);

    if (status & 0x80) {
      pos.i++;
      running = status;
    } else {
      status = running;
    }

    const type = status & 0xf0;

    if (status === 0xff) {
      const meta = view.getUint8(pos.i++);
      const len = readVarLen(view, pos);
      if (meta === 0x51) {
        const us = (view.getUint8(pos.i) << 16) | (view.getUint8(pos.i + 1) << 8) | view.getUint8(pos.i + 2);
        events.push({ delta, kind: 'tempo', usPerBeat: us });
      } else if (meta === 0x03) {
        let name = '';
        for (let k = 0; k < len; k++) name += String.fromCharCode(view.getUint8(pos.i + k));
        events.push({ delta, kind: 'name', name });
      } else {
        events.push({ delta, kind: 'meta' });
      }
      pos.i += len;
    } else if (status === 0xf0 || status === 0xf7) {
      const len = readVarLen(view, pos);
      pos.i += len;
      events.push({ delta, kind: 'meta' });
    } else if (type === 0x90 || type === 0x80) {
      const note = view.getUint8(pos.i++);
      const vel = view.getUint8(pos.i++);
      events.push({
        delta,
        kind: type === 0x90 && vel > 0 ? 'on' : 'off',
        note,
        velocity: vel,
        channel: status & 0x0f,
      });
    } else if (type === 0xb0) {
      const cc = view.getUint8(pos.i++);
      const val = view.getUint8(pos.i++);
      events.push({ delta, kind: 'cc', cc, value: val, channel: status & 0x0f });
    } else if (type === 0xa0 || type === 0xe0) {
      pos.i += 2;
      events.push({ delta, kind: 'other' });
    } else if (type === 0xc0 || type === 0xd0) {
      pos.i += 1;
      events.push({ delta, kind: 'other' });
    } else {
      // Unrecognised status: bail out of this track rather than desync.
      break;
    }
  }
  return events;
}

export function significantMidiTempoMap(rawTempoMap) {
  if (!rawTempoMap?.length) return [{ time: 0, bpm: 120 }];
  const median = (values) => {
    const ordered = [...values].sort((a, b) => a - b);
    return ordered[Math.floor(ordered.length / 2)];
  };
  const result = [{ ...rawTempoMap[0] }];
  const windowSeconds = 0.9;
  const minimumSpacing = 2;
  for (let index = 1; index < rawTempoMap.length; index++) {
    const event = rawTempoMap[index];
    if (event.time - result.at(-1).time < minimumSpacing) continue;
    const after = [];
    for (let cursor = index; cursor < rawTempoMap.length && rawTempoMap[cursor].time <= event.time + windowSeconds; cursor++) after.push(rawTempoMap[cursor].bpm);
    const afterBpm = median(after.length ? after : [event.bpm]);
    const displayedBpm = result.at(-1).bpm;
    const absoluteChange = Math.abs(afterBpm - displayedBpm);
    const relativeChange = absoluteChange / Math.max(1, displayedBpm);
    // Performance MIDI often stores a new tempo for nearly every phrase or
    // even every beat. A short median removes spikes, while the lower threshold
    // lets genuine human breathing and rubato update the display smoothly.
    if (absoluteChange < 5 || relativeChange < 0.05) continue;
    result.push({ time: event.time, bpm: afterBpm });
  }
  return result;
}

export function parseMidi(arrayBuffer) {
  const view = new DataView(arrayBuffer);

  if (view.byteLength < 14) throw new Error('MIDI file is too short.');
  if (view.getUint32(0) !== 0x4d546864) throw new Error('Not a MIDI file (missing MThd header).');

  const headerLen = view.getUint32(4);
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error('SMPTE timecode MIDI files are not supported.');
  const ticksPerBeat = division;
  if (!ticksPerBeat) throw new Error('MIDI file has an invalid time division.');

  // Collect tracks, tagging every event with its absolute tick.
  let p = 8 + headerLen;
  const tracks = [];
  while (p < view.byteLength - 8) {
    if (view.getUint32(p) !== 0x4d54726b) {
      p++;
      continue;
    }
    const len = view.getUint32(p + 4);
    if (p + 8 + len > view.byteLength) throw new Error('MIDI track is truncated.');
    const events = parseTrack(view, p + 8, len);
    let tick = 0;
    for (const e of events) {
      tick += e.delta;
      e.tick = tick;
    }
    tracks.push(events);
    p += 8 + len;
  }

  // Merge into one tick-ordered stream (stable, so track order breaks ties).
  const merged = [];
  tracks.forEach((events, ti) => events.forEach((e) => merged.push({ ...e, track: ti })));
  merged.sort((a, b) => a.tick - b.tick || a.track - b.track);

  // Walk the tempo map, converting ticks to seconds.
  let usPerBeat = 500000; // 120bpm default
  let lastTick = 0;
  let seconds = 0;
  const tickToSec = (tick) => seconds + ((tick - lastTick) / ticksPerBeat) * (usPerBeat / 1e6);

  const notes = [];
  const open = new Map(); // key: track/channel/note (tracks may reuse channels)
  let title = '';
  const sustain = new Map();
  let baseTempo = 0; // us per beat at the first tempo marking
  const pedalHeld = new Map();
  const pedalStarts = new Map();
  const pedals = [];
  let finalTime = 0;
  const rawTempoMap = [{ time: 0, bpm: 120 }];

  for (const e of merged) {
    const t = tickToSec(e.tick);
    finalTime = Math.max(finalTime, t);

    if (e.kind === 'tempo') {
      seconds = t;
      lastTick = e.tick;
      usPerBeat = e.usPerBeat;
      const bpm = 6e7 / Math.max(1, e.usPerBeat);
      if (rawTempoMap.length && Math.abs(rawTempoMap.at(-1).time - t) < 1e-8) rawTempoMap[rawTempoMap.length - 1] = { time: t, bpm };
      else rawTempoMap.push({ time: t, bpm });
      if (!baseTempo) baseTempo = e.usPerBeat;
      continue;
    }
    if (e.kind === 'name' && !title && e.name.trim()) {
      title = e.name.trim();
      continue;
    }
    if (e.kind === 'cc' && e.cc === 64) {
      const down = e.value >= 64;
      const pedalKey = (e.track << 4) | e.channel;
      if (down && !sustain.get(pedalKey)) pedalStarts.set(pedalKey, t);
      if (sustain.get(pedalKey) && !down) {
        for (const n of pedalHeld.get(pedalKey) || []) n.end = Math.max(n.end, t);
        pedalHeld.set(pedalKey, []);
        const start = pedalStarts.get(pedalKey);
        if (Number.isFinite(start) && t > start) pedals.push({ start, end: t });
        pedalStarts.delete(pedalKey);
      }
      sustain.set(pedalKey, down);
      continue;
    }

    if (e.kind === 'on') {
      const key = (e.track << 12) | (e.channel << 8) | e.note;
      const note = { midi: e.note, velocity: e.velocity, start: t, end: t, visualEnd: t, track: e.track, channel: e.channel };
      // Retrigger of a still-sounding key closes the previous one.
      if (open.has(key)) {
        open.get(key).end = t;
        open.get(key).visualEnd = t;
      }
      open.set(key, note);
      notes.push(note);
    } else if (e.kind === 'off') {
      const key = (e.track << 12) | (e.channel << 8) | e.note;
      const note = open.get(key);
      if (note) {
        note.end = t;
        note.visualEnd = t;
        open.delete(key);
        const pedalKey = (e.track << 4) | e.channel;
        if (sustain.get(pedalKey)) {
          if (!pedalHeld.has(pedalKey)) pedalHeld.set(pedalKey, []);
          pedalHeld.get(pedalKey).push(note);
        }
      }
    }
  }

  for (const held of pedalHeld.values()) for (const n of held) n.end = Math.max(n.end, finalTime);
  for (const [key, start] of pedalStarts) if (finalTime > start) pedals.push({ start, end: finalTime, key });
  for (const n of open.values()) {
    n.end = Math.max(n.end, finalTime);
    n.visualEnd = Math.max(n.visualEnd, finalTime);
  }

  notes.sort((a, b) => a.start - b.start);

  // MIDI has no formal staff field. Preserve hand identity when the file uses
  // separate track/channel lanes by comparing each lane's pitch center. This
  // lets a very low right-hand note remain on the treble curve, and vice versa.
  const lanePitches = new Map();
  for (const note of notes) {
    const lane = `${note.track}:${note.channel}`;
    if (!lanePitches.has(lane)) lanePitches.set(lane, []);
    lanePitches.get(lane).push(note.midi);
  }
  const laneCenters = new Map();
  for (const [lane, pitches] of lanePitches) {
    pitches.sort((a, b) => a - b);
    laneCenters.set(lane, pitches[Math.floor(pitches.length / 2)]);
  }
  const centers = [...laneCenters.values()].sort((a, b) => a - b);
  const separatedLanes = centers.length > 1 && centers.at(-1) - centers[0] >= 5;
  const split = separatedLanes ? (centers[0] + centers.at(-1)) * 0.5 : 60;
  for (const note of notes) {
    const center = laneCenters.get(`${note.track}:${note.channel}`);
    note.staffRole = separatedLanes ? (center >= split ? 'treble' : 'bass') : (note.midi >= 60 ? 'treble' : 'bass');
  }

  const displayTempoMap = significantMidiTempoMap(rawTempoMap);

  return {
    title,
    notes,
    pedals,
    bpm: Math.round(6e7 / (baseTempo || 500000)),
    displayTempoMap,
    duration: notes.reduce((m, n) => Math.max(m, n.end), 0),
  };
}
