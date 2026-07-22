import { playbackSecondsToBeat } from './musicxml.js';
import { voiceColorFor } from './render.js';

// Traditional MusicXML engraving presented as a single moving horizontal score.

export function withoutFingerings(xml) {
  if (!/<(fingering|string|fret)[\s>]/.test(xml)) return xml;
  const documentNode = new DOMParser().parseFromString(xml, 'application/xml');
  if (documentNode.querySelector('parsererror')) return xml;
  for (const name of ['fingering', 'string', 'fret']) {
    const elements = documentNode.getElementsByTagNameNS?.('*', name)
      || documentNode.getElementsByTagName(name);
    for (const element of Array.from(elements)) element.remove();
  }
  const technicals = documentNode.getElementsByTagNameNS?.('*', 'technical')
    || documentNode.getElementsByTagName('technical');
  for (const technical of Array.from(technicals)) {
    if (!technical.children.length && !technical.textContent?.trim()) technical.remove();
  }
  return new XMLSerializer().serializeToString(documentNode);
}

function installEndlessStaffSpacingCap() {
  const prototype = globalThis.opensheetmusicdisplay?.MusicSystemBuilder?.prototype;
  if (!prototype || prototype.__scorelineStaffCap) return false;
  const optimize = prototype.optimizeDistanceBetweenStaffLines;
  if (typeof optimize !== 'function') return false;
  prototype.optimizeDistanceBetweenStaffLines = function cappedStaffDistance(system) {
    optimize.call(this, system);
    const lines = system?.StaffLines || [];
    const maximumDistance = 15;
    for (let index = 1; index < lines.length; index++) {
      const previousY = lines[index - 1].PositionAndShape.RelativePosition.y;
      const currentY = lines[index].PositionAndShape.RelativePosition.y;
      if (currentY - previousY > maximumDistance) {
        this.updateStaffLinesRelativePosition(system, index, previousY + maximumDistance);
      }
    }
    if (lines.length) {
      const last = lines.at(-1);
      system.PositionAndShape.BorderBottom = last.PositionAndShape.RelativePosition.y + last.PositionAndShape.BorderBottom;
    }
  };
  prototype.__scorelineStaffCap = true;
  return true;
}

function graphicalVoiceIndex(note) {
  const source = note?.sourceNote;
  const voice = source?.ParentVoiceEntry?.ParentVoice ?? source?.parentVoiceEntry?.parentVoice;
  const value = voice?.VoiceId ?? voice?.voiceId;
  const numeric = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(numeric) && numeric > 0 ? numeric - 1 : 0;
}

const clampEngraving = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function median(values) {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) * 0.5;
}

export class EngravedScore {
  constructor(viewport, surface) {
    this.viewport = viewport;
    this.surface = surface;
    this.osmd = null;
    this.active = false;
    this.visible = false;
    this.offsetX = 0;
    this.cameraY = 0;
    this.lastSeconds = -1;
    this.lastWhole = -1;
    this.scoreWidth = 0;
    this.highlighted = new Map();
    this.highlightBeat = -1;
    this.wasPlaying = false;
    this.scrollAnchors = [];
    this.densityAnchors = [];
    this.highlightEvents = [];
    this.writtenHighlightEvents = [];
    this.highlightUsesSeconds = false;
    this.highlightCursor = 0;
    this.maxHighlightDuration = 0;
    this.voiceSlots = new Map();
    this.clefSlots = new Map();
    this.voicePalette = null;
    this.voiceBrightMode = true;
    this.voicePaletteSignature = '';
    this.autoFrame = true;
    this.manualScale = 1;
    this.autoScale = 1;
    this.densityScale = 1;
    this.colorMode = 'clef';
    this.contentCenterY = 220;
    this.contentSpanY = 320;
    this.staffCenterY = null;
    this.baseY = -230;
    this.verticalScaleCeiling = 1.35;
    this.framingTimer = 0;
  }

  async load(xml) {
    const OSMD = globalThis.opensheetmusicdisplay?.OpenSheetMusicDisplay;
    if (!OSMD) throw new Error('The notation renderer is unavailable');
    this.clear();
    this.viewport.hidden = false;
    this.viewport.classList.remove('ready');
    this.osmd = new OSMD(this.surface, {
      autoResize: false,
      backend: 'svg',
      darkMode: false,
      defaultColorMusic: '#25272d',
      defaultColorLabel: '#4f535c',
      defaultColorTitle: '#25272d',
      pageBackgroundColor: '#00000000',
      drawingParameters: 'compacttight',
      drawCredits: false,
      drawTitle: false,
      drawPartNames: false,
      drawMeasureNumbers: true,
      drawMetronomeMarks: true,
      disableCursor: false,
      followCursor: false,
      renderSingleHorizontalStaffline: true,
      pageFormat: 'Endless',
      cursorsOptions: [{ type: 1, color: '#ffffff', alpha: 0, follow: false }],
    });
    this.osmd.EngravingRules.PageLeftMargin = 2;
    this.osmd.EngravingRules.PageRightMargin = 2;
    this.osmd.EngravingRules.SheetMaximumWidth = 1000000;
    // Keep a piano grand staff visually unified. OSMD's generous defaults can
    // turn dense cross-staff scores into two apparently unrelated systems.
    this.osmd.EngravingRules.BetweenStaffDistance = 2.8;
    this.osmd.EngravingRules.StaffDistance = 4.2;
    this.osmd.EngravingRules.RenderPedals = true;
    this.osmd.EngravingRules.RenderFingerings = false;
    installEndlessStaffSpacingCap();
    await this.osmd.load(withoutFingerings(xml));
    this.osmd.render();
    const viewBox = this.surface.querySelector('svg')?.getAttribute('viewBox')?.split(/\s+/).map(Number);
    this.scoreWidth = viewBox?.[2] || this.surface.scrollWidth || 1;
    this.osmd.cursor.show();
    this.osmd.cursor.cursorElement.style.opacity = '0';
    this.osmd.cursor.SkipInvisibleNotes = true;
    this.buildScrollAnchors();
    this.updateFraming(false);
    this.active = true;
    this.visible = true;
    this.reset();
    this.setVisible(true);
  }

  clear() {
    this.clearHighlights();
    this.active = false;
    this.visible = false;
    this.osmd?.cursor?.Dispose?.();
    this.osmd = null;
    this.scrollAnchors = [];
    this.densityAnchors = [];
    this.highlightEvents = [];
    this.writtenHighlightEvents = [];
    this.highlightUsesSeconds = false;
    this.highlightCursor = 0;
    this.maxHighlightDuration = 0;
    this.voiceSlots.clear();
    this.clefSlots.clear();
    this.voicePalette = null;
    this.voicePaletteSignature = '';
    this.contentCenterY = 220;
    this.contentSpanY = 320;
    this.staffCenterY = null;
    clearTimeout(this.framingTimer);
    this.surface.classList.remove('framing');
    this.surface.replaceChildren();
    this.surface.style.transform = '';
    this.viewport.hidden = true;
    this.viewport.classList.remove('ready');
  }

  setVisible(visible) {
    if (!this.active) visible = false;
    this.visible = visible;
    this.viewport.hidden = !visible;
    if (!visible) {
      this.viewport.classList.remove('ready');
      this.clearHighlights();
      this.wasPlaying = false;
      return;
    }
    // Very wide endless SVGs can miss their first paint in Chromium. A brief
    // layout reset makes the initial score as reliable as a later mode switch.
    this.viewport.hidden = true;
    void this.viewport.offsetWidth;
    this.viewport.hidden = false;
    this.viewport.classList.remove('ready');
    requestAnimationFrame(() => requestAnimationFrame(() => this.viewport.classList.add('ready')));
  }

  reset() {
    if (!this.osmd) return;
    this.clearHighlights();
    this.osmd.cursor.reset();
    this.osmd.cursor.show();
    this.osmd.cursor.cursorElement.style.opacity = '0';
    this.lastWhole = -1;
    this.lastSeconds = -1;
    this.highlightBeat = -1;
    this.highlightCursor = 0;
    this.wasPlaying = false;
    this.offsetX = 0;
    this.densityScale = this.densityScaleAtBeat(0);
    this.applyTransform();
  }

  buildScrollAnchors() {
    const cursor = this.osmd?.cursor;
    if (!cursor) return;
    const anchors = [];
    const highlightEvents = [];
    const measureDensity = new Map();
    let maximumDuration = 0;
    let minimumY = Infinity;
    let maximumY = -Infinity;
    cursor.reset();
    let guard = 0;
    while (!cursor.Iterator.EndReached && guard++ < 12000) {
      const beat = cursor.Iterator.CurrentEnrolledTimestamp.RealValue * 4;
      const xs = [];
      const sounding = [];
      for (const note of cursor.GNotesUnderCursor()) {
        const sourceNote = note.sourceNote;
        const voiceIndex = graphicalVoiceIndex(note);
        this.voiceSlots.set(note, voiceIndex);
        const sourceMeasure = sourceNote?.sourceMeasure ?? sourceNote?.SourceMeasure;
        const measureTimestamp = sourceMeasure?.absoluteTimestamp ?? sourceMeasure?.AbsoluteTimestamp;
        const measureTime = measureTimestamp?.realValue ?? measureTimestamp?.RealValue;
        const measureStart = Number.isFinite(measureTime) ? measureTime * 4 : null;
        if (measureStart !== null && !measureDensity.has(measureStart)) {
          const measureDuration = sourceMeasure?.Duration?.RealValue ?? sourceMeasure?.duration?.realValue;
          measureDensity.set(measureStart, {
            start: measureStart,
            duration: Number.isFinite(measureDuration) && measureDuration > 0 ? measureDuration * 4 : null,
            notes: 0,
          });
        }
        if (sourceNote?.isRest?.()) continue;
        if (measureStart !== null) measureDensity.get(measureStart).notes++;
        const duration = Math.max(0.03, (sourceNote?.Length?.RealValue || 0.02) * 4);
        const staffId = sourceNote?.ParentStaff?.Id || 0;
        // OSMD's halfTone index starts at C0, while MIDI starts at C-1.
        const osmdHalfTone = sourceNote?.halfTone ?? sourceNote?.Pitch?.halfTone;
        const midi = Number.isFinite(osmdHalfTone) ? osmdHalfTone + 12 : null;
        const staffEntry = sourceNote?.parentStaffEntry
          ?? sourceNote?.ParentVoiceEntry?.ParentStaffEntry;
        const entryTimestamp = staffEntry?.timestamp ?? staffEntry?.Timestamp;
        const entryTime = entryTimestamp?.realValue ?? entryTimestamp?.RealValue;
        const sourceBeat = Number.isFinite(measureTime) && Number.isFinite(entryTime)
          ? (measureTime + entryTime) * 4
          : beat;
        const noteXs = [];
        const heads = [];
        maximumDuration = Math.max(maximumDuration, duration);
        for (const head of note.getNoteheadSVGs?.() || []) {
          try {
            const box = head.getBBox();
            if (Number.isFinite(box.x)) {
              const centerX = box.x + box.width * 0.5;
              xs.push(centerX);
              noteXs.push(centerX);
              minimumY = Math.min(minimumY, box.y);
              maximumY = Math.max(maximumY, box.y + box.height);
              heads.push({ x: box.x, y: box.y, width: box.width, height: box.height });
            }
          } catch {}
        }
        const x = noteXs.length ? noteXs.reduce((sum, value) => sum + value, 0) / noteXs.length : null;
        sounding.push({ note, end: sourceBeat + duration, staffId, midi, sourceBeat, x, heads, voiceIndex });
      }
      if (xs.length) {
        let x = xs.reduce((sum, value) => sum + value, 0) / xs.length;
        const previous = anchors.at(-1);
        if (previous && Math.abs(previous.beat - beat) < 1e-7) {
          previous.x = Math.max(previous.x, (previous.x + x) * 0.5);
        } else {
          // Accidentals and grace-note offsets can put simultaneous heads a few
          // pixels out of order; an endless score must never twitch backwards.
          if (previous) x = Math.max(previous.x, x);
          anchors.push({ beat, x });
        }
      }
      if (sounding.length) highlightEvents.push({ beat, notes: sounding });
      cursor.next();
    }
    cursor.reset();
    cursor.cursorElement.style.opacity = '0';

    // Sample the engraved geometry at broad two-beat intervals. Dense passages
    // still travel farther, but velocity no longer changes at every individual
    // note onset. The highlighted note remains near the focus region while the
    // camera follows a calmer phrase-level path.
    const motionAnchors = [];
    if (anchors.length > 1) {
      const rawXAtBeat = (beat) => {
        if (beat <= anchors[0].beat) return anchors[0].x;
        if (beat >= anchors.at(-1).beat) return anchors.at(-1).x;
        let low = 0;
        let high = anchors.length - 1;
        while (low + 1 < high) {
          const middle = (low + high) >>> 1;
          if (anchors[middle].beat <= beat) low = middle;
          else high = middle;
        }
        const from = anchors[low];
        const to = anchors[high];
        const progress = (beat - from.beat) / Math.max(1e-7, to.beat - from.beat);
        return from.x + (to.x - from.x) * progress;
      };
      const firstBeat = anchors[0].beat;
      const lastBeat = anchors.at(-1).beat;
      motionAnchors.push({ beat: firstBeat, x: anchors[0].x });
      for (let beat = firstBeat + 2; beat < lastBeat; beat += 2) {
        motionAnchors.push({ beat, x: rawXAtBeat(beat) });
      }
      motionAnchors.push({ beat: lastBeat, x: anchors.at(-1).x });
    } else {
      motionAnchors.push(...anchors);
    }

    // Assign shape-preserving Hermite tangents. Each interval is then a cubic
    // Bézier in disguise, so position and velocity stay continuous when the
    // notation density changes instead of snapping to a new linear speed.
    if (motionAnchors.length > 1) {
      const secants = [];
      for (let index = 0; index < motionAnchors.length - 1; index++) {
        const span = Math.max(1e-7, motionAnchors[index + 1].beat - motionAnchors[index].beat);
        secants.push((motionAnchors[index + 1].x - motionAnchors[index].x) / span);
      }
      motionAnchors[0].slope = secants[0];
      motionAnchors.at(-1).slope = secants.at(-1);
      for (let index = 1; index < motionAnchors.length - 1; index++) {
        const before = secants[index - 1];
        const after = secants[index];
        if (before <= 0 || after <= 0) {
          motionAnchors[index].slope = 0;
          continue;
        }
        const beforeSpan = motionAnchors[index].beat - motionAnchors[index - 1].beat;
        const afterSpan = motionAnchors[index + 1].beat - motionAnchors[index].beat;
        const beforeWeight = 2 * afterSpan + beforeSpan;
        const afterWeight = afterSpan + 2 * beforeSpan;
        motionAnchors[index].slope = (beforeWeight + afterWeight)
          / (beforeWeight / before + afterWeight / after);
      }
    } else if (motionAnchors.length) {
      motionAnchors[0].slope = 0;
    }

    this.scrollAnchors = motionAnchors;
    const measures = [...measureDensity.values()].sort((a, b) => a.start - b.start);
    const densities = measures.map((measure, index) => {
      const followingStart = measures[index + 1]?.start;
      const previousSpan = index ? measure.start - measures[index - 1].start : 4;
      const span = Number.isFinite(followingStart)
        ? followingStart - measure.start
        : (measure.duration || previousSpan || 4);
      measure.span = clampEngraving(span, 0.25, 32);
      return measure.notes / measure.span;
    }).filter((value) => value > 0);
    const referenceDensity = Math.max(0.25, median(densities));
    const densityAnchors = measures.map((measure) => {
      const ratio = Math.max(0.05, (measure.notes / measure.span) / referenceDensity);
      // A restrained logarithmic response gives dense bars breathing room while
      // contracting sparse bars without distorting noteheads vertically.
      const factor = clampEngraving(1 + 0.23 * Math.tanh(Math.log2(ratio) * 0.78), 0.8, 1.23);
      return { beat: measure.start + measure.span * 0.5, factor };
    });
    if (densityAnchors.length) {
      densityAnchors.unshift({ beat: measures[0].start, factor: densityAnchors[0].factor });
      const finalMeasure = measures.at(-1);
      densityAnchors.push({ beat: finalMeasure.start + finalMeasure.span, factor: densityAnchors.at(-1).factor });
    }
    this.densityAnchors = densityAnchors;
    this.densityScale = this.densityScaleAtBeat(0);
    this.writtenHighlightEvents = highlightEvents;
    this.highlightEvents = highlightEvents;
    this.highlightUsesSeconds = false;
    this.highlightCursor = 0;
    this.maxHighlightDuration = maximumDuration;
    if (Number.isFinite(minimumY) && maximumY > minimumY) {
      this.contentCenterY = (minimumY + maximumY) * 0.5;
      this.contentSpanY = maximumY - minimumY;
    }
    const staffBounds = this.staffLineBounds();
    if (staffBounds) {
      // Center the imported score from its actual topmost and bottommost stave
      // lines. Notehead bounds still protect the zoom from clipping ledger
      // notes, but no longer pull the grand staff away from optical center.
      this.staffCenterY = (staffBounds.top + staffBounds.bottom) * 0.5;
      this.contentCenterY = this.staffCenterY;
      this.contentSpanY = Math.max(this.contentSpanY, staffBounds.bottom - staffBounds.top + 84);
    }
  }

  staffLineBounds() {
    const svg = this.surface.querySelector('svg');
    if (!svg) return null;
    let candidates = [...svg.querySelectorAll('.vf-stave path, .vf-stave line, [class*="staffline"] path, [class*="staff-line"] path, [class*="staffLine"] path')];
    if (!candidates.length) candidates = [...svg.querySelectorAll('g[class*="stave"] path, g[class*="staff"] path, line')];
    let top = Infinity;
    let bottom = -Infinity;
    for (const element of candidates) {
      try {
        const box = element.getBBox();
        if (!Number.isFinite(box.y) || box.width < 32 || box.height > 2.2) continue;
        top = Math.min(top, box.y);
        bottom = Math.max(bottom, box.y + Math.max(0.5, box.height));
      } catch {}
    }
    return Number.isFinite(top) && bottom > top ? { top, bottom } : null;
  }

  setPerformance(notes) {
    if (!this.active || !this.writtenHighlightEvents.length || !notes?.length) return;
    const keyOf = (beat, midi, staffId = '', voiceIndex = '') => `${Math.round(beat * 1e6)}:${midi}:${staffId}:${voiceIndex}`;
    const graphical = new Map();
    const graphicalExact = new Map();
    const graphicalByMidi = new Map();
    for (const event of this.writtenHighlightEvents) {
      for (const active of event.notes) {
        if (!Number.isFinite(active.midi)) continue;
        const graphicalBeat = active.sourceBeat ?? event.beat;
        const key = keyOf(graphicalBeat, active.midi);
        if (!graphical.has(key)) graphical.set(key, []);
        graphical.get(key).push(active);
        const exactKey = keyOf(graphicalBeat, active.midi, active.staffId, active.voiceIndex);
        if (!graphicalExact.has(exactKey)) graphicalExact.set(exactKey, []);
        graphicalExact.get(exactKey).push(active);
        if (!graphicalByMidi.has(active.midi)) graphicalByMidi.set(active.midi, []);
        graphicalByMidi.get(active.midi).push({ beat: graphicalBeat, active });
      }
    }

    const matchesFor = (scoreBeat, midi, staffId, voiceIndex) => {
      // Octave-line passages retain their sounding MIDI pitch in MusicXML,
      // while OSMD exposes the displayed notehead pitch. Match both forms.
      const pitchChoices = [midi, midi - 12, midi + 12, midi - 24, midi + 24];
      for (const pitch of pitchChoices) {
        const exact = graphicalExact.get(keyOf(scoreBeat, pitch, staffId, voiceIndex));
        if (exact?.length) return exact;
        const candidates = graphical.get(keyOf(scoreBeat, pitch));
        if (candidates?.length) {
          const sameStaffAndVoice = candidates.filter((candidate) => candidate.staffId === staffId && candidate.voiceIndex === voiceIndex);
          if (sameStaffAndVoice.length) return sameStaffAndVoice;
          const sameVoice = candidates.filter((candidate) => candidate.voiceIndex === voiceIndex);
          if (sameVoice.length) return sameVoice;
          const sameStaff = candidates.filter((candidate) => candidate.staffId === staffId);
          if (sameStaff.length) return sameStaff;
          return candidates;
        }
      }
      let nearestDistance = Infinity;
      let nearestBeat = Infinity;
      let nearestPitch = midi;
      for (const pitch of pitchChoices) {
        for (const candidate of graphicalByMidi.get(pitch) || []) {
          const staffPenalty = candidate.active.staffId === staffId ? 0 : 0.18;
          const voicePenalty = candidate.active.voiceIndex === voiceIndex ? 0 : 0.32;
          const distance = Math.abs(candidate.beat - scoreBeat) + Math.abs(pitch - midi) / 1200 + staffPenalty + voicePenalty;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestBeat = candidate.beat;
            nearestPitch = pitch;
          }
        }
      }
      if (nearestDistance > 2.1) return null;
      const nearest = (graphicalByMidi.get(nearestPitch) || [])
        .filter((candidate) => Math.abs(candidate.beat - nearestBeat) < 1e-7)
        .map((candidate) => candidate.active);
      const preferred = nearest.filter((candidate) => candidate.staffId === staffId && candidate.voiceIndex === voiceIndex);
      return preferred.length ? preferred : nearest;
    };

    const performance = [];
    for (const timed of notes) {
      const scoreBeat = Number.isFinite(timed.scoreBeat) ? timed.scoreBeat : timed.beat;
      const voiceIndex = Number.isFinite(timed.voiceIndex) ? timed.voiceIndex : 0;
      const matches = matchesFor(scoreBeat, timed.displayMidi ?? timed.midi, timed.staff || 1, voiceIndex);
      if (!matches?.length) continue;
      performance.push({
        beat: timed.start,
        notes: matches.map((active) => ({
          note: active.note,
          staffId: active.staffId,
          clefRole: timed.clefRole || timed.staffRole || (timed.staff > 1 ? 'bass' : 'treble'),
          voiceIndex,
          heads: active.heads,
          end: Math.max(timed.start + 0.035, timed.visualEnd ?? timed.end),
        })),
      });
      for (const active of matches) this.voiceSlots.set(active.note, voiceIndex);
      for (const active of matches) this.clefSlots.set(active.note, timed.clefRole || timed.staffRole || (timed.staff > 1 ? 'bass' : 'treble'));
    }
    performance.sort((a, b) => a.beat - b.beat);
    if (!performance.length) return;
    this.highlightEvents = performance;
    this.highlightUsesSeconds = true;
    this.maxHighlightDuration = performance.reduce((maximum, event) => Math.max(
      maximum,
      ...event.notes.map((active) => active.end - event.beat),
    ), 0);
    this.resetHighlightCursor(0);
  }

  xAtBeat(beat) {
    const anchors = this.scrollAnchors;
    if (!anchors.length) return null;
    if (beat <= anchors[0].beat) return anchors[0].x;
    if (beat >= anchors.at(-1).beat) return anchors.at(-1).x;
    let low = 0;
    let high = anchors.length - 1;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (anchors[middle].beat <= beat) low = middle;
      else high = middle;
    }
    const from = anchors[low];
    const to = anchors[high];
    const span = Math.max(1e-7, to.beat - from.beat);
    const progress = Math.max(0, Math.min(1, (beat - from.beat) / span));
    const squared = progress * progress;
    const cubed = squared * progress;
    const fromWeight = 2 * cubed - 3 * squared + 1;
    const fromSlopeWeight = cubed - 2 * squared + progress;
    const toWeight = -2 * cubed + 3 * squared;
    const toSlopeWeight = cubed - squared;
    return fromWeight * from.x
      + fromSlopeWeight * span * (from.slope || 0)
      + toWeight * to.x
      + toSlopeWeight * span * (to.slope || 0);
  }

  densityScaleAtBeat(beat) {
    const anchors = this.densityAnchors;
    if (!anchors.length) return 1;
    if (beat <= anchors[0].beat) return anchors[0].factor;
    if (beat >= anchors.at(-1).beat) return anchors.at(-1).factor;
    let low = 0;
    let high = anchors.length - 1;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (anchors[middle].beat <= beat) low = middle;
      else high = middle;
    }
    const from = anchors[low];
    const to = anchors[high];
    let progress = (beat - from.beat) / Math.max(1e-7, to.beat - from.beat);
    progress = progress * progress * (3 - 2 * progress);
    return from.factor + (to.factor - from.factor) * progress;
  }

  setCamera(value) {
    this.cameraY = value;
    this.applyTransform();
  }

  jumpTo(seconds, tempoMap, playbackMap = null) {
    if (!this.active || !tempoMap?.length) return;
    const beat = playbackSecondsToBeat(seconds, playbackMap, tempoMap);
    this.resetHighlightCursor(this.highlightUsesSeconds ? seconds : beat);
    this.wasPlaying = false;
    this.lastSeconds = -1;
    this.lastWhole = -1;
  }

  setAutoFrame(enabled) {
    this.autoFrame = enabled;
    this.updateFraming(true);
  }

  setZoom(value) {
    this.manualScale = Math.max(0.45, Math.min(1.5, value));
    this.updateFraming(true);
  }

  setColorMode(mode) {
    const next = mode === 'clef' ? 'clef' : 'voice';
    if (next === this.colorMode) return;
    this.colorMode = next;
    this.voicePaletteSignature = '';
    for (const [note, active] of this.highlighted) {
      const color = this.highlightColor(note, active, this.voicePalette, this.voiceBrightMode);
      this.colorGraphicalNote(note, color, true);
      active.color = color;
    }
  }

  resize() {
    this.updateFraming(true);
  }

  updateFraming(animate = true) {
    const height = this.viewport.clientHeight || window.innerHeight || 720;
    const top = Math.max(110, height * 0.16);
    const bottom = Math.min(height - 150, height * 0.78);
    const available = Math.max(240, bottom - top);
    const breathingRoom = Math.max(82, height * 0.11);
    this.verticalScaleCeiling = Math.max(0.45, Math.min(1.35, (available - breathingRoom) / Math.max(180, this.contentSpanY)));
    this.autoScale = Math.max(0.52, Math.min(1.02, available / Math.max(320, this.contentSpanY + 230)));
    const scale = this.scale;
    // The imported grand staff initially rests on the true viewport center.
    // Safe scaling, rather than an upward optical offset, protects the chrome.
    this.baseY = -this.contentCenterY * scale;
    if (animate) {
      clearTimeout(this.framingTimer);
      this.surface.classList.add('framing');
      this.framingTimer = setTimeout(() => this.surface.classList.remove('framing'), 1160);
    }
    this.applyTransform();
  }

  get scale() {
    return this.autoFrame ? this.autoScale : Math.min(this.manualScale, this.verticalScaleCeiling);
  }

  get horizontalScale() {
    return this.scale * this.densityScale;
  }

  applyTransform() {
    this.surface.style.transform = `translate3d(${this.offsetX}px, ${this.baseY + this.cameraY}px, 0) scale(${this.horizontalScale}, ${this.scale})`;
    this.viewport.dataset.horizontalDensityScale = this.densityScale.toFixed(4);
  }

  noteColor(rgb, brightMode) {
    // The score is authored in bright-mode ink. Dark mode inverts the complete
    // SVG, so its palette is pre-inverted to land on the requested glow color.
    const source = brightMode ? rgb : rgb.map((channel) => 255 - channel);
    return `#${source.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
  }

  highlightColor(note, active = {}, palette = this.voicePalette, brightMode = this.voiceBrightMode) {
    if (!palette) return this.baseColor();
    const voiceIndex = active.voiceIndex ?? this.voiceSlots.get(note) ?? 0;
    const clef = active.clefRole || this.clefSlots.get(note) || (active.staffId > 1 ? 'bass' : 'treble');
    const rgb = this.colorMode === 'clef'
      ? (clef === 'bass' ? palette.bass : palette.treble)
      : voiceColorFor(palette, voiceIndex);
    return this.noteColor(rgb, brightMode);
  }

  applyVoicePalette(palette, brightMode, force = false) {
    if (!palette || !this.voiceSlots.size) return;
    const signature = `${this.colorMode}:${brightMode ? 'bright' : 'dark'}:${(palette.voiceColors || []).flat().join(',')}`;
    if (!force && signature === this.voicePaletteSignature) return;
    this.voicePalette = palette;
    this.voiceBrightMode = brightMode;
    this.voicePaletteSignature = signature;
  }

  baseColor() {
    return '#25272d';
  }

  colorGraphicalNote(note, color, active) {
    note.setColor(color, {
      applyToNoteheads: true,
      applyToLedgerLines: true,
      applyToStem: true,
      applyToBeams: false,
      applyToFlag: true,
      applyToModifiers: true,
      applyToSlurs: false,
      applyToTies: false,
    });
    for (const head of note.getNoteheadSVGs?.() || []) {
      head.style.transition = 'fill 150ms ease, stroke 150ms ease, filter 220ms ease';
      head.style.filter = active ? `drop-shadow(0 0 4px ${color}) drop-shadow(0 0 10px ${color})` : '';
    }
  }

  clearHighlights() {
    for (const note of this.highlighted.keys()) this.colorGraphicalNote(note, this.baseColor(), false);
    this.highlighted.clear();
  }

  highlightIndexAt(beat) {
    let low = 0;
    let high = this.highlightEvents.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.highlightEvents[middle].beat < beat) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  resetHighlightCursor(beat = 0) {
    this.clearHighlights();
    this.highlightCursor = this.highlightIndexAt(Math.max(0, beat - this.maxHighlightDuration - 0.001));
    this.highlightBeat = -1;
  }

  syncHighlights(beat, palette, brightMode, playing) {
    if (!this.highlightEvents.length) return;
    this.applyVoicePalette(palette, brightMode);
    // Highlighting describes the musical instant, not the transport state.
    // Rebuild after a seek, but keep the sounding noteheads and stems visible
    // when the user pauses to study the score.
    if (this.highlightBeat < 0 || beat + 0.001 < this.highlightBeat) this.resetHighlightCursor(beat);
    this.wasPlaying = playing;

    while (this.highlightCursor < this.highlightEvents.length && this.highlightEvents[this.highlightCursor].beat <= beat + 0.001) {
      const event = this.highlightEvents[this.highlightCursor++];
      for (const active of event.notes) {
        if (active.end > beat - 0.001) {
          const { note, end, voiceIndex = 0, staffId = 1, clefRole = 'treble' } = active;
          this.voiceSlots.set(note, voiceIndex);
          this.clefSlots.set(note, clefRole);
          const color = this.highlightColor(note, active, palette, brightMode);
          this.colorGraphicalNote(note, color, true);
          this.highlighted.set(note, { end, color, voiceIndex, staffId, clefRole });
        }
      }
    }

    for (const [note, active] of this.highlighted) {
      if (active.end > beat) {
        const color = this.highlightColor(note, active, palette, brightMode);
        if (color !== active.color) {
          this.colorGraphicalNote(note, color, true);
          active.color = color;
        }
        continue;
      }
      this.colorGraphicalNote(note, this.baseColor(), false);
      this.highlighted.delete(note);
    }
    this.highlightBeat = beat;
  }

  // The DOM view frames against the live viewport; exports frame against the
  // fixed output preset so the rendered video is independent of window size.
  exportFraming(height, layout) {
    const portrait = layout === 'portrait';
    const top = portrait ? height * 0.2 : Math.max(94, height * 0.16);
    const bottom = portrait ? height * 0.75 : Math.min(height - 128, height * 0.76);
    const available = Math.max(240, bottom - top);
    const maximumScale = portrait ? 0.78 : 0.98;
    const scale = Math.max(0.56, Math.min(maximumScale, available / Math.max(300, this.contentSpanY + (portrait ? 250 : 190))));
    const baseY = (top + bottom) * 0.5 - height * 0.5 - this.contentCenterY * scale;
    return { scale, baseY };
  }

  // Offline export renderer: the engraved SVG is serialized once, rasterized
  // lazily into strip tiles, and each frame is composed on the supplied canvas.
  // Nothing is captured from the screen, so no tab-share permission is needed
  // and the page chrome can never leak into the video.
  async createOfflineRenderer({
    canvas, width, height, layout, playheadRatio, tempoMap, playbackMap,
    durationBeat, palette, brightMode, title, author, pedalStrength, signal,
  }) {
    const abortError = () => new DOMException('Rendering cancelled', 'AbortError');
    const throwIfAborted = () => {
      if (signal?.aborted) throw abortError();
    };
    throwIfAborted();
    if (!this.active) throw new Error('No engraved score is loaded');
    this.applyVoicePalette(palette, brightMode, true);
    this.clearHighlights();
    const svgElement = this.surface.querySelector('svg');
    if (!svgElement) throw new Error('The engraved score is not available');
    const viewBox = svgElement.getAttribute('viewBox')?.split(/\s+/).map(Number);
    const svgX = viewBox?.[0] || 0;
    const svgY = viewBox?.[1] || 0;
    const svgWidth = viewBox?.[2] || this.scoreWidth || 1;
    const svgHeight = viewBox?.[3] || this.surface.scrollHeight || 1;
    const markup = new XMLSerializer().serializeToString(svgElement);
    const innerMarkup = markup.replace(/^<svg[^>]*>|<\/svg>$/g, '');

    const { scale, baseY } = this.exportFraming(height, layout);
    const topY = height * 0.5 + baseY + this.cameraY;
    const layerAlpha = brightMode ? 0.9 : 0.86;
    const usesSeconds = this.highlightUsesSeconds;

    // Notehead boxes were measured during OSMD's one-time cursor pass. Reusing
    // those stable score coordinates avoids mutating or rereading the live DOM.
    const events = this.highlightEvents.map((event) => ({
      at: event.beat,
      notes: event.notes.map((active) => ({
        end: active.end,
        voiceIndex: active.voiceIndex ?? 0,
        clefRole: active.clefRole || (active.staffId > 1 ? 'bass' : 'treble'),
        shapes: (active.heads || []).map((box) => ({ box })),
      })),
    }));

    // The base engraving never changes during an export, so rasterize it into
    // fixed-width tiles once and reuse them. An LRU keeps repeats efficient while
    // bounding memory on very long scores.
    const tileWidth = 2048;
    const tileSourceWidth = tileWidth / scale;
    const tileHeight = Math.max(1, Math.ceil(svgHeight * scale));
    const tiles = new Map();
    const maxTiles = 12;
    const releaseTile = (tile) => {
      if (tile?.close) tile.close();
      else if (tile?.width) {
        tile.width = 1;
        tile.height = 1;
      }
    };
    // WebKit cannot consistently decode SVG blobs through createImageBitmap.
    // Loading into an Image and baking it into a canvas is equally reusable and
    // works in both the standalone page and the in-app browser.
    const rasterizeTile = (tileMarkup, tilePixelWidth) => new Promise((resolve, reject) => {
      throwIfAborted();
      const url = URL.createObjectURL(new Blob([tileMarkup], { type: 'image/svg+xml' }));
      const image = new Image();
      let finished = false;
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
        URL.revokeObjectURL(url);
      };
      const fail = (error) => {
        if (finished) return;
        finished = true;
        cleanup();
        image.src = '';
        reject(error);
      };
      const onAbort = () => fail(abortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      image.onload = () => {
        if (finished) return;
        try {
          const tileCanvas = document.createElement('canvas');
          tileCanvas.width = Math.max(1, Math.ceil(tilePixelWidth));
          tileCanvas.height = tileHeight;
          tileCanvas.getContext('2d').drawImage(image, 0, 0, tileCanvas.width, tileCanvas.height);
          finished = true;
          cleanup();
          resolve(tileCanvas);
        } catch (error) {
          fail(error);
        }
      };
      image.onerror = () => fail(new Error('The engraved score tile could not be rasterized'));
      image.src = url;
    });
    const tileFor = async (index) => {
      throwIfAborted();
      let tile = tiles.get(index);
      if (tile !== undefined) {
        tiles.delete(index);
        tiles.set(index, tile);
        return await tile;
      }
      const sourceX = svgX + index * tileSourceWidth;
      if (index < 0 || sourceX >= svgX + svgWidth) {
        tile = null;
      } else {
        const sourceWidth = Math.min(tileSourceWidth, svgX + svgWidth - sourceX);
        const tileMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(sourceWidth * scale)}" height="${tileHeight}" viewBox="${sourceX} ${svgY} ${sourceWidth} ${svgHeight}">${innerMarkup}</svg>`;
        tile = rasterizeTile(tileMarkup, sourceWidth * scale);
      }
      tiles.set(index, tile);
      const bitmap = await tile;
      throwIfAborted();
      while (tiles.size > maxTiles) {
        const [oldestIndex, oldest] = tiles.entries().next().value;
        if (oldestIndex === index) break;
        tiles.delete(oldestIndex);
        Promise.resolve(oldest).then(releaseTile, () => {});
      }
      return bitmap;
    };

    const rgb = (channels, alpha = 1) => `rgba(${channels[0]},${channels[1]},${channels[2]},${alpha})`;
    const portrait = layout === 'portrait';
    const context = canvas.getContext('2d');
    const makeLayer = () => {
      const layer = document.createElement('canvas');
      layer.width = width;
      layer.height = height;
      return layer;
    };
    // Background, metadata, and pedal gradients repeat unchanged for every
    // frame. Pre-composing them avoids thousands of identical gradient and text
    // operations during a long score export.
    const staticLayer = makeLayer();
    const staticContext = staticLayer.getContext('2d');
    staticContext.fillStyle = brightMode ? '#f1efe9' : '#08090b';
    staticContext.fillRect(0, 0, width, height);
    const wash = staticContext.createRadialGradient(width * 0.5, height * 0.48, 0, width * 0.5, height * 0.48, Math.max(width, height) * 0.58);
    wash.addColorStop(0, brightMode ? 'rgba(62,54,40,0.035)' : 'rgba(217,201,174,0.055)');
    wash.addColorStop(1, 'rgba(0,0,0,0)');
    staticContext.fillStyle = wash;
    staticContext.fillRect(0, 0, width, height);
    const headerLayer = makeLayer();
    const headerContext = headerLayer.getContext('2d');
    const titleSize = Math.round(Math.max(28, Math.min(portrait ? 54 : 42, width * 0.034)));
    const authorSize = Math.round(titleSize * 0.38);
    const headerY = portrait ? height * 0.065 : height * 0.07;
    const ink = brightMode ? [25, 27, 32] : [242, 238, 230];
    headerContext.textAlign = 'center';
    headerContext.textBaseline = 'middle';
    headerContext.fillStyle = rgb(ink, 0.54);
    headerContext.font = `600 ${authorSize}px "Avenir Next", "Helvetica Neue", sans-serif`;
    headerContext.fillText((author || '').toLocaleUpperCase(), width * 0.5, headerY);
    headerContext.fillStyle = rgb(ink, 0.9);
    headerContext.font = `400 ${titleSize}px "Iowan Old Style", Baskerville, serif`;
    headerContext.fillText(title || '', width * 0.5, headerY + titleSize * 0.9, width * 0.82);

    const pedalLayer = makeLayer();
    const pedalContext = pedalLayer.getContext('2d');
    const edge = pedalContext.createLinearGradient(0, 0, width, 0);
    edge.addColorStop(0, rgb(palette.treble, 0.24));
    edge.addColorStop(0.14, rgb(palette.treble, 0));
    edge.addColorStop(0.86, rgb(palette.bass, 0));
    edge.addColorStop(1, rgb(palette.bass, 0.24));
    pedalContext.fillStyle = edge;
    pedalContext.fillRect(0, 0, width, height);
    const vertical = pedalContext.createLinearGradient(0, 0, 0, height);
    vertical.addColorStop(0, rgb(palette.treble, 0.22));
    vertical.addColorStop(0.13, rgb(palette.treble, 0));
    vertical.addColorStop(0.85, rgb(palette.bass, 0));
    vertical.addColorStop(1, rgb(palette.bass, 0.27));
    pedalContext.fillStyle = vertical;
    pedalContext.fillRect(0, 0, width, height);
    const floor = pedalContext.createRadialGradient(width * 0.5, height * 1.12, 0, width * 0.5, height * 1.12, Math.max(width, height) * 0.7);
    floor.addColorStop(0, rgb(palette.bass, 0.2));
    floor.addColorStop(0.42, rgb(palette.treble, 0.06));
    floor.addColorStop(1, rgb(palette.treble, 0));
    pedalContext.fillStyle = floor;
    pedalContext.fillRect(0, 0, width, height);
    let cursor = 0;
    let lastClock = -Infinity;
    let aura = 0;
    const active = new Set();

    const paint = async (sourceTime, pedalDown) => {
      throwIfAborted();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.drawImage(staticLayer, 0, 0);

      const beat = playbackSecondsToBeat(sourceTime, playbackMap, tempoMap);
      const horizontalScale = scale * this.densityScaleAtBeat(beat);
      const horizontalRatio = horizontalScale / scale;
      let localX = this.xAtBeat(beat);
      if (!Number.isFinite(localX)) {
        const margin = Math.min(110, svgWidth * 0.01);
        const progress = Math.max(0, Math.min(1, durationBeat ? beat / durationBeat : 0));
        localX = margin + (svgWidth - margin * 2) * progress;
      }
      const offsetX = width * playheadRatio - localX * horizontalScale;

      context.globalAlpha = layerAlpha;
      const firstTile = Math.floor(((-offsetX / horizontalScale) - svgX) / tileSourceWidth);
      const lastTile = Math.floor((((width - offsetX) / horizontalScale) - svgX) / tileSourceWidth);
      for (let index = Math.max(0, firstTile); index <= lastTile; index++) {
        const tile = await tileFor(index);
        throwIfAborted();
        if (!tile) continue;
        context.save();
        if (!brightMode) context.filter = 'invert(1)';
        context.drawImage(
          tile,
          offsetX + (svgX + index * tileSourceWidth) * horizontalScale,
          topY,
          tile.width * horizontalRatio,
          tile.height,
        );
        context.restore();
      }
      // Warm the next strip while the encoder handles the current frame.
      if (lastTile + 1 < Math.ceil(svgWidth / tileSourceWidth)) tileFor(lastTile + 1).catch(() => {});

      const clock = usesSeconds ? sourceTime : beat;
      if (clock + 1e-6 < lastClock) {
        cursor = 0;
        active.clear();
      }
      lastClock = clock;
      while (cursor < events.length && events[cursor].at <= clock + 0.001) {
        for (const note of events[cursor].notes) if (note.end > clock - 0.001) active.add(note);
        cursor++;
      }
      context.translate(offsetX, topY);
      context.scale(horizontalScale, scale);
      for (const note of active) {
        if (note.end <= clock) {
          active.delete(note);
          continue;
        }
        const channels = this.colorMode === 'clef'
          ? (note.clefRole === 'bass' ? palette.bass : palette.treble)
          : voiceColorFor(palette, note.voiceIndex);
        const color = rgb(channels);
        context.fillStyle = color;
        context.shadowColor = color;
        context.shadowBlur = 9 * scale;
        for (const shape of note.shapes) {
          if (shape.path) {
            // Filled twice so the shadow builds the same double glow as the
            // DOM view's pair of drop-shadow filters.
            context.fill(shape.path);
            context.fill(shape.path);
          } else if (shape.box) {
            context.beginPath();
            context.ellipse(
              shape.box.x + shape.box.width * 0.5, shape.box.y + shape.box.height * 0.5,
              shape.box.width * 0.5, shape.box.height * 0.5, 0, 0, Math.PI * 2,
            );
            context.fill();
          }
        }
      }
      context.shadowBlur = 0;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;

      // Sustain pedal atmosphere, following the DOM aura's 520 ms ease.
      aura += ((pedalDown ? 1 : 0) - aura) * 0.14;
      if (aura > 0.004) {
        context.save();
        context.globalCompositeOperation = brightMode ? 'multiply' : 'screen';
        context.globalAlpha = aura * Math.min(1, (brightMode ? 0.54 : 0.72) * (pedalStrength ?? 1));
        context.drawImage(pedalLayer, 0, 0);
        context.restore();
      }
      context.drawImage(headerLayer, 0, 0);
      throwIfAborted();
      return canvas;
    };

    return {
      paint,
      stop: async () => {
        const settled = await Promise.allSettled([...tiles.values()].map((tile) => Promise.resolve(tile)));
        for (const result of settled) if (result.status === 'fulfilled') releaseTile(result.value);
        tiles.clear();
        staticLayer.width = 1;
        headerLayer.width = 1;
        pedalLayer.width = 1;
      },
    };
  }

  sync(seconds, tempoMap, playbackMap, playheadRatio, durationBeat, palette, brightMode, playing) {
    if (!this.active || !this.visible || !tempoMap?.length || !durationBeat) return;
    const beat = playbackSecondsToBeat(seconds, playbackMap, tempoMap);
    const densityTarget = this.densityScaleAtBeat(beat);
    if (playing && this.lastSeconds >= 0) {
      const elapsed = clampEngraving(Math.abs(seconds - this.lastSeconds), 1 / 240, 0.12);
      const response = 1 - Math.exp(-elapsed * 7.5);
      this.densityScale += (densityTarget - this.densityScale) * response;
    } else {
      this.densityScale = densityTarget;
    }
    const viewportRect = this.viewport.getBoundingClientRect();
    this.syncHighlights(this.highlightUsesSeconds ? seconds : beat, palette, brightMode, playing);
    const focusX = viewportRect.width * playheadRatio;
    let localX = this.xAtBeat(beat);
    if (!Number.isFinite(localX)) {
      const margin = Math.min(110, this.scoreWidth * 0.01);
      const progress = Math.max(0, Math.min(1, beat / durationBeat));
      localX = margin + (this.scoreWidth - margin * 2) * progress;
    }
    // Beat and engraved position are both continuous, so this direct mapping
    // changes speed naturally without the delayed catch-up of a reactive camera.
    this.offsetX = focusX - localX * this.horizontalScale;
    this.applyTransform();
    this.lastSeconds = seconds;
    this.lastWhole = beat / 4;
  }
}
