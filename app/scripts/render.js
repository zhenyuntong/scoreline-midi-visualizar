// Curved grand-staff renderer. Time runs left to right through a centered pair
// of clefs, which act as the fixed playhead.

const STEP_OF_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

const MIDDLE_C = 28; // diatonic index of C4
const TREBLE_LINES = [30, 32, 34, 36, 38]; // E4 G4 B4 D5 F5
const BASS_LINES = [18, 20, 22, 24, 26]; // G2 B2 D3 F3 A3

// The lines the two clefs actually name: G4 for treble, F3 for bass.
const G_LINE = 32;
const F_LINE = 24;

// Match CSS cubic-bezier(.25, .35, .2, 1) in canvas motion. Solving the
// curve's x axis first makes the supplied value real elapsed-time progress,
// rather than treating the Bézier parameter itself as time.
const MOTION_EASE = (progress) => {
  const value = Math.max(0, Math.min(1, progress));
  const sample = (time, first, second) => {
    const inverse = 1 - time;
    return 3 * inverse * inverse * time * first + 3 * inverse * time * time * second + time * time * time;
  };
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 8; iteration++) {
    const middle = (low + high) * 0.5;
    if (sample(middle, 0.25, 0.2) < value) low = middle;
    else high = middle;
  }
  return sample((low + high) * 0.5, 0.35, 1);
};

const makeScorePalette = (voiceColor1, voiceColor2, voiceColor3) => ({
  // treble/bass remain as compatibility aliases for MIDI view, pedal aura,
  // and the two-dot palette UI. Score view consumes the voice colors below.
  treble: voiceColor1,
  bass: voiceColor2,
  voiceColor1,
  voiceColor2,
  voiceColor3,
  voiceColors: [voiceColor1, voiceColor2, voiceColor3],
});

const NOTE_PALETTES = {
  duet: {
    dark: makeScorePalette([154, 211, 255], [255, 170, 74], [191, 148, 245]),
    bright: makeScorePalette([34, 91, 148], [171, 78, 18], [107, 61, 139]),
  },
  signal: {
    dark: makeScorePalette([255, 218, 64], [62, 145, 255], [242, 102, 92]),
    bright: makeScorePalette([139, 104, 0], [25, 78, 166], [164, 43, 37]),
  },
  crimson: {
    dark: makeScorePalette([249, 78, 96], [112, 226, 246], [244, 190, 66]),
    bright: makeScorePalette([160, 25, 43], [15, 107, 130], [143, 95, 0]),
  },
  marine: {
    dark: makeScorePalette([58, 148, 255], [255, 145, 55], [104, 221, 184]),
    bright: makeScorePalette([25, 76, 160], [174, 72, 8], [18, 111, 82]),
  },
  orchid: {
    dark: makeScorePalette([204, 154, 255], [96, 232, 172], [244, 180, 88]),
    bright: makeScorePalette([105, 61, 158], [28, 125, 79], [151, 87, 12]),
  },
  ember: {
    dark: makeScorePalette([255, 125, 158], [255, 205, 82], [109, 205, 231]),
    bright: makeScorePalette([166, 42, 70], [151, 96, 8], [25, 103, 128]),
  },
  mono: {
    dark: makeScorePalette([236, 239, 244], [137, 151, 174], [174, 191, 222]),
    bright: makeScorePalette([25, 28, 34], [98, 106, 119], [67, 78, 98]),
  },
  nocturne: {
    dark: makeScorePalette([65, 220, 238], [255, 117, 102], [190, 148, 240]),
    bright: makeScorePalette([0, 112, 132], [187, 55, 38], [103, 66, 147]),
  },
  forest: {
    dark: makeScorePalette([144, 220, 126], [225, 169, 86], [119, 190, 219]),
    bright: makeScorePalette([48, 119, 65], [143, 87, 20], [38, 92, 126]),
  },
  ultraviolet: {
    dark: makeScorePalette([134, 122, 255], [248, 101, 211], [100, 208, 194]),
    bright: makeScorePalette([64, 54, 177], [169, 42, 128], [15, 105, 94]),
  },
  porcelain: {
    dark: makeScorePalette([205, 230, 238], [159, 190, 207], [216, 174, 192]),
    bright: makeScorePalette([38, 65, 77], [104, 69, 61], [113, 58, 82]),
  },
  verdigris: {
    dark: makeScorePalette([80, 211, 174], [231, 176, 87], [156, 148, 226]),
    bright: makeScorePalette([17, 112, 88], [142, 85, 8], [74, 61, 139]),
  },
  lagoon: {
    dark: makeScorePalette([56, 221, 190], [74, 145, 255], [213, 139, 211]),
    bright: makeScorePalette([0, 111, 90], [37, 83, 159], [124, 46, 122]),
  },
  solstice: {
    dark: makeScorePalette([255, 173, 60], [239, 77, 102], [99, 188, 219]),
    bright: makeScorePalette([173, 91, 0], [171, 36, 56], [31, 99, 130]),
  },
  sakura: {
    dark: makeScorePalette([255, 143, 195], [172, 147, 255], [112, 200, 183]),
    bright: makeScorePalette([174, 48, 103], [89, 67, 162], [28, 116, 95]),
  },
  aurora: {
    dark: makeScorePalette([72, 220, 250], [196, 116, 255], [244, 164, 123]),
    bright: makeScorePalette([15, 111, 142], [113, 54, 160], [150, 75, 38]),
  },
  cobalt: {
    dark: makeScorePalette([73, 132, 250], [245, 225, 159], [218, 143, 180]),
    bright: makeScorePalette([32, 74, 167], [132, 91, 22], [132, 48, 83]),
  },
  lime: {
    dark: makeScorePalette([180, 231, 67], [166, 112, 255], [255, 126, 107]),
    bright: makeScorePalette([79, 118, 4], [89, 49, 162], [166, 49, 35]),
  },
};

const rgbToVoiceHsl = ([red, green, blue]) => {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const lightness = (maximum + minimum) * 0.5;
  const delta = maximum - minimum;
  if (!delta) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue = maximum === r ? ((g - b) / delta) % 6 : maximum === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  return [hue, saturation, lightness];
};

const voiceHslToRgb = ([hue, saturation, lightness]) => {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = hue / 60;
  const second = chroma * (1 - Math.abs(sector % 2 - 1));
  const [r, g, b] = sector < 1 ? [chroma, second, 0]
    : sector < 2 ? [second, chroma, 0]
      : sector < 3 ? [0, chroma, second]
        : sector < 4 ? [0, second, chroma]
          : sector < 5 ? [second, 0, chroma] : [chroma, 0, second];
  const offset = lightness - chroma * 0.5;
  return [r, g, b].map((channel) => Math.round((channel + offset) * 255));
};

export function voiceColorFor(palette, voiceIndex = 0) {
  const index = Math.max(0, Math.floor(Number.isFinite(voiceIndex) ? voiceIndex : 0));
  const colors = palette?.voiceColors || [palette?.treble, palette?.bass, palette?.voiceColor3].filter(Boolean);
  if (colors[index]) return colors[index];
  const base = colors[2] || colors[0] || [128, 128, 128];
  const [hue, saturation, lightness] = rgbToVoiceHsl(base);
  const darkSurfacePalette = (colors.flat().reduce((sum, channel) => sum + channel, 0) / Math.max(1, colors.length * 3)) > 135;
  const variant = index - 2;
  return voiceHslToRgb([
    (hue + variant * 47) % 360,
    Math.max(0.42, Math.min(0.76, saturation * 0.9 + 0.08)),
    Math.max(darkSurfacePalette ? 0.56 : 0.3, Math.min(darkSurfacePalette ? 0.76 : 0.48, lightness + (variant % 2 ? -0.045 : 0.035))),
  ]);
}

const rgba = (rgb, alpha) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;

export function diatonicOf(midi) {
  const pc = midi % 12;
  const octave = Math.floor(midi / 12) - 1;
  return octave * 7 + STEP_OF_PC[pc];
}

export class ScoreRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = 0;
    this.h = 0;
    this.notes = [];
    this.maxNoteDuration = 0;
    this.historyCutoff = 0;
    this.frameRegions = [];
    this.scoreLowest = 16;
    this.scoreHighest = 40;
    this.activeFrameRegion = -1;
    this.outputSize = null;
    this.exporting = false;
    this.exportLayout = 'landscape';
    this.offlineRendering = false;
    this.offlineTime = 0;
    this.metadata = { title: '', author: '' };
    this.pedalMix = 0;
    this.pedalTarget = 0;
    this.pedalAmount = 1.5;

    // Settings
    this.windowSec = 4.5;
    this.playheadRatio = 0.5;
    this.fullStaff = true;
    this.showClefs = true;
    this.playheadBrush = 'clefs';
    this.noteScale = 1;
    this.playedEnlarge = 1.35;
    this.glowAmount = 0.85;
    this.fadeSec = 2.8;
    this.spread = 0.75; // extra separation between the staves, in steps
    this.curveAmount = 0;
    this.flowMode = 'horizontal';
    this.zoom = 1;
    this.autoFrame = true;
    this.frameZoom = 0.86;
    this.frameTargetZoom = 0.86;
    this.frameCamera = 0;
    this.frameTargetCamera = 0;
    this.frameMotion = {
      startedAt: performance.now() / 1000,
      duration: 0,
      fromZoom: 0.86,
      toZoom: 0.86,
      fromCamera: 0,
      toCamera: 0,
    };
    this.paletteName = 'mono';
    this.brightMode = true;
    this.playing = false;
    this.cameraY = 0;
    this.xmlMode = false;
    this.clefMix = 1;
    this.clefTarget = 1;
    this.ribbonEnergy = 0;
    this.lastVisualTime = performance.now() / 1000;
    this.introStart = performance.now() / 1000;
    this.introDuration = 2.4;

    this.resize();
  }

  setNotes(notes) {
    this.notes = notes;
    this.maxNoteDuration = notes.reduce((max, note) => Math.max(max, (note.visualEnd ?? note.end) - note.start), 0);
    this.scoreLowest = 16;
    this.scoreHighest = 40;
    for (const note of notes) {
      const position = diatonicOf(note.midi);
      if (!Number.isFinite(position)) continue;
      this.scoreLowest = Math.min(this.scoreLowest, position);
      this.scoreHighest = Math.max(this.scoreHighest, position);
    }
    this.buildFrameRegions();
    this.activeFrameRegion = -1;
    this.historyCutoff = 0;
  }

  startEntry() {
    this.introStart = performance.now() / 1000;
    this.lastVisualTime = this.introStart;
  }

  buildFrameRegions() {
    const notes = this.notes;
    if (!notes.length) {
      this.frameRegions = [];
      return;
    }

    const padding = 1.75;
    const duration = notes.reduce((maximum, note) => Math.max(maximum, note.visualEnd ?? note.end, note.start), 0);
    const boundaries = [0];
    let regionStart = 0;

    // Prefer musical breathing points near a ten-second target. Regions can
    // stretch between seven and thirteen seconds, so the camera changes near
    // rests instead of at arbitrary clock boundaries.
    while (duration - regionStart > 13) {
      const ideal = regionStart + 10;
      const searchStart = regionStart + 7;
      const searchEnd = Math.min(duration, regionStart + 13);
      let boundary = ideal;
      let bestGap = 0;
      let bestScore = -Infinity;
      for (let index = 1; index < notes.length; index++) {
        const onset = notes[index].start;
        if (onset < searchStart) continue;
        if (onset > searchEnd) break;
        const previousOnset = notes[index - 1].start;
        const gap = onset - previousOnset;
        const candidate = (onset + previousOnset) * 0.5;
        const score = gap - Math.abs(candidate - ideal) * 0.025;
        if (score > bestScore) {
          bestScore = score;
          bestGap = gap;
          boundary = candidate;
        }
      }
      if (bestGap < 0.42) boundary = ideal;
      boundary = Math.max(regionStart + 7, Math.min(regionStart + 13, boundary));
      boundaries.push(boundary);
      regionStart = boundary;
    }
    boundaries.push(Math.max(regionStart, duration));

    const regions = [];
    let firstCandidate = 0;

    for (let regionIndex = 0; regionIndex < boundaries.length - 1; regionIndex++) {
      const start = boundaries[regionIndex];
      const end = boundaries[regionIndex + 1];
      const scanStart = start - padding;
      const scanEnd = end + padding;
      while (firstCandidate < notes.length && (notes[firstCandidate].visualEnd ?? notes[firstCandidate].end) < scanStart) {
        firstCandidate++;
      }

      let lowest = Infinity;
      let highest = -Infinity;
      for (let noteIndex = firstCandidate; noteIndex < notes.length; noteIndex++) {
        const note = notes[noteIndex];
        if (note.start > scanEnd) break;
        if ((note.visualEnd ?? note.end) < scanStart) continue;
        const position = diatonicOf(note.midi);
        lowest = Math.min(lowest, position);
        highest = Math.max(highest, position);
      }

      if (!Number.isFinite(lowest)) {
        const previous = regions.at(-1);
        lowest = previous?.lowest ?? 16;
        highest = previous?.highest ?? 40;
      }
      lowest = Math.min(lowest, 16);
      highest = Math.max(highest, 40);

      const previous = regions.at(-1);
      // Reuse the preceding composition when a new region differs by no more
      // than two staff steps. Small register fluctuations should not breathe.
      if (previous && Math.abs(previous.lowest - lowest) <= 2 && Math.abs(previous.highest - highest) <= 2) {
        previous.end = end;
        previous.lowest = Math.min(previous.lowest, lowest);
        previous.highest = Math.max(previous.highest, highest);
        continue;
      }
      regions.push({ start, end, lowest, highest });
    }
    this.frameRegions = regions;
  }

  jumpTo(time) {
    // A seek has no visual history. Let the trail rebuild from notes that
    // actually begin after the destination instead of materialising the
    // previous few seconds as a dense wall of dots.
    this.historyCutoff = Math.max(0, time);
    this.activeFrameRegion = -1;
  }

  setAutoFrame(enabled) {
    this.autoFrame = enabled;
    if (!enabled) {
      this.frameTargetZoom = this.zoom;
      this.frameTargetCamera = 0;
    }
  }

  setOutputSize(size = null) {
    this.outputSize = size;
    this.resize();
  }

  setMetadata(title, author) {
    this.metadata = { title: title || '', author: author || '' };
  }

  setPedal(down) {
    this.pedalTarget = down ? 1 : 0;
  }

  settleFrame(now = 0) {
    this.updateAutoFrame(now);
    this.frameZoom = this.frameTargetZoom;
    this.frameCamera = this.frameTargetCamera;
    this.frameMotion = {
      startedAt: performance.now() / 1000,
      duration: 0,
      fromZoom: this.frameZoom,
      toZoom: this.frameZoom,
      fromCamera: this.frameCamera,
      toCamera: this.frameCamera,
    };
    this.updateGeometry();
  }

  resize() {
    const { canvas } = this;
    const rect = canvas.getBoundingClientRect();
    const scale = this.outputSize ? 1 : this.dpr;
    this.w = this.outputSize?.width || rect.width;
    this.h = this.outputSize?.height || rect.height;
    canvas.width = Math.round(this.w * scale);
    canvas.height = Math.round(this.h * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);

    const maximumStep = this.outputSize ? 46 : 32;
    this.baseStep = Math.max(6, Math.min(maximumStep, this.h * 0.026));
    // Start on the true vertical center. Auto framing may move later passages,
    // but a newly opened piece should never arrive already leaning upward.
    this.midY = this.h * 0.5;
    this.updateGeometry();
  }

  staffSafeBand() {
    const top = this.outputSize ? this.h * 0.12 : Math.max(104, this.h * 0.155);
    const bottom = this.outputSize ? this.h * 0.86 : Math.min(this.h - 150, this.h * 0.775);
    return { top, bottom: Math.max(top + 110, bottom) };
  }

  boundedStepForScale(scale) {
    const styleMaximum = this.exporting ? (this.exportLayout === 'portrait' ? 22 : 27) : 28;
    const requested = this.baseStep * scale;
    const { top, bottom } = this.staffSafeBand();
    const curve = this.h * (this.flowMode === 'mirrored' ? 0.085 : 0.15) * this.curveAmount;
    const topCurve = this.flowMode === 'mirrored' ? curve : 0;
    const halfSteps = 10 + this.spread;
    const upperRoom = this.midY - top - topCurve;
    const lowerRoom = bottom - this.midY - curve;
    const boundaryMaximum = Math.max(4.5, Math.min(upperRoom, lowerRoom) / Math.max(1, halfSteps));
    return Math.max(4.5, Math.min(styleMaximum, boundaryMaximum, requested));
  }

  updateGeometry() {
    const scale = this.autoFrame ? this.frameZoom : this.zoom;
    this.step = this.boundedStepForScale(scale);
    const safeBand = this.staffSafeBand();
    this.staffSafeTop = safeBand.top;
    this.staffSafeBottom = safeBand.bottom;
  }

  advanceFrameMotion(wallTime) {
    const motion = this.frameMotion;
    if (!motion.duration) return;
    const progress = Math.max(0, Math.min(1, (wallTime - motion.startedAt) / motion.duration));
    const eased = MOTION_EASE(progress);
    this.frameZoom = motion.fromZoom + (motion.toZoom - motion.fromZoom) * eased;
    this.frameCamera = motion.fromCamera + (motion.toCamera - motion.fromCamera) * eased;
    if (progress >= 1) {
      this.frameZoom = motion.toZoom;
      this.frameCamera = motion.toCamera;
      motion.duration = 0;
    }
  }

  beginFrameMotion(wallTime, zoom, camera) {
    const zoomTravel = Math.abs(zoom - this.frameZoom) / 0.28;
    const cameraTravel = Math.abs(camera - this.frameCamera) / Math.max(90, this.h * 0.15);
    const travel = Math.max(zoomTravel, cameraTravel);
    this.frameMotion = {
      startedAt: wallTime,
      // Large register changes receive more time, while small reframes remain
      // responsive. Every transition follows the same continuous Bézier arc.
      duration: Math.max(1.05, Math.min(1.75, 1.05 + travel * 0.28)),
      fromZoom: this.frameZoom,
      toZoom: zoom,
      fromCamera: this.frameCamera,
      toCamera: camera,
    };
  }

  updateAutoFrame(now) {
    const wallTime = this.offlineRendering ? this.offlineTime : performance.now() / 1000;
    this.advanceFrameMotion(wallTime);

    if (this.autoFrame && this.frameRegions.length) {
      let regionIndex = 0;
      let low = 0;
      let high = this.frameRegions.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (this.frameRegions[middle].start <= now) low = middle + 1;
        else high = middle;
      }
      regionIndex = Math.max(0, Math.min(this.frameRegions.length - 1, low - 1));
      const region = this.frameRegions[regionIndex];
      // At rest, frame from the complete imported pitch range so every score
      // receives its own stable default center. Once playback begins, local
      // passage bounds take over through the existing eased camera motion.
      const useWholeScore = !this.playing && now <= 0.05;
      const lowest = useWholeScore ? this.scoreLowest : region.lowest;
      const highest = useWholeScore ? this.scoreHighest : region.highest;
      this.activeFrameRegion = regionIndex;
      const portraitExport = this.exporting && this.exportLayout === 'portrait';
      const safeBand = this.staffSafeBand();
      const top = portraitExport ? this.h * 0.17 : (this.exporting ? this.h * 0.13 : safeBand.top);
      // Curved staves descend toward the screen edges, so reserve enough
      // lower space for that arc as well as the transport.
      const bottom = portraitExport ? this.h * 0.71 : (this.exporting ? Math.min(this.h - 95, this.h * 0.76) : safeBand.bottom);
      const range = Math.max(1, highest - lowest + this.spread * 2 + 4);
      const maximumZoom = this.exporting ? (portraitExport ? 0.84 : 1.08) : 1.32;
      this.frameTargetZoom = Math.max(0.46, Math.min(maximumZoom, (bottom - top) / (this.baseStep * range)));

      const targetStep = this.boundedStepForScale(this.frameTargetZoom);
      const positionAt = (diatonic) => {
        const base = this.midY - (diatonic - MIDDLE_C) * targetStep;
        const gap = targetStep * this.spread;
        return diatonic > MIDDLE_C ? base - gap : diatonic < MIDDLE_C ? base + gap : base;
      };
      const passageCenter = (positionAt(highest) + positionAt(lowest)) * 0.5;
      const desiredCenter = useWholeScore ? this.h * 0.5 : (top + bottom) * 0.5;
      this.frameTargetCamera = Math.max(-this.h * 0.2, Math.min(this.h * 0.2, desiredCenter - passageCenter));
    } else {
      this.activeFrameRegion = -1;
      this.frameTargetZoom = this.zoom;
      this.frameTargetCamera = 0;
    }

    const motion = this.frameMotion;
    const targetMoved = Math.abs(this.frameTargetZoom - motion.toZoom) > 0.015
      || Math.abs(this.frameTargetCamera - motion.toCamera) > 3;
    if (targetMoved) this.beginFrameMotion(wallTime, this.frameTargetZoom, this.frameTargetCamera);
    else if (!motion.duration) {
      // Ignore sub-pixel register churn once a transition has settled. Without
      // coalescing it, an inaudible target difference could keep repainting.
      this.frameTargetZoom = motion.toZoom;
      this.frameTargetCamera = motion.toCamera;
    }
    this.advanceFrameMotion(wallTime);
    this.updateGeometry();
  }

  // Middle C stays put; everything above and below is pushed apart so the two
  // halves of the grand staff read as separate systems.
  yOf(diatonic) {
    const base = this.midY - (diatonic - MIDDLE_C) * this.step;
    const gap = this.step * this.spread;
    const separated = diatonic > MIDDLE_C ? base - gap : diatonic < MIDDLE_C ? base + gap : base;
    return separated + this.cameraY + (this.autoFrame ? this.frameCamera : 0) - (this.xmlMode ? this.h * 0.18 : 0);
  }

  // Every staff position follows the same shallow parabola. Its apex is the
  // playhead, so notes and clefs stay mathematically attached to their lines.
  curveDrop(x) {
    const reach = Math.max(this.playheadX, this.w - this.playheadX, 1);
    const normalized = (x - this.playheadX) / reach;
    const depth = this.flowMode === 'mirrored' ? 0.085 : 0.15;
    return this.h * depth * this.curveAmount * normalized * normalized;
  }

  curveOffset(diatonic, x, staffRole = null) {
    const amount = this.curveDrop(x);
    if (this.flowMode !== 'mirrored') return amount;
    if (staffRole === 'treble') return -amount;
    if (staffRole === 'bass') return amount;
    if (diatonic > MIDDLE_C) return -amount;
    if (diatonic < MIDDLE_C) return amount;
    return 0;
  }

  yAt(diatonic, x, staffRole = null) {
    return this.yOf(diatonic) + this.curveOffset(diatonic, x, staffRole);
  }

  get playheadX() {
    return this.w * this.playheadRatio;
  }

  get pxPerSec() {
    return (this.w - this.playheadX) / this.windowSec;
  }

  get palette() {
    const palette = NOTE_PALETTES[this.paletteName] || NOTE_PALETTES.mono;
    return this.brightMode ? palette.bright : palette.dark;
  }

  colorFor(diatonic, staffRole = null) {
    if (staffRole === 'treble') return this.palette.treble;
    if (staffRole === 'bass') return this.palette.bass;
    return diatonic >= MIDDLE_C ? this.palette.treble : this.palette.bass;
  }

  draw(now) {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    const wallTime = this.offlineRendering ? this.offlineTime : performance.now() / 1000;
    const delta = Math.min(0.05, Math.max(0, wallTime - this.lastVisualTime));
    this.lastVisualTime = wallTime;
    this.updateAutoFrame(now);
    const pedalSpeed = this.pedalTarget > this.pedalMix ? 2.8 : 1.8;
    this.pedalMix += (this.pedalTarget - this.pedalMix) * Math.min(1, delta * pedalSpeed);
    if (Math.abs(this.pedalTarget - this.pedalMix) < 0.002) this.pedalMix = this.pedalTarget;
    this.clefMix += (this.clefTarget - this.clefMix) * Math.min(1, delta * 8.5);
    if (Math.abs(this.clefTarget - this.clefMix) < 0.002) this.clefMix = this.clefTarget;
    const intro = this.exporting ? 1 : Math.min(1, Math.max(0, (wallTime - this.introStart) / this.introDuration));

    this.drawVignette();
    // MusicXML owns the visual surface completely. Its noteheads are coloured
    // inside the engraving layer instead of duplicating MIDI dots and clefs.
    if (this.xmlMode) return;
    this.drawFocus();
    this.drawStaves(intro);
    const pulses = this.clefPulses(now);
    if (!this.playing) this.ribbonEnergy = 0;
    else {
      const ribbonResponse = pulses.energy > this.ribbonEnergy ? 12 : 3.2;
      this.ribbonEnergy += (pulses.energy - this.ribbonEnergy) * Math.min(1, delta * ribbonResponse);
    }
    pulses.ribbonEnergy = this.ribbonEnergy;
    const markerAmount = this.clefMix * Math.max(0, (intro - 0.38) / 0.62);
    if (markerAmount > 0.002) {
      if (this.playheadBrush === 'line') this.drawPlayheadLine(pulses, markerAmount, intro, wallTime);
      else if (this.playheadBrush === 'ribbon') this.drawPlayheadRibbon(pulses, markerAmount, wallTime);
      else this.drawClefs(pulses, markerAmount);
    }
    this.drawNotes(now, intro);
    this.drawPedalAura();
    if (this.exporting) this.drawMetadata();
  }

  isAnimating() {
    const intro = (performance.now() / 1000 - this.introStart) / this.introDuration;
    return intro < 1
      || Math.abs(this.clefTarget - this.clefMix) > 0.002
      || Math.abs(this.pedalTarget - this.pedalMix) > 0.002
      || this.frameMotion.duration > 0
      || Math.abs(this.frameZoom - this.frameTargetZoom) > 0.0005
      || Math.abs(this.frameCamera - this.frameTargetCamera) > 0.05;
  }

  setClefsVisible(visible) {
    this.showClefs = visible;
    this.clefTarget = visible ? 1 : 0;
  }

  setPlayheadBrush(style) {
    this.playheadBrush = ['clefs', 'line', 'ribbon'].includes(style) ? style : 'clefs';
  }

  drawVignette() {
    const { ctx, w, h } = this;
    if (this.xmlMode) return;
    ctx.fillStyle = this.brightMode ? '#f1efe9' : '#08090b';
    ctx.fillRect(0, 0, w, h);

    const wash = ctx.createRadialGradient(w * 0.48, h * 0.43, 0, w * 0.48, h * 0.43, Math.max(w, h) * 0.67);
    if (this.brightMode) {
      wash.addColorStop(0, 'rgba(255,255,255,0.48)');
      wash.addColorStop(0.58, 'rgba(214,207,194,0.1)');
      wash.addColorStop(1, 'rgba(241,239,233,0)');
    } else {
      wash.addColorStop(0, 'rgba(217,201,174,0.055)');
      wash.addColorStop(0.52, 'rgba(158,164,174,0.016)');
      wash.addColorStop(1, 'rgba(8,9,11,0)');
    }
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);

    const floor = ctx.createLinearGradient(0, 0, 0, h);
    floor.addColorStop(0, this.brightMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.05)');
    floor.addColorStop(0.58, 'rgba(0,0,0,0)');
    floor.addColorStop(1, this.brightMode ? 'rgba(106,92,69,0.06)' : 'rgba(0,0,0,0.24)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, w, h);
  }

  drawPedalAura() {
    if (this.pedalMix <= 0.002 || this.xmlMode) return;
    const { ctx, w, h } = this;
    const breathTime = this.offlineRendering ? this.offlineTime : performance.now() / 1000;
    const breath = 0.9 + Math.sin(breathTime * 1.85) * 0.1;
    const strength = this.pedalMix * this.pedalAmount * breath * (this.brightMode ? 0.16 : 0.22);
    ctx.save();
    ctx.globalCompositeOperation = this.brightMode ? 'multiply' : 'screen';

    const edge = ctx.createLinearGradient(0, 0, w, 0);
    edge.addColorStop(0, rgba(this.palette.treble, strength));
    edge.addColorStop(0.13, rgba(this.palette.treble, 0));
    edge.addColorStop(0.87, rgba(this.palette.bass, 0));
    edge.addColorStop(1, rgba(this.palette.bass, strength));
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);

    const verticalEdge = ctx.createLinearGradient(0, 0, 0, h);
    verticalEdge.addColorStop(0, rgba(this.palette.treble, strength * 0.88));
    verticalEdge.addColorStop(0.12, rgba(this.palette.treble, 0));
    verticalEdge.addColorStop(0.86, rgba(this.palette.bass, 0));
    verticalEdge.addColorStop(1, rgba(this.palette.bass, strength));
    ctx.fillStyle = verticalEdge;
    ctx.fillRect(0, 0, w, h);

    const floor = ctx.createRadialGradient(w * 0.5, h * 1.08, 0, w * 0.5, h * 1.08, Math.max(w, h) * 0.72);
    floor.addColorStop(0, rgba(this.palette.bass, strength * 0.95));
    floor.addColorStop(0.38, rgba(this.palette.treble, strength * 0.34));
    floor.addColorStop(1, rgba(this.palette.treble, 0));
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  drawMetadata() {
    const { ctx, w, h } = this;
    const portrait = this.exportLayout === 'portrait';
    const titleSize = Math.round(Math.max(28, Math.min(portrait ? 54 : 42, w * 0.034)));
    const authorSize = Math.round(titleSize * 0.38);
    const y = portrait ? h * 0.065 : h * 0.07;
    const ink = this.brightMode ? [25, 27, 32] : [242, 238, 230];
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = rgba(ink, 0.54);
    ctx.font = `600 ${authorSize}px "Avenir Next", "Helvetica Neue", sans-serif`;
    ctx.fillText(this.metadata.author.toLocaleUpperCase(), w * 0.5, y);
    ctx.fillStyle = rgba(ink, 0.9);
    ctx.font = `400 ${titleSize}px "Iowan Old Style", Baskerville, serif`;
    ctx.fillText(this.metadata.title, w * 0.5, y + titleSize * 0.9, w * 0.82);
    ctx.restore();
  }

  line(d, peak, intro = 1) {
    const { ctx, w } = this;
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    const lineRgb = this.brightMode ? [43, 46, 52] : [242, 238, 230];
    grad.addColorStop(0, rgba(lineRgb, peak * 0.16));
    grad.addColorStop(this.playheadRatio, rgba(lineRgb, peak));
    grad.addColorStop(1, rgba(lineRgb, peak * 0.34));
    ctx.strokeStyle = grad;
    ctx.beginPath();
    const reach = Math.max(this.playheadX, w - this.playheadX);
    const start = Math.max(0, this.playheadX - reach * intro);
    const end = Math.min(w, this.playheadX + reach * intro);
    const segments = Math.max(8, Math.ceil((end - start) / 24));
    for (let segment = 0; segment <= segments; segment++) {
      const x = start + segment / segments * (end - start);
      const y = this.yAt(d, x);
      if (segment === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  drawStaves(intro = 1) {
    const { ctx } = this;
    ctx.save();
    ctx.lineWidth = 1;

    if (this.fullStaff) {
      for (const d of [...TREBLE_LINES, ...BASS_LINES]) {
        this.line(d, d === G_LINE || d === F_LINE ? 0.42 : 0.16, intro);
      }
    } else {
      // Just the two lines the clefs name, as reading anchors.
      this.line(G_LINE, 0.4, intro);
      this.line(F_LINE, 0.4, intro);
    }
    ctx.restore();
  }

  // Unicode music fonts have inconsistent baselines. Measure their actual ink,
  // center it horizontally, then pin a known point inside the glyph to the line
  // that defines the clef: G4 for treble and F3 for bass.
  drawAnchoredGlyph(glyph, inkHeight, x, lineD, anchorFraction) {
    const { ctx } = this;
    const font = (px) => `${px}px "Bravura", "Noto Music", "Apple Symbols", serif`;
    const probe = 100;

    let m = this._glyphCache?.[glyph];
    if (!m) {
      ctx.font = font(probe);
      const t = ctx.measureText(glyph);
      m = {
        asc: t.actualBoundingBoxAscent,
        desc: t.actualBoundingBoxDescent,
        left: t.actualBoundingBoxLeft,
        right: t.actualBoundingBoxRight,
      };
      (this._glyphCache ??= {})[glyph] = m;
    }

    const measuredHeight = m.asc + m.desc;
    if (!measuredHeight) return;
    const scale = inkHeight / measuredHeight;
    const size = scale * probe;
    const inkCenter = (m.right - m.left) * 0.5 * scale;
    const top = this.yAt(lineD, x) - inkHeight * anchorFraction;

    ctx.font = font(size);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(glyph, x - inkCenter, top + m.asc * scale);
  }

  clefPulses(now) {
    const pulses = { treble: 0, bass: 0, onsetRate: 0, rateNorm: 0, chordSize: 0, chordNorm: 0, energy: 0 };
    if (!this.playing) return pulses;
    const densityWindow = 0.48;
    const pulseLength = 0.34;
    const chordWindow = 0.072;
    let low = 0;
    let high = this.notes.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.notes[middle].start < now - densityWindow) low = middle + 1;
      else high = middle;
    }
    let recentOnsets = 0;
    let chordSize = 0;
    for (let index = low; index < this.notes.length; index++) {
      const note = this.notes[index];
      if (note.start > now) break;
      const age = now - note.start;
      if (age < 0 || age > densityWindow) continue;
      recentOnsets++;
      if (age <= chordWindow) chordSize++;
      if (age <= pulseLength) {
        const pulse = Math.sin((1 - age / pulseLength) * Math.PI * 0.5);
        const key = note.staffRole || (diatonicOf(note.midi) >= MIDDLE_C ? 'treble' : 'bass');
        pulses[key] = Math.max(pulses[key], pulse * (0.55 + note.velocity / 282));
      }
    }
    pulses.onsetRate = recentOnsets / densityWindow;
    pulses.rateNorm = Math.max(0, Math.min(1, pulses.onsetRate / 24));
    pulses.chordSize = chordSize;
    pulses.chordNorm = Math.max(0, Math.min(1, (chordSize - 1) / 7));
    pulses.energy = Math.max(0, Math.min(1, pulses.rateNorm * 0.7 + pulses.chordNorm * 0.55));
    return pulses;
  }

  drawClefs(pulses, amount = 1) {
    const { ctx } = this;
    const x = this.playheadX;
    const entries = [
      ['𝄞', G_LINE, 7.4, 0.7, this.palette.treble, pulses.treble],
      ['𝄢', F_LINE, 5, 0.31, this.palette.bass, pulses.bass],
    ];
    for (const [glyph, line, height, anchor, color, pulse] of entries) {
      ctx.save();
      ctx.globalAlpha = amount;
      ctx.fillStyle = rgba(color, 0.5 + pulse * 0.26);
      ctx.shadowColor = rgba(color, 0.22 + pulse * 0.34);
      ctx.shadowBlur = this.step * (1.05 + pulse * 1.25);
      this.drawAnchoredGlyph(glyph, this.step * height * (1 + pulse * 0.055), x, line, anchor);
      ctx.restore();
    }
  }

  drawPlayheadLine(pulses, amount, intro, wallTime) {
    if (amount <= 0 || intro <= 0) return;
    const { ctx } = this;
    const pulse = Math.max(pulses.treble, pulses.bass);
    const breath = this.playing ? 0.5 + 0.5 * Math.sin(wallTime * 3.2) : 0.35;
    const top = this.xmlMode ? this.h * 0.2 : this.yAt(TREBLE_LINES.at(-1), this.playheadX) - this.step * 2.2;
    const bottom = this.xmlMode ? this.h * 0.8 : this.yAt(BASS_LINES[0], this.playheadX) + this.step * 2.2;
    const center = (top + bottom) * 0.5;
    const half = (bottom - top) * 0.5 * Math.max(0, (intro - 0.2) / 0.8);
    const color = this.brightMode ? [28, 31, 36] : [238, 235, 227];
    const gradient = ctx.createLinearGradient(0, center - half, 0, center + half);
    gradient.addColorStop(0, rgba(color, 0));
    gradient.addColorStop(0.18, rgba(color, amount * 0.28));
    gradient.addColorStop(0.5, rgba(color, amount * (0.52 + 0.28 * pulse)));
    gradient.addColorStop(0.82, rgba(color, amount * 0.28));
    gradient.addColorStop(1, rgba(color, 0));
    ctx.save();
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 1 + pulse * 1.2;
    ctx.shadowColor = rgba(this.palette.treble, amount * (0.14 + 0.26 * pulse + 0.05 * breath));
    ctx.shadowBlur = this.step * (0.8 + pulse * 2.4);
    ctx.beginPath();
    ctx.moveTo(this.playheadX, center - half);
    ctx.lineTo(this.playheadX, center + half);
    ctx.stroke();
    ctx.restore();
  }

  drawPlayheadRibbon(pulses, amount, wallTime) {
    if (amount <= 0) return;
    const { ctx } = this;
    const pulse = Math.max(pulses.treble, pulses.bass);
    const energy = pulses.ribbonEnergy || 0;
    const speed = pulses.rateNorm || 0;
    const polyphony = pulses.chordNorm || 0;
    const top = this.yAt(TREBLE_LINES.at(-1), this.playheadX) - this.step * 1.35;
    const bottom = this.yAt(BASS_LINES[0], this.playheadX) + this.step * 1.35;
    const span = bottom - top;
    const amplitude = this.step * (0.24 + energy * 1.72 + pulse * 0.16);
    const cycles = 1.35 + speed * 4.5 + polyphony * 0.65;
    const travel = wallTime * (0.9 + speed * 7.2 + energy * 1.4);
    const strands = 1 + Math.round(polyphony * 2);
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, rgba(this.palette.treble, 0.66 + pulse * 0.22));
    gradient.addColorStop(0.42, rgba(this.palette.treble, 0.44 + energy * 0.2));
    gradient.addColorStop(0.5, rgba(this.brightMode ? [38, 41, 47] : [238, 235, 227], 0.48 + pulse * 0.16));
    gradient.addColorStop(0.58, rgba(this.palette.bass, 0.44 + energy * 0.2));
    gradient.addColorStop(1, rgba(this.palette.bass, 0.66 + pulse * 0.22));
    ctx.save();
    ctx.strokeStyle = gradient;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = rgba(this.palette.treble, 0.12 + pulse * 0.22 + energy * 0.2);
    ctx.shadowBlur = this.step * (0.55 + pulse * 1.15 + energy * 1.7);
    const trace = (phase = 0, offset = 0, amplitudeScale = 1) => {
      ctx.beginPath();
      const segments = 72;
      for (let index = 0; index <= segments; index++) {
        const progress = index / segments;
        const envelope = Math.pow(Math.sin(Math.PI * progress), 0.72);
        const fundamental = Math.sin(progress * Math.PI * 2 * cycles - travel + phase);
        const overtone = Math.sin(progress * Math.PI * 2 * cycles * 1.86 + travel * 0.58 + phase * 0.43) * (0.12 + energy * 0.24);
        const x = this.playheadX + offset + amplitude * amplitudeScale * envelope * (fundamental + overtone);
        const y = top + span * progress;
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
    };

    // A soft under-stroke keeps the ribbon continuous while rapid notes force
    // its brighter core into progressively tighter, wider ripples.
    ctx.globalAlpha = amount * (0.14 + energy * 0.2);
    ctx.lineWidth = 3.4 + energy * 3.2;
    trace();
    ctx.stroke();

    for (let strand = strands - 1; strand >= 1; strand--) {
      const side = strand % 2 ? 1 : -1;
      const distance = Math.ceil(strand / 2) * this.step * (0.24 + polyphony * 0.16) * side;
      ctx.globalAlpha = amount * (0.16 + polyphony * 0.17);
      ctx.lineWidth = 0.65 + energy * 0.42;
      trace(strand * 1.34, distance, 0.68 + strand * 0.08);
      ctx.stroke();
    }

    ctx.globalAlpha = amount;
    ctx.lineWidth = 1.05 + pulse * 0.55 + energy * 0.9;
    trace();
    ctx.stroke();
    ctx.restore();
  }

  drawFocus() {
    const { ctx } = this;
    const x = this.playheadX;
    const y = (this.yAt(G_LINE, x) + this.yAt(F_LINE, x)) * 0.5;
    const radius = this.step * 12;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const focusRgb = this.brightMode ? [64, 66, 72] : [242, 238, 230];
    glow.addColorStop(0, rgba(focusRgb, this.brightMode ? 0.018 : 0.035));
    glow.addColorStop(0.5, rgba(focusRgb, this.brightMode ? 0.007 : 0.012));
    glow.addColorStop(1, rgba(focusRgb, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  drawNotes(now, intro = 1) {
    const { ctx, w, h } = this;
    const px = this.pxPerSec;
    const head = this.playheadX;
    const fade = this.fadeSec;
    const leadIn = head / px; // seconds of history still on screen

    // Jump straight to the visible time range instead of scanning every note
    // from the start of a long piece on every frame.
    let low = 0;
    let high = this.notes.length;
    const visibleFrom = now - leadIn - fade - this.maxNoteDuration;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.notes[middle].start < visibleFrom) low = middle + 1;
      else high = middle;
    }

    const visible = [];
    for (let index = low; index < this.notes.length; index++) {
      const n = this.notes[index];
      if ((n.start - now) * px > this.w - head + 80) break; // notes are start-sorted
      const visualEnd = n.visualEnd ?? n.end;
      // A seek should discard old afterimages, but a note that actually spans
      // the destination is still the current note—especially while paused.
      if (n.start + 0.001 < this.historyCutoff && visualEnd <= this.historyCutoff + 0.001) continue;
      const duration = Math.max(0.04, visualEnd - n.start);
      const release = Math.min(fade, Math.max(0.18, duration * 0.38));
      if (now - visualEnd > release) continue;
      if (now - n.start > leadIn + fade) continue;

      const d = diatonicOf(n.midi);
      const staffRole = n.staffRole || (d >= MIDDLE_C ? 'treble' : 'bass');
      const vel = n.velocity / 127;
      const scale = this.step * this.noteScale;
      const baseRadius = scale * (0.56 + 0.28 * vel);
      let x = head + (n.start - now) * px;
      if (x < -60 || x > this.w + 60) continue;
      let y = this.yAt(d, x, staffRole);

      // Illumination is held for the MIDI note's complete duration. Short notes
      // flash briefly; long notes remain luminous until their actual note-off.
      let alpha, glow, radius;
      if (now < n.start) {
        const t = Math.min(1, (this.windowSec - (n.start - now)) / (this.windowSec * 0.55));
        alpha = 0.14 + 0.26 * t;
        glow = 0;
        radius = baseRadius * 0.72;
      } else if (now <= visualEnd) {
        const attack = Math.min(1, (now - n.start) / Math.min(0.11, duration * 0.35));
        alpha = 0.78 + 0.22 * attack;
        glow = 0.68 + 0.32 * attack;
        radius = baseRadius * (1 + 0.16 * (1 - attack));
      } else {
        const t = (now - visualEnd) / release;
        const energy = Math.pow(Math.max(0, 1 - t), 1.8);
        const growth = 1 + (this.playedEnlarge - 1) * (1 - Math.exp(-t * 7));
        alpha = 0.74 * energy;
        glow = 0.52 * energy;
        radius = baseRadius * growth * (0.78 + 0.22 * energy);
      }

      if (alpha <= 0.004) continue;
      if (!this.exporting && intro < 1) {
        const flight = MOTION_EASE(Math.max(0, Math.min(1, (intro - 0.04) / 0.82)));
        const originX = x < head ? -90 : w + 90;
        const originY = staffRole === 'treble' ? h * 0.16 : h * 0.84;
        x = originX + (x - originX) * flight;
        y = originY + (y - originY) * flight;
        alpha *= flight;
        glow *= flight;
        radius *= 0.72 + flight * 0.28;
      }
      // Ledger extensions belong to the performed note, not the static staff.
      // Keep them quiet while the note approaches, illuminate them with the
      // attack, then let them decay on the same envelope as the notehead.
      const lineAlpha = alpha * (0.16 + glow * 0.84);
      visible.push({ d, x, y, alpha, glow, radius, lineAlpha, staffRole });
    }

    // Fading heads go down first and sustained heads go down last. Same-color
    // circles therefore read as one merged shape until a constituent note
    // releases, at which point its lower opacity naturally peels away.
    visible.sort((a, b) => a.alpha - b.alpha || a.d - b.d);

    // Layer in passes: ledger marks, light, then solid heads.
    for (const item of visible) this.drawLedgers(item.x, item.d, item.lineAlpha, item.radius, item.staffRole);

    for (const { d, x, y, alpha, glow, radius, staffRole } of visible) {
      const g0 = glow * this.glowAmount;
      if (g0 > 0.01) {
        const gr = radius * (3.2 + 2.2 * g0);
        const g = ctx.createRadialGradient(x, y, 0, x, y, gr);
        const color = this.colorFor(d, staffRole);
        g.addColorStop(0, rgba(color, (this.brightMode ? 0.28 : 0.4) * g0 * alpha));
        g.addColorStop(0.34, rgba(color, (this.brightMode ? 0.09 : 0.105) * g0 * alpha));
        g.addColorStop(1, rgba(color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, gr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (const { d, x, y, alpha, radius, staffRole } of visible) {
      const color = this.colorFor(d, staffRole);
      ctx.fillStyle = rgba(color, alpha);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawLedgers(x, d, alpha, radius, staffRole = null) {
    const { ctx } = this;
    const half = Math.max(this.step * 1.5, radius * 1.9);
    const lines = [];

    // Staff lines are all at even diatonic indices, so ledgers step by 2.
    if (d >= 40) for (let k = 40; k <= d; k += 2) lines.push(k);
    else if (d <= 16) for (let k = 16; k >= d; k -= 2) lines.push(k);
    else if (d === MIDDLE_C) lines.push(MIDDLE_C); // between the staves

    if (!lines.length) return;
    ctx.strokeStyle = rgba(this.colorFor(d, staffRole), alpha * (this.brightMode ? 0.5 : 0.36));
    ctx.lineWidth = 1;
    for (const k of lines) {
      ctx.beginPath();
      ctx.moveTo(x - half, this.yAt(k, x - half, staffRole));
      ctx.quadraticCurveTo(x, this.yAt(k, x, staffRole), x + half, this.yAt(k, x + half, staffRole));
      ctx.stroke();
    }
  }
}
