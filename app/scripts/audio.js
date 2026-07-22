// Sampled upright piano with a small acoustic signal chain. The embedded build
// stays fully offline; the oscillator model is only used when samples fail.

import { parseSfz, selectRegion } from './sfz.js';

const SFZ_URL = 'assets/piano/UprightPianoKW-20220221.sfz';
const SFZ_BASE = 'assets/piano/';
const MAX_VOICES = 160;
const ATTACK = 0.0035;
const RETRIGGER_FADE = 0.028;

function base64ToBuffer(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function makeRoomImpulse(ctx, seconds = 1.35) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  // Deterministic noise keeps exports repeatable while creating a restrained,
  // warm room tail rather than an obvious synthetic echo.
  let seed = 0x51f15e;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      smooth = smooth * 0.72 + noise() * 0.28;
      const early = i === Math.floor(ctx.sampleRate * (0.017 + channel * 0.004)) ? 0.42 : 0;
      data[i] = smooth * Math.pow(1 - t, 3.2) * 0.55 + early;
    }
  }
  return impulse;
}

export class Piano {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.tone = null;
    this.dry = null;
    this.wet = null;
    this.room = null;
    this.limiter = null;
    this.regions = null;
    this.bank = null;
    this.buffers = new Map();
    this.pending = new Map();
    this.voices = new Set();
    this.byPitch = new Map();
    this.ready = false;
    this.sampled = false;
    this.release = 0.6;
    this.volume = 0.78;
    this.toneAmount = 0.58;
    this.roomAmount = 0.18;
  }

  ensureContext() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });

      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;

      this.tone = this.ctx.createBiquadFilter();
      this.tone.type = 'lowpass';
      this.tone.Q.value = 0.22;

      this.dry = this.ctx.createGain();
      this.dry.gain.value = 0.96;
      this.room = this.ctx.createConvolver();
      this.room.buffer = makeRoomImpulse(this.ctx);
      this.wet = this.ctx.createGain();

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -9;
      this.limiter.knee.value = 8;
      this.limiter.ratio.value = 10;
      this.limiter.attack.value = 0.004;
      this.limiter.release.value = 0.24;

      this.master.connect(this.tone);
      this.tone.connect(this.dry);
      this.dry.connect(this.limiter);
      this.tone.connect(this.room);
      this.room.connect(this.wet);
      this.wet.connect(this.limiter);
      this.limiter.connect(this.ctx.destination);
      this.setTone(this.toneAmount);
      this.setRoom(this.roomAmount);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  get currentTime() {
    return this.ctx?.currentTime || 0;
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.025);
  }

  setTone(value) {
    this.toneAmount = Math.max(0, Math.min(1, value));
    if (!this.tone) return;
    const frequency = 4200 * Math.pow(4.1, this.toneAmount);
    this.tone.frequency.setTargetAtTime(frequency, this.ctx.currentTime, 0.04);
  }

  setRoom(value) {
    this.roomAmount = Math.max(0, Math.min(0.5, value));
    if (this.wet) this.wet.gain.setTargetAtTime(this.roomAmount * 0.48, this.ctx.currentTime, 0.04);
  }

  async loadMapping() {
    if (this.regions) return this.sampled;

    const bank = globalThis.SCORELINE_BANK;
    if (bank) {
      this.bank = bank;
      this.regions = parseSfz(bank.sfz).filter((region) => bank.samples[region.sample]);
      this.release = Number(this.regions[0]?.ampeg_release) || 0.6;
      this.sampled = this.regions.length > 0;
      this.ready = true;
      return this.sampled;
    }

    try {
      const response = await fetch(SFZ_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.regions = parseSfz(await response.text());
      if (!this.regions.length) throw new Error('no regions in sfz');
      this.release = Number(this.regions[0].ampeg_release) || 0.6;
      this.sampled = true;
    } catch (error) {
      console.warn('Sample library unavailable, using modeled piano:', error.message);
      this.regions = [];
      this.sampled = false;
    }
    this.ready = true;
    return this.sampled;
  }

  async loadSample(path) {
    if (this.buffers.has(path)) return this.buffers.get(path);
    if (this.pending.has(path)) return this.pending.get(path);

    const job = (async () => {
      let bytes;
      if (this.bank) {
        const encoded = this.bank.samples[path];
        if (!encoded) throw new Error(`missing embedded sample ${path}`);
        bytes = base64ToBuffer(encoded);
      } else {
        const url = SFZ_BASE + path.split('/').map(encodeURIComponent).join('/');
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
        bytes = await response.arrayBuffer();
      }
      const buffer = await this.ensureContext().decodeAudioData(bytes);
      this.buffers.set(path, buffer);
      return buffer;
    })();

    this.pending.set(path, job);
    try {
      return await job;
    } finally {
      this.pending.delete(path);
    }
  }

  async warm(notes, onProgress) {
    await this.loadMapping();
    if (!this.sampled) return;

    const needed = new Set();
    for (const note of notes) {
      const region = selectRegion(this.regions, note.midi, note.velocity);
      if (region) needed.add(region.sample);
    }

    const paths = [...needed];
    const queue = paths.slice();
    let done = 0;
    const worker = async () => {
      while (queue.length) {
        const path = queue.shift();
        try {
          await this.loadSample(path);
        } catch (error) {
          console.warn('Sample failed:', path, error.message);
        }
        onProgress?.(++done, paths.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker));
  }

  async renderOffline(notes, duration, playbackRate = 1, onProgress, signal) {
    const sampleRate = 48_000;
    const outputDuration = duration / playbackRate + 0.85;
    const nextStartByPitch = new Map();
    const effectiveEnds = new Array(notes.length);
    for (let index = notes.length - 1; index >= 0; index--) {
      const note = notes[index];
      const next = nextStartByPitch.get(note.midi);
      effectiveEnds[index] = Number.isFinite(next) ? Math.min(note.end, next) : note.end;
      nextStartByPitch.set(note.midi, note.start);
    }

    // A single graph containing thousands of sources makes some browsers walk
    // every dormant node for the full piece. Ten-second graphs render in
    // parallel, include their own release tails, then mix into one buffer.
    const chunkDuration = 10;
    const tailWindow = 3;
    const chunkCount = Math.max(1, Math.ceil((duration / playbackRate) / chunkDuration));
    const chunkNotes = Array.from({ length: chunkCount }, () => []);
    for (let index = 0; index < notes.length; index++) {
      const chunk = Math.min(chunkCount - 1, Math.floor((notes[index].start / playbackRate) / chunkDuration));
      chunkNotes[chunk].push(index);
    }
    const outputLength = Math.ceil(outputDuration * sampleRate);
    const output = typeof AudioBuffer === 'function'
      ? new AudioBuffer({ numberOfChannels: 2, length: outputLength, sampleRate })
      : this.ensureContext().createBuffer(2, outputLength, sampleRate);
    let completed = 0;
    let nextChunk = 0;

    const renderChunk = async (chunkIndex) => {
      if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
      const chunkStart = chunkIndex * chunkDuration;
      const coreDuration = Math.min(chunkDuration, outputDuration - chunkStart);
      let neededDuration = coreDuration + tailWindow;
      for (const noteIndex of chunkNotes[chunkIndex]) {
        neededDuration = Math.max(neededDuration, effectiveEnds[noteIndex] / playbackRate - chunkStart + 2.7);
      }
      const renderDuration = Math.min(outputDuration - chunkStart, neededDuration);
      const context = new OfflineAudioContext(2, Math.max(1, Math.ceil(renderDuration * sampleRate)), sampleRate);
      const master = context.createGain();
      master.gain.value = this.volume;
      const tone = context.createBiquadFilter();
      tone.type = 'lowpass';
      tone.Q.value = 0.22;
      tone.frequency.value = 4200 * Math.pow(4.1, this.toneAmount);
      const dry = context.createGain();
      dry.gain.value = 0.96;
      const reflectionA = context.createDelay(0.1);
      const reflectionB = context.createDelay(0.1);
      const reflectionGainA = context.createGain();
      const reflectionGainB = context.createGain();
      reflectionA.delayTime.value = 0.027;
      reflectionB.delayTime.value = 0.061;
      reflectionGainA.gain.value = this.roomAmount * 0.22;
      reflectionGainB.gain.value = this.roomAmount * 0.13;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -9;
      limiter.knee.value = 8;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.24;
      master.connect(tone);
      tone.connect(dry);
      dry.connect(limiter);
      tone.connect(reflectionA);
      tone.connect(reflectionB);
      reflectionA.connect(reflectionGainA);
      reflectionB.connect(reflectionGainB);
      reflectionGainA.connect(limiter);
      reflectionGainB.connect(limiter);
      limiter.connect(context.destination);

      for (const index of chunkNotes[chunkIndex]) {
        const note = notes[index];
        const start = note.start / playbackRate - chunkStart;
        const region = this.sampled ? selectRegion(this.regions, note.midi, note.velocity) : null;
        const buffer = region ? this.buffers.get(region.sample) : null;
        const sources = [];
        if (buffer) {
          const source = context.createBufferSource();
          source.buffer = buffer;
          const center = region.pitch_keycenter ?? region.lokey ?? note.midi;
          source.playbackRate.value = Math.pow(2, (note.midi - center) / 12);
          source.detune.value = (note.midi * 17 % 7 - 3) * 0.28 + (Number(region.tune) || 0);
          if (region.loop_mode === 'loop_continuous' && Number.isFinite(region.loop_start) && Number.isFinite(region.loop_end)) {
            const loopStart = region.loop_start / buffer.sampleRate;
            const loopEnd = region.loop_end / buffer.sampleRate;
            if (loopEnd > loopStart && loopEnd <= buffer.duration) {
              source.loop = true;
              source.loopStart = loopStart;
              source.loopEnd = loopEnd;
            }
          }
          sources.push(source);
        } else {
          const fundamental = 440 * Math.pow(2, (note.midi - 69) / 12);
          for (const [multiple, level, type] of [[1, 1, 'triangle'], [2, 0.18, 'sine'], [3, 0.07, 'sine']]) {
            const oscillator = context.createOscillator();
            const partial = context.createGain();
            oscillator.type = type;
            oscillator.frequency.value = fundamental * multiple * (1 + multiple * multiple * 0.00008);
            partial.gain.value = level;
            oscillator.connect(partial);
            oscillator.outputNode = partial;
            sources.push(oscillator);
          }
        }
        const gain = context.createGain();
        const pan = context.createStereoPanner?.();
        if (pan) pan.pan.value = Math.max(-0.34, Math.min(0.34, (note.midi - 64) / 130));
        gain.connect(pan || master);
        pan?.connect(master);
        for (const source of sources) (source.outputNode || source).connect(gain);
        const normalized = Math.max(0.02, note.velocity / 127);
        const regionGain = Math.pow(10, (Number(region?.volume) || 0) / 20);
        const peak = Math.pow(normalized, 1.72) * (buffer ? 0.31 : 0.16) * regionGain;
        const hold = Math.max(0.055, (effectiveEnds[index] - note.start) / playbackRate);
        const retriggered = effectiveEnds[index] + 0.0001 < note.end;
        const tail = retriggered ? RETRIGGER_FADE : buffer ? this.release : Math.min(2.6, 0.65 + (88 - note.midi) * 0.024);
        const off = start + hold;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + ATTACK);
        gain.gain.setValueAtTime(peak, off);
        gain.gain.exponentialRampToValueAtTime(0.0001, Math.min(renderDuration, off + tail));
        for (const source of sources) {
          source.start(start);
          source.stop(Math.min(renderDuration, off + tail + 0.035));
        }
      }
      const rendered = await context.startRendering();
      const targetOffset = Math.round(chunkStart * sampleRate);
      for (let channel = 0; channel < 2; channel++) {
        const target = output.getChannelData(channel);
        const source = rendered.getChannelData(channel);
        const count = Math.min(source.length, target.length - targetOffset);
        for (let index = 0; index < count; index++) target[targetOffset + index] += source[index];
      }
      onProgress?.(++completed / chunkCount);
    };

    const worker = async () => {
      while (nextChunk < chunkCount) {
        const chunkIndex = nextChunk++;
        await renderChunk(chunkIndex);
      }
    };
    const hardware = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    await Promise.all(Array.from({ length: Math.min(hardware, chunkCount) }, worker));
    if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');

    let peak = 0;
    for (let channel = 0; channel < 2; channel++) {
      const data = output.getChannelData(channel);
      for (let index = 0; index < data.length; index++) peak = Math.max(peak, Math.abs(data[index]));
    }
    if (peak > 0.99) {
      const gain = 0.99 / peak;
      for (let channel = 0; channel < 2; channel++) {
        const data = output.getChannelData(channel);
        for (let index = 0; index < data.length; index++) data[index] *= gain;
      }
    }
    return output;
  }

  retire(voice, at) {
    if (voice.retired) return;
    voice.retired = true;
    try {
      voice.gain.gain.cancelScheduledValues(at);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.peak), at);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, at + RETRIGGER_FADE);
      for (const source of voice.sources) source.stop(at + RETRIGGER_FADE + 0.015);
    } catch {}
  }

  makeSampleVoice(region, buffer, midi) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const center = region.pitch_keycenter ?? region.lokey ?? midi;
    source.playbackRate.value = Math.pow(2, (midi - center) / 12);
    source.detune.value = (midi * 17 % 7 - 3) * 0.28 + (Number(region.tune) || 0);

    if (region.loop_mode === 'loop_continuous' && Number.isFinite(region.loop_start) && Number.isFinite(region.loop_end)) {
      const loopStart = region.loop_start / buffer.sampleRate;
      const loopEnd = region.loop_end / buffer.sampleRate;
      if (loopEnd > loopStart && loopEnd <= buffer.duration) {
        source.loop = true;
        source.loopStart = loopStart;
        source.loopEnd = loopEnd;
      }
    }
    return source;
  }

  makeModeledVoice(midi) {
    const ctx = this.ctx;
    const fundamental = 440 * Math.pow(2, (midi - 69) / 12);
    const sources = [];
    for (const [multiple, level, type] of [[1, 1, 'triangle'], [2, 0.18, 'sine'], [3, 0.07, 'sine']]) {
      const osc = ctx.createOscillator();
      const partialGain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = fundamental * multiple * (1 + multiple * multiple * 0.00008);
      partialGain.gain.value = level;
      osc.connect(partialGain);
      osc.outputNode = partialGain;
      sources.push(osc);
    }
    return sources;
  }

  noteOn(midi, velocity, when, duration) {
    const ctx = this.ensureContext();
    const start = Math.max(when || 0, ctx.currentTime);

    let liveVoices = 0;
    for (const voice of this.voices) if (!voice.retired) liveVoices++;
    if (liveVoices >= MAX_VOICES) {
      let oldest = null;
      for (const voice of this.voices) {
        if (!voice.retired && (!oldest || voice.start < oldest.start)) oldest = voice;
      }
      if (oldest) this.retire(oldest, start);
    }

    const previous = this.byPitch.get(midi);
    if (previous && !previous.retired) this.retire(previous, start);

    const region = this.sampled ? selectRegion(this.regions, midi, velocity) : null;
    const buffer = region ? this.buffers.get(region.sample) : null;
    const sources = buffer ? [this.makeSampleVoice(region, buffer, midi)] : this.makeModeledVoice(midi);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.35;
    const velocityTone = 3300 + Math.pow(velocity / 127, 0.75) * 12500;
    filter.frequency.value = Math.min(18000, region?.cutoff || velocityTone);

    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = Math.max(-0.34, Math.min(0.34, (midi - 64) / 130));
    filter.connect(gain);
    gain.connect(pan || this.master);
    if (pan) pan.connect(this.master);

    for (const source of sources) (source.outputNode || source).connect(filter);

    const normalized = Math.max(0.02, velocity / 127);
    const regionGain = Math.pow(10, (Number(region?.volume) || 0) / 20);
    const peak = Math.pow(normalized, 1.72) * (buffer ? 0.31 : 0.16) * regionGain;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + ATTACK);

    const hold = Math.max(0.055, duration || 0.5);
    const tail = buffer ? this.release : Math.min(2.6, 0.65 + (88 - midi) * 0.024);
    const off = start + hold;
    gain.gain.setValueAtTime(peak, off);
    gain.gain.exponentialRampToValueAtTime(0.0001, off + tail);

    for (const source of sources) {
      source.start(start);
      source.stop(off + tail + 0.035);
    }

    const voice = { sources, gain, midi, start, peak, retired: false };
    this.voices.add(voice);
    this.byPitch.set(midi, voice);
    let remaining = sources.length;
    for (const source of sources) {
      source.onended = () => {
        if (--remaining > 0) return;
        this.voices.delete(voice);
        if (this.byPitch.get(midi) === voice) this.byPitch.delete(midi);
        try { filter.disconnect(); gain.disconnect(); pan?.disconnect(); } catch {}
      };
    }
    return voice;
  }

  allOff() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.voices) {
      try {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setTargetAtTime(0, now, 0.012);
        for (const source of voice.sources) source.stop(now + 0.08);
      } catch {}
    }
    this.voices.clear();
    this.byPitch.clear();
  }
}
