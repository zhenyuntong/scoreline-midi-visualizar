import { parseMidi } from './midi.js';
import { parseMusicXML, playbackSecondsToBeat, readMusicXML } from './musicxml.js';
import { ScoreRenderer } from './render.js';
import { EngravedScore } from './engraving.js';
import { Piano } from './audio.js';
import { canEncodeWebM, renderLocalVideo, renderWebM } from './webm.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_MUSICXML = 'assets/scores/sergei-rachmaninoff-moment-musicaux-op16-no4-in-e-minor.mxl';
const LOOKAHEAD = 0.9;
const IDLE_DELAY = 1800;
const EXPORT_PRESETS = {
  landscape: { width: 1920, height: 1080, label: '1920 × 1080 · YouTube' },
  portrait: { width: 1080, height: 1920, label: '1080 × 1920 · Stories' },
};
const EXPORT_COMPOSITION = {
  landscape: { windowMin: 4.5, windowMax: 8, noteMin: 0.68, noteMax: 1, spreadMin: 0.78, spreadMax: 1.65, curveMax: 0.88, playheadRatio: 0.5 },
  portrait: { windowMin: 5.4, windowMax: 8.8, noteMin: 0.56, noteMax: 0.82, spreadMin: 1.45, spreadMax: 2.25, curveMax: 0.5, playheadRatio: 0.5 },
};
const clampExportValue = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const PEDAL_VISUAL_BRIDGE = 0.34;

const UI_TEXT = {
  en: {
    nowPlaying: 'now playing', score: 'Score', colors: 'Colors', export: 'Export', open: 'Open', guide: 'Guide', controls: 'Controls',
    elapsed: 'elapsed', pedal: 'pedal', duration: 'duration', liveChanges: 'changes apply live', soundTempo: 'Sound & tempo',
    tempo: 'tempo', volume: 'volume', tone: 'tone', room: 'room', display: 'Display', language: 'language', notePalette: 'note palette',
    pedalAtmosphere: 'pedal atmosphere', immersiveTimeline: 'timeline in immersive', luminosity: 'luminosity', afterimage: 'afterimage',
    scoreColoring: 'playing-note colors', byVoice: 'by rhythmic voice', twoClefs: 'two clefs only',
    framing: 'Framing', autoFrame: 'frame notes automatically', autoFrameHint: 'Adapts the view to note density.', fullStaff: 'full staff', clefs: 'playhead marker', playheadBrush: 'marker style', brushClefs: 'clef symbols', brushLine: 'fine line', brushRibbon: 'resonance ribbon', staffFormation: 'staff formation', restoreDefaults: 'Restore defaults', spacing: 'spacing',
    curvedOrbit: 'curved orbit', mirroredCurves: 'mirrored curves · treble ∪ / bass ∩', horizontalScroll: 'horizontal scroll',
    horizontalZoom: 'horizontal zoom', manualZoom: 'manual zoom', staveSpread: 'stave spread', playhead: 'playhead', noteSize: 'note size', playedEnlargement: 'played enlargement',
    verticalOffset: 'vertical offset', center: 'center', bright: 'Bright', dark: 'Dark', auto: 'auto', play: 'Play', pause: 'Pause',
    chooseColors: 'Choose note colors', notePalettes: 'Note palettes', switchDark: 'Switch to dark mode', switchBright: 'Switch to bright mode',
    openScore: 'Open score file', exportVideo: 'Export video', guideShortcuts: 'Guide and keyboard shortcuts', songPosition: 'Song position',
    playbackControls: 'Playback controls', appControls: 'Application controls', engravedScore: 'Engraved MusicXML score', animatedScore: 'Animated musical score',
    sustainDown: 'Sustain pedal down', sustainUp: 'Sustain pedal up', essential: 'Essential', contrast: 'Contrast', botanical: 'Botanical', warm: 'Warm', electric: 'Electric',
    guideScore: 'Guide & score', guideLead: 'MIDI and complete MusicXML score support.',
    shortcuts: 'Keyboard shortcuts', playPause: 'play / pause', seekFive: 'seek five seconds', moveVertical: 'move view vertically',
    changeWindow: 'change time window', openGuide: 'open this guide', currentScore: 'Current score', track: 'track', format: 'format', notes: 'notes',
    pedalSpans: 'pedal spans', length: 'length', writtenTempo: 'written tempo', instrument: 'instrument', localHint: 'Drop MIDI, MusicXML, or compressed MXL anywhere. Files stay on this device.',
    exportTitle: 'Export video', exportLead: 'Render the complete performance with studio audio and an uninterrupted immersive view.', frame: 'Frame',
    landscape: 'Landscape', portrait: 'Portrait', youtube: 'YouTube and monitors', stories: 'Stories and reels', frameRate: 'Frame rate',
    fasterRender: 'Faster render', smootherMotion: 'Smoother motion', mode: 'Mode', appearance: 'Appearance', noteColors: 'Note colors',
    encoding: 'Encoding', saveTo: 'Save to', chooseFolder: 'Choose export folder', cancelExport: 'Cancel export', rendering: 'Rendering',
    engravedScoreView: 'Engraved score', midiAnimation: 'MIDI animation', exportScorePerformance: 'Export score performance', exportMidiPerformance: 'Export MIDI performance',
    useDownloads: 'Use Browser Downloads',
    tempoReference: 'Written tempo reference', tempoReferenceLead: 'Tempo words, metronome beat units, dots, and metric modulation determine structural score BPM.',
    correctedFrom: 'corrected from', defaultsRestored: 'Defaults restored',
  },
  zh: {
    nowPlaying: '正在演奏', score: '乐谱', colors: '配色', export: '导出', open: '打开', guide: '指南', controls: '控制',
    elapsed: '已播放', pedal: '踏板', duration: '总时长', liveChanges: '调整即时生效', soundTempo: '声音与速度',
    tempo: '速度', volume: '音量', tone: '音色', room: '空间感', display: '画面', language: '语言', notePalette: '音符配色',
    pedalAtmosphere: '踏板氛围', immersiveTimeline: '沉浸模式保留时间轴', luminosity: '光感', afterimage: '余辉',
    scoreColoring: '演奏音符配色', byVoice: '按节奏声部', twoClefs: '仅按高低音谱号',
    framing: '构图', autoFrame: '自动构图', autoFrameHint: '根据音符密度自动调整视野。', fullStaff: '完整五线谱', clefs: '演奏标记', playheadBrush: '标记样式', brushClefs: '谱号', brushLine: '细线', brushRibbon: '共鸣飘带', staffFormation: '谱线形态', restoreDefaults: '恢复默认', spacing: '间距',
    curvedOrbit: '弧形轨道', mirroredCurves: '镜像曲线 · 高音 ∪ / 低音 ∩', horizontalScroll: '水平流动',
    horizontalZoom: '横向视野', manualZoom: '手动缩放', staveSpread: '谱表间距', playhead: '演奏线', noteSize: '音符大小', playedEnlargement: '演奏后放大比例',
    verticalOffset: '垂直偏移', center: '居中', bright: '明亮', dark: '暗夜', auto: '自动', play: '播放', pause: '暂停',
    chooseColors: '选择音符配色', notePalettes: '音符配色', switchDark: '切换到暗色模式', switchBright: '切换到明亮模式',
    openScore: '打开 MIDI 或 MusicXML 乐谱', exportVideo: '导出演奏视频', guideShortcuts: '指南与键盘快捷键', songPosition: '乐曲位置',
    playbackControls: '播放控制', appControls: '应用控制', engravedScore: 'MusicXML 雕版乐谱', animatedScore: '动态音乐乐谱',
    sustainDown: '延音踏板已踩下', sustainUp: '延音踏板已抬起', essential: '本色', contrast: '对比', botanical: '草木', warm: '暖调', electric: '电光',
    guideScore: '指南与乐谱', guideLead: '支持 MIDI 与完整 MusicXML 乐谱。', shortcuts: '键盘快捷键',
    playPause: '播放 / 暂停', seekFive: '前后移动五秒', moveVertical: '垂直移动画面', changeWindow: '调整时间视野', openGuide: '打开本指南',
    currentScore: '当前乐谱', track: '曲目', format: '格式', notes: '音符', pedalSpans: '踏板段落', length: '长度', writtenTempo: '原谱速度',
    instrument: '乐器', localHint: '可将 MIDI、MusicXML 或压缩 MXL 文件拖到任意位置；文件始终留在本机。', exportTitle: '导出演奏视频',
    exportLead: '以录音室音频与不间断沉浸画面渲染完整演奏。', frame: '画幅', landscape: '横屏', portrait: '竖屏', youtube: '适合视频平台与显示器',
    stories: '适合短视频与动态', frameRate: '帧率', fasterRender: '渲染更快', smootherMotion: '运动更顺滑', mode: '模式', appearance: '外观',
    noteColors: '音符配色', encoding: '编码', saveTo: '保存到', chooseFolder: '选择导出文件夹', cancelExport: '取消导出', rendering: '正在渲染',
    engravedScoreView: '雕版乐谱', midiAnimation: 'MIDI 动画', exportScorePerformance: '导出乐谱演奏', exportMidiPerformance: '导出 MIDI 演奏', useDownloads: '使用浏览器下载',
    tempoReference: '谱面速度术语表', tempoReferenceLead: '结构性速度以谱面术语、节拍音符、附点与度量转调记号为准。',
    correctedFrom: '原始导入值', defaultsRestored: '已恢复默认设置',
  },
};

const PALETTE_LABELS = {
  en: {
    duet: 'Amber & ice', mono: 'Monochrome', porcelain: 'Porcelain & slate', orchid: 'Orchid & mint', forest: 'Fern & ochre',
    verdigris: 'Verdigris & brass', lagoon: 'Lagoon & cobalt', ember: 'Rose & gold', solstice: 'Sunset & vermilion', sakura: 'Sakura & lilac',
    nocturne: 'Cyan & coral', ultraviolet: 'Violet & magenta', aurora: 'Aurora & amethyst', cobalt: 'Cobalt & ivory',
    signal: 'Signal yellow & blue', crimson: 'Crimson & glacier', marine: 'Marine & tangerine', lime: 'Lime & violet',
  },
  zh: {
    duet: '冰川琥珀', mono: '月白玄墨', porcelain: '青瓷烟岚', orchid: '兰影薄荷', forest: '松针赭金',
    verdigris: '铜绿鎏金', lagoon: '碧潭钴蓝', ember: '胭脂流金', solstice: '落霞朱砂', sakura: '樱云丁香',
    nocturne: '夜潮珊瑚', ultraviolet: '紫电洋红', aurora: '极光紫晶', cobalt: '钴蓝象牙',
    signal: '信号黄蓝', crimson: '绯红冰川', marine: '深海橘光', lime: '青柠紫罗兰',
  },
};

const canvas = $('stage');
const renderer = new ScoreRenderer(canvas);
const engraving = new EngravedScore($('engravingViewport'), $('engraving'));
const piano = new Piano();

const state = {
  name: '',
  notes: [],
  pedals: [],
  duration: 0,
  baseBpm: 120,
  bpm: 120,
  playing: false,
  starting: false,
  cursor: 0,
  timeAnchor: 0,
  audioAnchor: 0,
  wallAnchor: 0,
  time: 0,
  loaded: false,
  ready: false,
  needsRender: true,
  exporting: false,
  format: '',
  tempoMap: null,
  displayTempoMap: null,
  playbackMap: null,
  durationBeat: 0,
  maxNoteDuration: 0,
  hasScore: false,
  viewMode: 'midi',
  displayTitle: '',
  displayAuthor: '',
  pedalDown: false,
  language: 'en',
  tempoCheck: null,
  lastExport: null,
};

let loadToken = 0;
let idleTimer = 0;
let exportSession = null;
let releaseTimer = 0;
let playRequest = 0;
let loadingTimer = 0;
let themeTransitionTimer = 0;
let themeTransitionRequest = 0;
let exportDirectory = null;
let exportDirectoryLabel = '';
let localExportAvailable = false;
let localRenderAvailable = false;
let localExportCheck = null;
let settingsDensity = 0;

const rate = () => state.bpm / state.baseBpm;
const invalidate = () => { state.needsRender = true; };
const t = (key) => UI_TEXT[state.language]?.[key] || UI_TEXT.en[key] || key;
const paletteLabel = (name) => PALETTE_LABELS[state.language]?.[name] || PALETTE_LABELS.en[name] || name;

function pedalVisualStateAt(time) {
  for (let index = 0; index < state.pedals.length; index++) {
    const pedal = state.pedals[index];
    if (pedal.start <= time && pedal.end > time) return true;
    const next = state.pedals[index + 1];
    if (next && pedal.end <= time && time < next.start && next.start - pedal.end <= PEDAL_VISUAL_BRIDGE) return true;
    if (pedal.start > time) break;
  }
  return false;
}

function displayedTempoAt(time = state.time) {
  const map = state.displayTempoMap;
  if (!map?.length) return Math.round(state.bpm || state.baseBpm || 120);
  const position = state.format === 'musicxml'
    ? playbackSecondsToBeat(time, state.playbackMap, state.tempoMap)
    : time;
  const field = state.format === 'musicxml' ? 'beat' : 'time';
  let low = 0;
  let high = map.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((map[middle][field] ?? 0) <= position + 1e-8) low = middle + 1;
    else high = middle;
  }
  return Math.max(1, Math.round((map[Math.max(0, low - 1)]?.bpm || state.baseBpm) * rate()));
}

function fmt(seconds) {
  seconds = Math.max(0, seconds || 0);
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function prettyName(name) {
  const stem = name.replace(/\.(mid|midi|xml|musicxml|mxl)$/i, '');
  if (/rachmaninoff.*sonata.*no.?-?2/i.test(stem)) {
    return { kicker: 'Sergei Rachmaninoff', title: 'Piano Sonata No. 2, Op. 36 — II · 1931' };
  }
  const title = correctTitle(stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim());
  return { kicker: 'Local MIDI performance', title: title || 'Untitled score' };
}

function correctTitle(value) {
  const source = String(value || '').replace(/\s+/g, ' ').trim();
  if (!source) return '';
  const small = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'nor', 'of', 'on', 'or', 'the', 'to', 'with']);
  const tokens = source.toLocaleLowerCase().split(' ');
  return tokens.map((token, index) => {
    const match = token.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}.]*)$/u);
    if (!match) return token;
    const [, prefix, word, suffix] = match;
    const bare = word.replace(/\.$/, '');
    let corrected;
    if (/^(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/i.test(bare)) corrected = bare.toLocaleUpperCase();
    else if (/^(midi|musicxml)$/i.test(bare)) corrected = bare === 'midi' ? 'MIDI' : 'MusicXML';
    else if (/^op\.?$/i.test(word)) corrected = 'Op.';
    else if (/^no\.?$/i.test(word)) corrected = 'No.';
    else if (/^(bwv|rv|kv|k\.|hob\.)$/i.test(word)) corrected = word.replace(/\.$/, '').toLocaleUpperCase() + (word.endsWith('.') ? '.' : '');
    else if (index > 0 && index < tokens.length - 1 && small.has(bare)) corrected = word;
    else corrected = word.replace(/(^|[-–—])([\p{L}])/gu, (_, joiner, letter) => joiner + letter.toLocaleUpperCase());
    return prefix + corrected + suffix;
  }).join(' ').replace(/\b(Op\.|No\.)\s*(\d)/g, '$1 $2');
}

function correctPersonName(value) {
  return String(value || '').replace(/([\p{L}]\.)(?=\p{L})/gu, '$1 ').replace(/\s+/g, ' ').trim().split(' ')
    .map((word) => /^musicxml$/i.test(word) ? 'MusicXML' : word.replace(/(^|[-'’])([\p{L}])/gu, (_, joiner, letter) => joiner + letter.toLocaleUpperCase()).replace(/([\p{L}])([\p{L}]*)/gu, (_, first, rest) => first + rest.toLocaleLowerCase()))
    .join(' ');
}

function songTime() {
  if (!state.playing) return state.timeAnchor;
  // Never let the visuals outrun a suspended audio clock. This is what used to
  // skip the first notes while a browser was waking its AudioContext.
  if (piano.ctx && piano.ctx.state !== 'running') return state.timeAnchor;
  const elapsed = piano.ctx
    ? piano.currentTime - state.audioAnchor
    : performance.now() / 1000 - state.wallAnchor;
  return state.timeAnchor + elapsed * rate();
}

function nextNoteIndex(at) {
  let low = 0;
  let high = state.notes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (state.notes[middle].start < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

function anchor(at = songTime()) {
  state.timeAnchor = Math.max(0, Math.min(state.duration, Number.isFinite(at) ? at : 0));
  state.audioAnchor = piano.currentTime;
  state.wallAnchor = performance.now() / 1000;
  state.cursor = nextNoteIndex(state.timeAnchor);
}

// A normal pause/resume, tempo change, or delayed AudioContext start can land
// inside a sustained note. Rebuild those still-active voices so playback never
// develops silent holes. Timeline jumps deliberately bypass this recovery.
function resumeActiveNotes(at) {
  if (!state.playing || piano.ctx?.state !== 'running' || !state.maxNoteDuration) return;
  const future = nextNoteIndex(at);
  const first = nextNoteIndex(Math.max(0, at - state.maxNoteDuration - 0.01));
  const activeByPitch = new Map();
  for (let index = first; index < future; index++) {
    const note = state.notes[index];
    const keyEnd = note.visualEnd ?? note.end;
    if (note.start < at - 0.001 && keyEnd > at + 0.008) activeByPitch.set(note.midi, note);
  }
  const playbackRate = rate();
  const when = piano.currentTime + 0.012;
  for (const note of activeByPitch.values()) {
    piano.noteOn(note.midi, note.velocity, when, (note.end - at) / playbackRate);
  }
}

function seek(time) {
  const wasPlaying = state.playing;
  clearTimeout(releaseTimer);
  releaseTimer = 0;
  piano.allOff();
  anchor(time);
  renderer.jumpTo(state.timeAnchor);
  engraving.jumpTo(state.timeAnchor, state.tempoMap, state.playbackMap);
  // Restore only keys that are physically held at the destination. Pedal-only
  // history stays silent, avoiding the old seek chord pile while preserving
  // notes that should genuinely still be sounding.
  if (wasPlaying) resumeActiveNotes(state.timeAnchor);
  state.time = state.timeAnchor;
  syncTransport();
  invalidate();
}

function play() {
  if (!state.loaded || !state.ready || state.playing || state.starting || state.exporting && exportSession?.finishing) return;
  clearTimeout(releaseTimer);
  releaseTimer = 0;
  const request = ++playRequest;
  const context = piano.ensureContext();
  if (state.timeAnchor >= state.duration - 0.01) {
    state.timeAnchor = 0;
    renderer.jumpTo(0);
  }
  anchor(state.timeAnchor);
  state.playing = true;
  state.starting = context.state !== 'running';
  renderer.playing = true;
  $('btnPlay').classList.add('playing');
  $('btnPlay').setAttribute('aria-label', t('pause'));
  if (state.exporting) {
    clearTimeout(idleTimer);
    setImmersive(true);
  } else {
    resetImmersiveTimer();
  }

  const beginAudio = () => {
    if (request !== playRequest || !state.playing) return;
    state.starting = false;
    // The clock was frozen while suspended, so no note onset can be skipped.
    anchor(state.timeAnchor);
    resumeActiveNotes(state.timeAnchor);
  };
  if (context.state === 'running') {
    beginAudio();
  } else {
    context.resume().then(beginAudio).catch((error) => {
      if (request !== playRequest) return;
      pause();
      toast(`Could not start audio — ${error.message}`);
    });
  }
}

function pause(options = {}) {
  playRequest++;
  state.starting = false;
  if (state.playing) state.timeAnchor = Math.min(state.duration, songTime());
  state.playing = false;
  renderer.playing = false;
  if (!options.keepTail) {
    clearTimeout(releaseTimer);
    releaseTimer = 0;
    piano.allOff();
  }
  $('btnPlay').classList.remove('playing');
  $('btnPlay').setAttribute('aria-label', t('play'));
  syncTransport();
  invalidate();
}

function toggle() {
  if (state.exporting) return;
  return state.playing ? pause() : play();
}

function syncTransport() {
  const percent = state.duration ? Math.max(0, Math.min(100, state.time / state.duration * 100)) : 0;
  $('scrubFill').style.width = `${percent}%`;
  $('scrubKnob').style.left = `${percent}%`;
  $('scrub').setAttribute('aria-valuenow', String(Math.round(percent)));
  $('timeNow').textContent = fmt(state.time);
  $('timeTotal').textContent = fmt(state.duration);
  $('bpmValue').textContent = state.loaded ? displayedTempoAt(state.time) : '—';
  // A pianist often changes pedal with only a few milliseconds of air between
  // releases. Keep the atmosphere continuous across those close changes, and
  // preserve the pedal state when playback is paused on a sustained moment.
  const pedalDown = state.loaded && pedalVisualStateAt(state.time);
  state.pedalDown = pedalDown;
  renderer.setPedal(pedalDown);
  document.body.classList.toggle('pedal-down', pedalDown);
  $('pedalIndicator').classList.toggle('on', pedalDown);
  $('pedalIndicator').setAttribute('aria-label', pedalDown ? t('sustainDown') : t('sustainUp'));
  if (state.exporting) syncExportProgress(percent);
}

function schedulerTick() {
  if (!state.playing) return;
  const now = songTime();
  if (piano.ctx?.state !== 'running') {
    if (now >= state.duration) {
      state.time = state.duration;
      state.timeAnchor = state.duration;
      pause();
    }
    return;
  }
  const playbackRate = rate();
  const horizon = now + LOOKAHEAD * playbackRate;

  while (state.cursor < state.notes.length && state.notes[state.cursor].start <= horizon) {
    const note = state.notes[state.cursor];
    // The score may briefly occupy the main thread while changing density or
    // focus. Never discard a notated onset: schedule it immediately if its
    // original Web Audio deadline has just passed, with a short audible body
    // when the written key duration has already elapsed.
    const audibleStart = Math.max(note.start, now);
    const when = Math.max(piano.currentTime + 0.004, state.audioAnchor + (note.start - state.timeAnchor) / playbackRate);
    const remaining = Math.max(0.055, (note.end - audibleStart) / playbackRate);
    piano.noteOn(note.midi, note.velocity, when, remaining);
    state.cursor++;
  }

  if (now < state.duration) return;
  state.time = state.duration;
  state.timeAnchor = state.duration;
  pause({ keepTail: true });
  releaseTimer = setTimeout(() => {
    piano.allOff();
    releaseTimer = 0;
  }, 850);
}

setInterval(schedulerTick, 25);

function frame() {
  requestAnimationFrame(frame);
  if (state.playing) {
    state.time = Math.min(state.duration, songTime());
    syncTransport();
    engraving.sync(state.time, state.tempoMap, state.playbackMap, renderer.playheadRatio, state.durationBeat, renderer.palette, renderer.brightMode, state.playing);
    renderer.draw(state.time);
  } else if (state.needsRender || renderer.isAnimating()) {
    state.needsRender = false;
    engraving.sync(state.time, state.tempoMap, state.playbackMap, renderer.playheadRatio, state.durationBeat, renderer.palette, renderer.brightMode, state.playing);
    renderer.draw(state.time);
  }
}

requestAnimationFrame(frame);

function toast(message, milliseconds = 3400) {
  const element = $('toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toast.timer);
  if (milliseconds) toast.timer = setTimeout(() => { element.hidden = true; }, milliseconds);
}

function showLoading(name, stage = 'Opening score', progress = 0) {
  clearTimeout(loadingTimer);
  const overlay = $('loadingOverlay');
  overlay.hidden = false;
  overlay.setAttribute('aria-busy', 'true');
  updateLoading(stage, progress);
}

function updateLoading(stage, progress) {
  const value = Math.max(0, Math.min(1, Number(progress) || 0));
  const percent = Math.round(value * 100);
  $('loadingStage').textContent = stage;
  $('loadingPercent').textContent = `${percent}%`;
  $('loadingProgress').setAttribute('aria-valuenow', String(percent));
}

function finishLoading() {
  updateLoading('Ready', 1);
  $('loadingOverlay').setAttribute('aria-busy', 'false');
  clearTimeout(loadingTimer);
  renderer.startEntry();
  document.body.classList.remove('booting', 'entry-arrival', 'intro-complete');
  void document.body.offsetWidth;
  document.body.classList.add('entry-arrival');
  invalidate();
  loadingTimer = setTimeout(() => {
    $('loadingOverlay').hidden = true;
    setTimeout(() => document.body.classList.remove('entry-arrival'), 2100);
  }, 240);
}

function hideLoading() {
  clearTimeout(loadingTimer);
  $('loadingOverlay').hidden = true;
  $('loadingOverlay').setAttribute('aria-busy', 'false');
  if (document.body.classList.contains('booting')) {
    renderer.startEntry();
    document.body.classList.remove('booting');
    document.body.classList.add('entry-arrival');
    invalidate();
    setTimeout(() => document.body.classList.remove('entry-arrival'), 2100);
  }
}

const yieldToPaint = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

function readFileWithProgress(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      const fraction = event.lengthComputable ? event.loaded / Math.max(1, event.total) : 0.2;
      updateLoading('Reading file', 0.04 + fraction * 0.38);
    };
    reader.onerror = () => reject(reader.error || new Error('The file could not be read'));
    reader.onabort = () => reject(new Error('Reading was cancelled'));
    reader.onload = () => resolve(reader.result);
    reader.readAsArrayBuffer(file);
  });
}

function setViewMode(mode, { announce = true } = {}) {
  const wantsScore = mode === 'score';
  if (wantsScore && !state.hasScore) {
    if (announce) toast('Score view becomes available when a MusicXML file is loaded.');
    return false;
  }
  const changed = state.viewMode !== mode;
  state.viewMode = wantsScore ? 'score' : 'midi';
  renderer.xmlMode = wantsScore;
  document.body.classList.toggle('musicxml', wantsScore);
  engraving.setVisible(wantsScore);

  $('btnMidiMode').classList.toggle('active', !wantsScore);
  $('btnMidiMode').setAttribute('aria-pressed', String(!wantsScore));
  $('btnScoreMode').classList.toggle('active', wantsScore);
  $('btnScoreMode').setAttribute('aria-pressed', String(wantsScore));
  $('btnScoreMode').disabled = !state.hasScore;
  $('btnScoreMode').title = state.hasScore ? 'Show engraved score' : 'Load MusicXML to enable score view';
  syncExportModeUI();

  invalidate();
  if (announce && changed) toast(wantsScore ? 'Score view' : 'MIDI note view');
  return true;
}

function syncExportModeUI() {
  const scoreMode = state.viewMode === 'score' && state.hasScore;
  const view = $('exportView');
  if (view) view.textContent = scoreMode ? t('engravedScoreView') : t('midiAnimation');
  const button = $('btnStartExport');
  if (button) button.textContent = scoreMode ? t('exportScorePerformance') : t('exportMidiPerformance');
  syncExportOptionsUI();
}

function syncExportOptionsUI() {
  const theme = $('exportTheme');
  const palette = $('exportPalette');
  const tempo = $('exportTempo');
  const length = $('exportLength');
  const fps = Number(document.querySelector('input[name="exportFps"]:checked')?.value || 30);
  if (theme) theme.textContent = renderer.brightMode ? t('bright') : t('dark');
  if (palette) palette.textContent = paletteLabel(renderer.paletteName);
  if (tempo) tempo.textContent = `${displayedTempoAt(state.time)} bpm`;
  if (length) length.textContent = state.duration ? fmt(state.duration / Math.max(0.01, rate())) : '—';
  if ($('exportFps')) $('exportFps').textContent = `${fps} fps`;
  if ($('exportDestination')) {
    $('exportDestination').textContent = (localExportAvailable ? 'Project exports/' : exportDirectoryLabel)
      || (globalThis.showDirectoryPicker ? 'Choose a parent folder' : 'Browser Downloads');
  }
  if ($('exportFormat')) {
    const supported = localRenderAvailable || Boolean(globalThis.VideoEncoder && globalThis.AudioEncoder);
    $('exportFormat').textContent = supported
      ? `${localRenderAvailable ? 'MP4 · H.264/AAC · Local FFmpeg' : localExportAvailable ? 'Local service · WebM' : 'Offline · WebM'}`
      : 'Not supported in this browser';
  }
}

function setTempo(bpm) {
  const at = songTime();
  if (state.playing) piano.allOff();
  state.bpm = bpm;
  anchor(at);
  if (state.playing) resumeActiveNotes(at);
  $('ctlTempo').value = bpm;
  $('valTempo').textContent = `${bpm} bpm`;
  syncTransport();
  syncExportOptionsUI();
}

async function applySong(song, name, xml = '') {
  const token = ++loadToken;
  pause();
  if (!song.notes.length) {
    toast(`${name} contains no notes.`);
    hideLoading();
    return;
  }

  const fallback = prettyName(name);
  const presentation = song.format === 'musicxml'
    ? { kicker: correctPersonName(song.composer || fallback.kicker), title: correctTitle(song.title || fallback.title) }
    : fallback;
  state.displayTitle = presentation.title;
  state.displayAuthor = presentation.kicker;
  state.name = name.replace(/\.(mid|midi|xml|musicxml|mxl)$/i, '');
  state.notes = song.notes;
  state.pedals = song.pedals || [];
  state.duration = song.duration;
  state.baseBpm = song.bpm;
  state.format = song.format || 'midi';
  state.tempoMap = song.tempoMap || null;
  state.displayTempoMap = song.displayTempoMap || null;
  state.playbackMap = song.playbackMap || null;
  state.durationBeat = song.durationBeat || 0;
  state.tempoCheck = song.tempoChecks?.[0] || null;
  state.maxNoteDuration = song.notes.reduce((max, note) => Math.max(max, (note.visualEnd ?? note.end) - note.start), 0);
  state.hasScore = false;
  state.loaded = true;
  state.ready = false;
  $('btnPlay').disabled = true;
  $('btnStartExport').disabled = true;
  renderer.setNotes(song.notes);
  renderer.setMetadata(presentation.title, presentation.kicker);
  setViewMode('midi', { announce: false });

  if (song.format === 'musicxml') {
    updateLoading('Engraving complete score', 0.68);
    await yieldToPaint();
    await engraving.load(xml);
    if (token !== loadToken) return;
    engraving.setPerformance(song.notes);
    updateLoading('Aligning notation and playback', 0.82);
    state.hasScore = true;
    engraving.setCamera(renderer.cameraY);
    setViewMode('midi', { announce: false });
  } else {
    engraving.clear();
    setViewMode('midi', { announce: false });
  }

  $('trackKicker').textContent = presentation.kicker;
  $('trackTitle').textContent = presentation.title;
  $('infTrack').textContent = presentation.title;
  $('infFormat').textContent = song.format === 'musicxml'
    ? `MusicXML · engraved${song.repeatMeasures ? ` · ${song.repeatMeasures} repeated bars` : ''}`
    : 'MIDI performance';
  $('infNotes').textContent = (song.notatedNoteCount ?? song.notes.length).toLocaleString();
  $('infPedals').textContent = state.pedals.length ? state.pedals.length.toLocaleString() : 'none';
  $('infLength').textContent = fmt(song.duration);
  const tempoCheck = state.tempoCheck;
  const sourceTempo = tempoCheck?.adjusted && Number.isFinite(tempoCheck.sourceBpm)
    ? ` · ${t('correctedFrom')} ♩ = ${Math.round(tempoCheck.sourceBpm)}`
    : '';
  $('infTempo').textContent = tempoCheck
    ? `${[tempoCheck.marking, tempoCheck.metronomeText, `♩ = ${Math.round(song.bpm)}`].filter(Boolean).join(' · ')}${sourceTempo}`
    : `♩ = ${Math.round(song.bpm)}`;
  $('exportLength').textContent = fmt(song.duration);
  $('ctlTempo').min = Math.max(20, Math.round(song.bpm * 0.4));
  $('ctlTempo').max = Math.round(song.bpm * 2);
  setTempo(song.bpm);
  seek(0);

  updateLoading('Preparing upright piano', 0.84);
  await piano.warm(song.notes, (done, total) => {
    if (token === loadToken && total) updateLoading(`Preparing upright piano · ${done}/${total}`, 0.84 + done / total * 0.14);
  });
  if (token !== loadToken) return;

  state.ready = true;
  $('btnPlay').disabled = false;
  $('btnStartExport').disabled = !globalThis.VideoEncoder || !globalThis.AudioEncoder;
  $('engineNote').textContent = piano.sampled ? `Upright KW · ${piano.buffers.size} samples` : 'Modeled piano';
  finishLoading();
  toast(piano.sampled ? `${presentation.title} is ready` : 'Using the modeled piano engine');
}

async function loadMidiSong(buffer, name) {
  if ($('loadingOverlay').hidden) showLoading(name);
  try {
    updateLoading('Reading MIDI events', 0.5);
    await yieldToPaint();
    const song = parseMidi(buffer);
    updateLoading('Building performance', 0.64);
    song.format = 'midi';
    await applySong(song, name);
  } catch (error) {
    hideLoading();
    toast(`Could not read ${name} — ${error.message}`);
  }
}

async function loadXMLSong(buffer, name) {
  if ($('loadingOverlay').hidden) showLoading(name);
  try {
    updateLoading(/\.mxl$/i.test(name) ? 'Decompressing MusicXML' : 'Reading MusicXML', 0.46);
    await yieldToPaint();
    const xml = readMusicXML(buffer, name);
    updateLoading('Interpreting notation and repeats', 0.55);
    await yieldToPaint();
    const song = parseMusicXML(xml);
    const tempoCheck = song.tempoChecks?.[0];
    updateLoading(tempoCheck ? `Checking ${tempoCheck.tempoName} tempo · ${Math.round(song.bpm)} bpm` : 'Checking written tempo', 0.61);
    await yieldToPaint();
    updateLoading('Building synchronized timeline', 0.64);
    await applySong(song, name, xml);
  } catch (error) {
    hideLoading();
    toast(`Could not read ${name} — ${error.message}`);
  }
}

async function loadFile(file) {
  if (state.exporting) return;
  if (!file) return;
  if (!/\.(mid|midi|xml|musicxml|mxl)$/i.test(file.name)) {
    toast(`${file.name} is not a MIDI or MusicXML score.`);
    return;
  }
  showLoading(file.name, 'Opening score', 0.02);
  try {
    const buffer = await readFileWithProgress(file);
    if (/\.(xml|musicxml|mxl)$/i.test(file.name)) await loadXMLSong(buffer, file.name);
    else await loadMidiSong(buffer, file.name);
  } catch (error) {
    hideLoading();
    toast(`Could not open ${file.name} — ${error.message}`);
  }
}

async function loadDefault() {
  const bank = globalThis.SCORELINE_BANK;
  showLoading(bank?.musicxmlName || DEFAULT_MUSICXML, 'Opening included score', 0.08);
  try {
    if (bank?.musicxml) {
      const binary = atob(bank.musicxml);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      await loadXMLSong(bytes.buffer, bank.musicxmlName || DEFAULT_MUSICXML);
    } else {
      const response = await fetch(encodeURIComponent(DEFAULT_MUSICXML));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await loadXMLSong(await response.arrayBuffer(), DEFAULT_MUSICXML);
    }
  } catch (error) {
    hideLoading();
    $('trackKicker').textContent = 'No score loaded';
    $('trackTitle').textContent = 'Drop a MIDI or MusicXML score anywhere';
    toast(`Drop a score file to begin · ${error.message}`);
  }
}

function closePanels() {
  closePaletteMenu();
  for (const [button, panel] of Object.entries(panels)) {
    $(panel).hidden = true;
    $(button).classList.remove('on');
    $(button).setAttribute('aria-expanded', 'false');
  }
}

function setSettingsDensity(value) {
  settingsDensity = Math.max(0, Math.min(2, value));
  $('panelSettings').dataset.density = String(settingsDensity);
  $('btnSettingsTighter').disabled = settingsDensity >= 2;
  $('btnSettingsLooser').disabled = settingsDensity <= 0;
}

function setImmersive(active) {
  if (active) document.body.classList.add('intro-complete');
  document.body.classList.toggle('immersive', active);
}

function resetImmersiveTimer() {
  if (state.exporting) {
    setImmersive(true);
    return;
  }
  setImmersive(false);
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const panelOpen = Object.values(panels).some((id) => !$(id).hidden);
    if (!panelOpen || state.exporting) setImmersive(true);
  }, IDLE_DELAY);
}

function syncExportProgress(percent) {
  const rounded = Math.min(100, Math.round(percent));
  const elapsed = exportSession?.startedAt ? Math.max(0, (performance.now() - exportSession.startedAt) / 1000) : 0;
  const estimate = percent > 1 ? elapsed / (percent / 100) : 0;
  const remaining = Math.max(0, estimate - elapsed);
  const timing = elapsed > 0
    ? `${fmt(elapsed)} elapsed${percent > 1 && percent < 100 ? ` · ~${fmt(remaining)} left` : ''}`
    : 'starting';
  $('exportPercent').textContent = `${rounded}% · ${timing}`;
  $('exportFill').style.width = `${rounded}%`;
  $('recordingText').textContent = `Rendering · ${rounded}% · ${fmt(elapsed)} elapsed`;
}

function restoreAfterExport(session) {
  state.exporting = false;
  exportSession = null;
  renderer.xmlMode = session.rendererXmlMode;
  renderer.exporting = false;
  renderer.offlineRendering = false;
  renderer.playing = false;
  renderer.windowSec = session.renderState.windowSec;
  renderer.playheadRatio = session.renderState.playheadRatio;
  renderer.noteScale = session.renderState.noteScale;
  renderer.curveAmount = session.renderState.curveAmount;
  renderer.spread = session.renderState.spread;
  renderer.setOutputSize(null);
  engraving.clearHighlights();
  document.body.classList.remove('exporting', 'export-locked', 'immersive', `export-${session.layout}`, `export-${session.exportMode}`);
  $('recordingBadge').hidden = true;
  $('btnStartExport').hidden = false;
  $('btnCancelExport').hidden = true;
  $('btnCancelExport').disabled = false;
  $('recordingText').textContent = 'RENDERING';
  $('exportProgress').hidden = true;
  seek(session.resumeAt);
  resetImmersiveTimer();
}

async function startExport() {
  if (!state.loaded || !state.ready || state.exporting) return;
  state.lastExport = { status: 'preflight' };
  await detectLocalExportService();

  if (!localExportAvailable && globalThis.showDirectoryPicker && !exportDirectory) {
    const selected = await chooseExportFolder();
    if (!selected) return;
  }

  const resumeAt = songTime();
  const rendererXmlMode = renderer.xmlMode;
  const exportMode = rendererXmlMode ? 'score' : 'midi';
  const layout = document.querySelector('input[name="exportLayout"]:checked')?.value || 'landscape';
  const fps = Number(document.querySelector('input[name="exportFps"]:checked')?.value || 30);
  const preset = EXPORT_PRESETS[layout] || EXPORT_PRESETS.landscape;
  if (!localRenderAvailable && !await canEncodeWebM(preset.width, preset.height, fps)) {
    const error = 'The browser cannot encode this video and the local FFmpeg renderer is not connected';
    state.lastExport = { status: 'error', error };
    toast('Open Scoreline.command, then export again. The standalone browser encoder is unavailable.');
    return;
  }
  const renderState = {
    windowSec: renderer.windowSec,
    playheadRatio: renderer.playheadRatio,
    noteScale: renderer.noteScale,
    curveAmount: renderer.curveAmount,
    spread: renderer.spread,
  };
  const composition = EXPORT_COMPOSITION[layout] || EXPORT_COMPOSITION.landscape;
  pause();
  seek(0);
  renderer.exporting = !rendererXmlMode;
  renderer.offlineRendering = !rendererXmlMode;
  renderer.exportLayout = layout;
  renderer.windowSec = clampExportValue(renderState.windowSec, composition.windowMin, composition.windowMax);
  renderer.playheadRatio = composition.playheadRatio;
  renderer.noteScale = clampExportValue(renderState.noteScale, composition.noteMin, composition.noteMax);
  renderer.spread = clampExportValue(renderState.spread, composition.spreadMin, composition.spreadMax);
  renderer.curveAmount = Math.min(renderState.curveAmount, composition.curveMax);
  renderer.playing = !rendererXmlMode;
  renderer.offlineTime = 0;
  renderer.lastVisualTime = 0;
  renderer.setOutputSize(preset);
  if (!rendererXmlMode) {
    renderer.settleFrame(0);
    renderer.draw(0);
  }
  state.exporting = true;
  document.body.classList.add('exporting', 'export-locked', 'immersive', `export-${layout}`, `export-${exportMode}`);
  $('recordingBadge').hidden = false;
  $('btnStartExport').hidden = true;
  $('btnCancelExport').hidden = false;
  $('exportProgress').hidden = false;
  $('exportStatus').textContent = 'Preparing offline render';
  syncExportProgress(0);

  const controller = new AbortController();
  const playbackRate = rate();
  const outputDuration = state.duration / playbackRate + 0.85;
  const session = exportSession = {
    controller, resumeAt, rendererXmlMode, exportMode, layout, fps, renderState,
    frameSource: null, cancelled: false, startedAt: performance.now(),
  };
  syncExportProgress(0);
  try {
    // The engraved score renders offline exactly like the MIDI view: the SVG is
    // rasterized locally, so no tab-capture permission is ever requested.
    if (rendererXmlMode) {
      session.frameSource = await engraving.createOfflineRenderer({
        canvas,
        width: preset.width,
        height: preset.height,
        layout,
        playheadRatio: composition.playheadRatio,
        tempoMap: state.tempoMap,
        playbackMap: state.playbackMap,
        durationBeat: state.durationBeat,
        palette: renderer.palette,
        brightMode: renderer.brightMode,
        title: state.displayTitle,
        author: state.displayAuthor,
        pedalStrength: renderer.pedalAmount,
        signal: controller.signal,
      });
    }
    if (controller.signal.aborted) throw new DOMException('Rendering cancelled', 'AbortError');

    $('exportStatus').textContent = 'Rendering piano audio';
    syncExportProgress(4);
    const audioBuffer = await piano.renderOffline(
      state.notes,
      state.duration,
      playbackRate,
      (progress) => syncExportProgress(3 + progress * 29),
      controller.signal,
    );
    if (controller.signal.aborted) throw new DOMException('Rendering cancelled', 'AbortError');

    $('exportStatus').textContent = 'Rendering video frames';
    const safeName = state.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'scoreline';
    const extension = localRenderAvailable ? 'mp4' : 'webm';
    const filename = `${safeName}-scoreline-${exportMode}-${layout}-${fps}fps.${extension}`;
    const drawFrame = async (outputTime) => {
      const sourceTime = Math.min(state.duration, outputTime * playbackRate);
      const pedalDown = pedalVisualStateAt(sourceTime);
      document.body.classList.toggle('pedal-down', pedalDown);
      if (rendererXmlMode) return session.frameSource.paint(sourceTime, pedalDown);
      renderer.offlineTime = outputTime;
      renderer.setPedal(pedalDown);
      renderer.draw(sourceTime);
      return canvas;
    };

    let saved;
    let renderedBytes = 0;
    if (localRenderAvailable) {
      saved = await renderLocalVideo({
        width: preset.width,
        height: preset.height,
        fps,
        duration: outputDuration,
        filename,
        audioBuffer,
        signal: controller.signal,
        onProgress: (progress) => syncExportProgress(32 + progress * 66),
        drawFrame,
      });
      renderedBytes = saved.bytes;
    } else {
      const blob = await renderWebM({
        width: preset.width,
        height: preset.height,
        fps,
        duration: outputDuration,
        audioBuffer,
        signal: controller.signal,
        onProgress: (progress) => syncExportProgress(32 + progress * 66),
        drawFrame,
      });
      if (controller.signal.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
      $('exportStatus').textContent = localExportAvailable ? 'Validating and saving locally' : 'Saving rendered video';
      syncExportProgress(99);
      saved = await saveExportBlob(blob, filename, controller.signal);
      renderedBytes = blob.size;
    }
    syncExportProgress(100);
    state.lastExport = {
      status: 'complete',
      method: saved.method,
      path: saved.path,
      filename,
      bytes: renderedBytes,
      fps,
      layout,
      mode: exportMode,
    };
    toast(saved.method === 'download' ? 'Rendered video downloaded.' : `Rendered video saved to ${saved.path}.`);
  } catch (error) {
    if (error.name === 'AbortError') {
      state.lastExport = { status: 'cancelled' };
      toast('Video render cancelled.');
    } else {
      state.lastExport = { status: 'error', error: error.message };
      toast(`Could not render video — ${error.message}`);
    }
  } finally {
    await session.frameSource?.stop();
    restoreAfterExport(session);
  }
}

async function detectLocalExportService() {
  if (localExportCheck) return localExportCheck;
  const localHost = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
  if (!localHost) return false;

  localExportCheck = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);
    try {
      const response = await fetch('/api/export-status', { cache: 'no-store', signal: controller.signal });
      const status = response.ok ? await response.json() : null;
      localExportAvailable = Boolean(status?.available && status?.localOnly);
      localRenderAvailable = Boolean(localExportAvailable && status?.localRenderer);
    } catch {
      localExportAvailable = false;
      localRenderAvailable = false;
    } finally {
      clearTimeout(timeout);
      const button = $('btnChooseExportFolder');
      button.hidden = localExportAvailable;
      button.textContent = globalThis.showDirectoryPicker ? t('chooseFolder') : t('useDownloads');
      $('btnStartExport').disabled = !localRenderAvailable && (!globalThis.VideoEncoder || !globalThis.AudioEncoder);
      syncExportOptionsUI();
    }
    return localExportAvailable;
  })();
  return localExportCheck;
}

async function chooseExportFolder() {
  if (!globalThis.showDirectoryPicker) {
    exportDirectory = null;
    exportDirectoryLabel = '';
    syncExportOptionsUI();
    toast('Folder access is unavailable here. Videos will use Browser Downloads.');
    return false;
  }

  try {
    const parent = await globalThis.showDirectoryPicker({
      id: 'scoreline-export-parent',
      mode: 'readwrite',
      startIn: 'downloads',
    });
    if (parent.queryPermission && await parent.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      const permission = await parent.requestPermission({ mode: 'readwrite' });
      if (permission !== 'granted') throw new Error('Write permission was not granted');
    }
    exportDirectory = await parent.getDirectoryHandle('exports', { create: true });
    exportDirectoryLabel = `${parent.name}/exports`;
    syncExportOptionsUI();
    toast(`Videos will be saved to ${exportDirectoryLabel}.`);
    return true;
  } catch (error) {
    if (error.name !== 'AbortError') toast(`Could not use that folder — ${error.message}`);
    return false;
  }
}

async function saveExportBlob(blob, filename, signal) {
  if (!(blob instanceof Blob) || blob.size < 64 || blob.type !== 'video/webm') {
    throw new Error('The renderer produced an invalid or empty WebM file');
  }

  if (localExportAvailable) {
    try {
      const response = await fetch('/api/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'video/webm',
          'X-Scoreline-Filename': filename,
        },
        body: blob,
        signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || `Local service returned ${response.status}`);
      return { method: 'local', path: result.relativePath || `exports/${result.filename || filename}` };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      localExportAvailable = false;
      localRenderAvailable = false;
      localExportCheck = null;
      syncExportOptionsUI();
      toast(`Local save failed — ${error.message}. Using a browser fallback.`);
    }
  }

  if (exportDirectory) {
    try {
      const file = await exportDirectory.getFileHandle(filename, { create: true });
      const writable = await file.createWritable();
      await writable.write(blob);
      await writable.close();
      return { method: 'folder', path: `${exportDirectoryLabel}/${filename}` };
    } catch (error) {
      toast(`Could not write to ${exportDirectoryLabel}; using Browser Downloads instead.`);
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { method: 'download', path: filename };
}

function finishExport(cancelled) {
  if (!exportSession) return;
  exportSession.cancelled = cancelled;
  if (cancelled && !exportSession.controller.signal.aborted) {
    $('exportStatus').textContent = 'Cancelling render…';
    $('recordingText').textContent = 'CANCELLING';
    $('btnCancelExport').disabled = true;
  }
  exportSession.controller.abort();
}

$('fileInput').addEventListener('change', (event) => {
  loadFile(event.target.files[0]);
  event.target.value = '';
});
$('btnMidiMode').addEventListener('click', () => setViewMode('midi'));
$('btnScoreMode').addEventListener('click', () => setViewMode('score'));
$('btnOpen').addEventListener('click', () => $('fileInput').click());
$('btnPlay').addEventListener('click', toggle);
$('btnStartExport').addEventListener('click', startExport);
$('btnChooseExportFolder').addEventListener('click', chooseExportFolder);
$('btnCancelExport').addEventListener('click', () => finishExport(true));
$('recordingBadge').addEventListener('click', () => finishExport(true));

let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  event.preventDefault();
  if (state.exporting) return;
  dragDepth++;
  $('dropHint').classList.add('show');
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget || --dragDepth <= 0) {
    dragDepth = 0;
    $('dropHint').classList.remove('show');
  }
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  if (state.exporting) return;
  dragDepth = 0;
  $('dropHint').classList.remove('show');
  loadFile(event.dataTransfer.files[0]);
});

const scrub = $('scrub');
let scrubbing = false;
let resumeAfterScrub = false;
const scrubTo = (clientX) => {
  const rect = scrub.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  seek(ratio * state.duration);
};
scrub.addEventListener('pointerdown', (event) => {
  if (!state.loaded || state.exporting) return;
  resumeAfterScrub = state.playing;
  if (resumeAfterScrub) pause();
  scrubbing = true;
  scrub.setPointerCapture(event.pointerId);
  scrubTo(event.clientX);
});
scrub.addEventListener('pointermove', (event) => { if (scrubbing) scrubTo(event.clientX); });
const finishScrub = () => {
  if (!scrubbing) return;
  scrubbing = false;
  if (resumeAfterScrub) play();
  resumeAfterScrub = false;
};
scrub.addEventListener('pointerup', finishScrub);
scrub.addEventListener('pointercancel', finishScrub);

const panels = { btnExport: 'panelExport', btnSettings: 'panelSettings', btnInfo: 'panelInfo' };
for (const [button, panel] of Object.entries(panels)) {
  $(button).addEventListener('click', () => {
    const willShow = $(panel).hidden;
    closePanels();
    $(panel).hidden = !willShow;
    $(button).classList.toggle('on', willShow);
    $(button).setAttribute('aria-expanded', String(willShow));
    resetImmersiveTimer();
  });
}
for (const button of document.querySelectorAll('[data-close-panel]')) button.addEventListener('click', () => {
  const panel = button.closest('.panel');
  if (!panel) return;
  panel.hidden = true;
  const trigger = Object.entries(panels).find(([, id]) => id === panel.id)?.[0];
  if (trigger) {
    $(trigger).classList.remove('on');
    $(trigger).setAttribute('aria-expanded', 'false');
  }
  resetImmersiveTimer();
});
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.panel, .tools')) closePanels();
});

$('btnSettingsTighter').addEventListener('click', () => setSettingsDensity(settingsDensity + 1));
$('btnSettingsLooser').addEventListener('click', () => setSettingsDensity(settingsDensity - 1));
for (const fold of document.querySelectorAll('.settings-fold')) {
  fold.addEventListener('click', () => {
    const section = fold.closest('.settings-section');
    const collapsed = section.classList.toggle('collapsed');
    fold.setAttribute('aria-expanded', String(!collapsed));
    fold.querySelector('i').textContent = collapsed ? '+' : '−';
  });
}
setSettingsDensity(0);

const bind = (id, label, apply, format) => {
  const element = $(id);
  const run = () => {
    const value = Number(element.value);
    apply(value);
    if (label) $(label).textContent = format(value);
    invalidate();
  };
  element.addEventListener('input', run);
  run();
};

bind('ctlTempo', 'valTempo', setTempo, (value) => `${value} bpm`);
bind('ctlVolume', 'valVolume', (value) => piano.setVolume(value / 100), (value) => `${value}%`);
bind('ctlTone', 'valTone', (value) => piano.setTone(value / 100), (value) => `${value}%`);
bind('ctlRoom', 'valRoom', (value) => piano.setRoom(value / 100), (value) => `${value}%`);
bind('ctlWindow', 'valWindow', (value) => { renderer.windowSec = value; }, (value) => `${value.toFixed(1)}s`);
bind('ctlZoom', 'valZoom', (value) => {
  renderer.zoom = value / 100;
  engraving.setZoom(value / 100);
}, (value) => `${value}%`);
bind('ctlSpread', 'valSpread', (value) => { renderer.spread = value; }, (value) => value.toFixed(2));
bind('ctlHead', 'valHead', (value) => { renderer.playheadRatio = value / 100; }, (value) => `${value}%`);
bind('ctlSize', 'valSize', (value) => { renderer.noteScale = value; }, (value) => `${value.toFixed(2)}×`);
bind('ctlPlayedSize', 'valPlayedSize', (value) => { renderer.playedEnlarge = value; }, (value) => `${value.toFixed(2)}×`);
bind('ctlGlow', 'valGlow', (value) => { renderer.glowAmount = value / 100; }, (value) => `${value}%`);
bind('ctlFade', 'valFade', (value) => { renderer.fadeSec = value; }, (value) => `${value.toFixed(1)}s`);
bind('ctlPedal', 'valPedal', (value) => {
  renderer.pedalAmount = value / 100;
  document.documentElement.style.setProperty('--pedal-strength', String(value / 100));
}, (value) => `${value}%`);
bind('ctlCamera', 'valCamera', (value) => {
  renderer.cameraY = value;
  engraving.setCamera(value);
}, (value) => `${value > 0 ? '+' : ''}${value}px`);

$('ctlStaff').addEventListener('change', (event) => { renderer.fullStaff = event.target.checked; invalidate(); });
$('ctlClefs').addEventListener('change', (event) => { renderer.setClefsVisible(event.target.checked); invalidate(); });
$('ctlPlayheadBrush').addEventListener('change', (event) => { renderer.setPlayheadBrush(event.target.value); invalidate(); });
$('ctlFlow').addEventListener('change', (event) => {
  renderer.flowMode = event.target.value;
  renderer.curveAmount = event.target.value === 'horizontal' ? 0 : 1;
  invalidate();
});

function syncThemeUI() {
  const bright = renderer.brightMode;
  $('btnTheme').setAttribute('aria-pressed', String(bright));
  $('btnTheme').setAttribute('aria-label', bright ? t('switchDark') : t('switchBright'));
  $('themeLabel').textContent = bright ? t('bright') : t('dark');
  $('themeColor').content = bright ? '#f1efe9' : '#08090b';
}

$('btnTheme').addEventListener('click', (event) => {
  const buttonRect = event.currentTarget.getBoundingClientRect();
  const originX = buttonRect.left + buttonRect.width * 0.5;
  const originY = buttonRect.top + buttonRect.height * 0.5;
  const radius = Math.hypot(
    Math.max(originX, window.innerWidth - originX),
    Math.max(originY, window.innerHeight - originY),
  );
  document.documentElement.style.setProperty('--theme-origin-x', `${originX}px`);
  document.documentElement.style.setProperty('--theme-origin-y', `${originY}px`);
  document.documentElement.style.setProperty('--theme-reveal-radius', `${Math.ceil(radius)}px`);
  document.documentElement.style.setProperty('--theme-fallback-color', renderer.brightMode ? '#f1efe9' : '#08090b');

  const applyTheme = () => {
    const bright = !renderer.brightMode;
    renderer.brightMode = bright;
    document.body.classList.toggle('bright', bright);
    syncThemeUI();
    syncPaletteColors();
    syncExportOptionsUI();
    invalidate();
    engraving.sync(state.time, state.tempoMap, state.playbackMap, renderer.playheadRatio, state.durationBeat, renderer.palette, renderer.brightMode, state.playing);
    renderer.draw(state.time);
  };

  clearTimeout(themeTransitionTimer);
  document.body.classList.remove('theme-transition');
  void document.body.offsetWidth;
  document.body.classList.add('theme-transition');
  const request = ++themeTransitionRequest;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (document.startViewTransition && !reducedMotion) {
    document.body.classList.add('theme-transition-native');
    const transition = document.startViewTransition(applyTheme);
    transition.ready.then(() => document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${originX}px ${originY}px)`,
          `circle(${Math.ceil(radius)}px at ${originX}px ${originY}px)`,
        ],
      },
      {
        duration: 360,
        easing: 'cubic-bezier(.2, .78, .18, 1)',
        fill: 'both',
        pseudoElement: '::view-transition-new(root)',
      },
    )).catch(() => {});
    transition.finished.finally(() => {
      if (request !== themeTransitionRequest) return;
      document.body.classList.remove('theme-transition', 'theme-transition-native');
    });
  } else {
    applyTheme();
    themeTransitionTimer = setTimeout(() => {
      if (request === themeTransitionRequest) document.body.classList.remove('theme-transition');
    }, reducedMotion ? 1 : 350);
  }
});
$('ctlScoreColor').addEventListener('change', (event) => {
  engraving.setColorMode(event.target.value);
  invalidate();
});
$('ctlTimeline').addEventListener('change', (event) => {
  document.body.classList.toggle('keep-timeline', event.target.checked);
});
const syncAutoFrameControl = () => {
  const enabled = $('ctlAutoFrame').checked;
  renderer.setAutoFrame(enabled);
  engraving.setAutoFrame(enabled);
  $('ctlZoom').disabled = enabled;
  $('btnZoomOut').disabled = enabled;
  $('btnZoomIn').disabled = enabled;
  $('valZoom').textContent = enabled ? t('auto') : `${$('ctlZoom').value}%`;
  document.body.classList.toggle('manual-framing', !enabled);
  invalidate();
};
$('ctlAutoFrame').addEventListener('change', syncAutoFrameControl);
syncAutoFrameControl();
$('btnCameraReset').addEventListener('click', () => {
  $('ctlCamera').value = 0;
  $('ctlCamera').dispatchEvent(new Event('input'));
});

const paletteOrder = [
  'mono', 'porcelain', 'duet',
  'signal', 'crimson', 'marine',
  'orchid', 'forest', 'verdigris', 'lagoon',
  'ember', 'solstice', 'sakura',
  'nocturne', 'ultraviolet', 'aurora', 'cobalt', 'lime',
];
const syncPaletteColors = () => {
  const { treble, bass } = renderer.palette;
  document.body.style.setProperty('--palette-a', treble.join(' '));
  document.body.style.setProperty('--palette-b', bass.join(' '));
};

function syncPaletteLanguage() {
  for (const option of $('paletteMenu').querySelectorAll('[data-palette]')) {
    option.querySelector('span').textContent = paletteLabel(option.dataset.palette);
  }
  const categories = ['essential', 'contrast', 'botanical', 'warm', 'electric'];
  for (const category of categories) {
    const heading = document.querySelector(`[data-palette-category="${category}"]`);
    if (heading) heading.textContent = t(category);
  }
}

function setLanguage(language) {
  state.language = language === 'zh' ? 'zh' : 'en';
  document.documentElement.lang = state.language === 'zh' ? 'zh-CN' : 'en';
  document.body.classList.toggle('lang-zh', state.language === 'zh');
  $('ctlLanguage').value = state.language;
  if (!state.loaded) $('trackKicker').textContent = t('nowPlaying');
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  syncPaletteLanguage();
  syncThemeUI();
  syncAutoFrameControl();
  $('btnPalette').title = t('chooseColors');
  $('btnPalette').setAttribute('aria-label', t('chooseColors'));
  $('paletteMenu').setAttribute('aria-label', t('notePalettes'));
  $('btnExport').title = t('exportVideo');
  $('btnExport').setAttribute('aria-label', t('exportVideo'));
  $('btnOpen').title = t('openScore');
  $('btnOpen').setAttribute('aria-label', t('openScore'));
  $('btnInfo').title = t('guideShortcuts');
  $('btnInfo').setAttribute('aria-label', t('guideShortcuts'));
  $('btnSettings').title = t('controls');
  $('btnSettings').setAttribute('aria-label', t('controls'));
  $('btnPlay').setAttribute('aria-label', state.playing ? t('pause') : t('play'));
  $('scrub').setAttribute('aria-label', t('songPosition'));
  document.querySelector('.transport').setAttribute('aria-label', t('playbackControls'));
  document.querySelector('.chrome').setAttribute('aria-label', t('appControls'));
  $('engravingViewport').setAttribute('aria-label', t('engravedScore'));
  $('stage').setAttribute('aria-label', t('animatedScore'));
  syncTransport();
  syncExportModeUI();
  syncExportOptionsUI();
  invalidate();
}

const setPalette = (name) => {
  if (!paletteOrder.includes(name)) name = paletteOrder[0];
  renderer.paletteName = name;
  document.body.dataset.palette = name;
  syncPaletteColors();
  for (const option of $('paletteMenu').querySelectorAll('[data-palette]')) {
    option.setAttribute('aria-selected', String(option.dataset.palette === name));
  }
  syncExportOptionsUI();
  invalidate();
};
$('ctlLanguage').addEventListener('change', (event) => setLanguage(event.target.value));
const closePaletteMenu = () => {
  $('paletteMenu').hidden = true;
  $('btnPalette').classList.remove('on');
  $('btnPalette').setAttribute('aria-expanded', 'false');
};
const openPaletteMenu = () => {
  closePanels();
  $('paletteMenu').hidden = false;
  $('btnPalette').classList.add('on');
  $('btnPalette').setAttribute('aria-expanded', 'true');
  resetImmersiveTimer();
};
$('btnPalette').addEventListener('click', (event) => {
  event.stopPropagation();
  if ($('paletteMenu').hidden) openPaletteMenu();
  else closePaletteMenu();
});
for (const option of $('paletteMenu').querySelectorAll('[data-palette]')) {
  option.addEventListener('click', () => {
    setPalette(option.dataset.palette);
    closePaletteMenu();
    toast(`${t('colors')} · ${paletteLabel(option.dataset.palette)}`);
  });
}
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.palette-picker')) closePaletteMenu();
});
setPalette('mono');
setLanguage('en');

$('btnSettingsReset').addEventListener('click', () => {
  const setInput = (id, value) => {
    const element = $(id);
    element.value = String(value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const setChoice = (id, value) => {
    const element = $(id);
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = String(value);
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };

  setInput('ctlTempo', Math.round(state.baseBpm || 120));
  setInput('ctlVolume', 78);
  setInput('ctlTone', 58);
  setInput('ctlRoom', 18);
  setInput('ctlPedal', 150);
  setInput('ctlGlow', 85);
  setInput('ctlFade', 2.8);
  setInput('ctlWindow', 4.5);
  setInput('ctlZoom', 100);
  setInput('ctlSpread', 0.75);
  setInput('ctlHead', 50);
  setInput('ctlSize', 1);
  setInput('ctlPlayedSize', 1.35);
  setInput('ctlCamera', 0);
  setChoice('ctlTimeline', false);
  setChoice('ctlScoreColor', 'clef');
  setChoice('ctlAutoFrame', true);
  setChoice('ctlStaff', true);
  setChoice('ctlClefs', true);
  setChoice('ctlPlayheadBrush', 'clefs');
  setChoice('ctlFlow', 'horizontal');
  setPalette('mono');
  setViewMode('midi', { announce: false });
  renderer.brightMode = true;
  document.body.classList.add('bright');
  syncThemeUI();
  syncPaletteColors();
  syncExportOptionsUI();
  setSettingsDensity(0);
  for (const section of document.querySelectorAll('.settings-section')) {
    section.classList.remove('collapsed');
    const fold = section.querySelector('.settings-fold');
    if (fold) {
      fold.setAttribute('aria-expanded', 'true');
      fold.querySelector('i').textContent = '−';
    }
  }
  setLanguage('en');
  engraving.sync(state.time, state.tempoMap, state.playbackMap, renderer.playheadRatio, state.durationBeat, renderer.palette, renderer.brightMode, state.playing);
  invalidate();
  toast(t('defaultsRestored'));
});

const setZoom = (value) => {
  if ($('ctlAutoFrame').checked) {
    $('ctlAutoFrame').checked = false;
    syncAutoFrameControl();
  }
  const zoom = Math.max(45, Math.min(150, Math.round(value / 5) * 5));
  $('ctlZoom').value = zoom;
  $('valZoom').textContent = `${zoom}%`;
  renderer.zoom = zoom / 100;
  engraving.setZoom(zoom / 100);
  invalidate();
};
$('btnZoomOut').addEventListener('click', () => setZoom(Number($('ctlZoom').value) - 5));
$('btnZoomIn').addEventListener('click', () => setZoom(Number($('ctlZoom').value) + 5));

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('paletteMenu').hidden) {
    closePaletteMenu();
    return;
  }
  if (event.key === 'Escape' && state.exporting) {
    finishExport(true);
    return;
  }
  if (state.exporting) {
    event.preventDefault();
    return;
  }
  if (event.key === 'Escape' && Object.values(panels).some((id) => !$(id).hidden)) {
    closePanels();
    return;
  }
  if (['INPUT', 'BUTTON', 'SELECT'].includes(event.target.tagName)) return;
  const resizeWindow = (delta) => {
    const value = Math.max(1.5, Math.min(12, renderer.windowSec + delta));
    renderer.windowSec = value;
    $('ctlWindow').value = value;
    $('valWindow').textContent = `${value.toFixed(1)}s`;
    invalidate();
  };
  const moveCamera = (delta) => {
    const next = Math.max(-180, Math.min(180, Number($('ctlCamera').value) + delta));
    $('ctlCamera').value = next;
    $('ctlCamera').dispatchEvent(new Event('input'));
  };
  switch (event.key) {
    case ' ': event.preventDefault(); toggle(); break;
    case 'ArrowLeft': seek(songTime() - 5); break;
    case 'ArrowRight': seek(songTime() + 5); break;
    case 'ArrowUp': event.preventDefault(); moveCamera(-12); break;
    case 'ArrowDown': event.preventDefault(); moveCamera(12); break;
    case '[': event.preventDefault(); resizeWindow(-0.5); break;
    case ']': event.preventDefault(); resizeWindow(0.5); break;
    case '+': case '=': event.preventDefault(); setZoom(Number($('ctlZoom').value) + 5); break;
    case '-': case '_': event.preventDefault(); setZoom(Number($('ctlZoom').value) - 5); break;
    case '?': event.preventDefault(); if ($('panelInfo').hidden) $('btnInfo').click(); break;
  }
});

window.addEventListener('resize', () => { renderer.resize(); engraving.resize(); invalidate(); });
window.addEventListener('pointermove', resetImmersiveTimer, { passive: true });
window.addEventListener('pointerdown', resetImmersiveTimer, { passive: true });
window.addEventListener('keydown', resetImmersiveTimer, { passive: true });
document.addEventListener('visibilitychange', () => {
  // The interval scheduler keeps audio accurate in background tabs; repaint as
  // soon as the score becomes visible again.
  if (!document.hidden) invalidate();
});

const offlineExportSupported = Boolean(globalThis.VideoEncoder && globalThis.AudioEncoder);
$('btnStartExport').disabled = !offlineExportSupported;
$('btnChooseExportFolder').textContent = globalThis.showDirectoryPicker ? t('chooseFolder') : t('useDownloads');
for (const option of document.querySelectorAll('input[name="exportLayout"]')) {
  option.addEventListener('change', () => {
    const preset = EXPORT_PRESETS[option.value] || EXPORT_PRESETS.landscape;
    if (option.checked) {
      $('exportFrame').textContent = preset.label;
      syncExportOptionsUI();
    }
  });
}
for (const option of document.querySelectorAll('input[name="exportFps"]')) {
  option.addEventListener('change', syncExportOptionsUI);
}
syncExportOptionsUI();
detectLocalExportService();

globalThis.scoreline = { state, piano, renderer, engraving, loadFile, seek, setTempo, setViewMode, startExport, cancelExport: () => finishExport(true) };

syncTransport();
resetImmersiveTimer();
piano.loadMapping().then(loadDefault);
