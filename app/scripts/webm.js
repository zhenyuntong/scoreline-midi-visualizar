// Small, dependency-free WebCodecs → WebM renderer. Keeping the muxer here
// makes the standalone build fully local and avoids real-time MediaRecorder.

const webmBytes = (...values) => new Uint8Array(values);

function webmConcat(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function webmId(value) {
  const bytes = [];
  while (value > 0) {
    bytes.unshift(value & 255);
    value = Math.floor(value / 256);
  }
  return webmBytes(...bytes);
}

function webmVint(value) {
  let length = 1;
  while (length < 8 && value >= Math.pow(2, length * 7) - 1) length++;
  const output = new Uint8Array(length);
  let remaining = value;
  for (let index = length - 1; index >= 0; index--) {
    output[index] = remaining & 255;
    remaining = Math.floor(remaining / 256);
  }
  output[0] |= 1 << (8 - length);
  return output;
}

function webmUnsigned(value, minimumLength = 1) {
  const bytes = [];
  let remaining = Math.max(0, Math.round(value));
  do {
    bytes.unshift(remaining & 255);
    remaining = Math.floor(remaining / 256);
  } while (remaining || bytes.length < minimumLength);
  return new Uint8Array(bytes);
}

function webmFloat64(value) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value);
  return bytes;
}

const webmString = (value) => new TextEncoder().encode(value);
const webmElement = (id, data) => webmConcat([webmId(id), webmVint(data.length), data]);

function webmOpusHead(channels, sampleRate) {
  const head = new Uint8Array(19);
  head.set(webmString('OpusHead'));
  const view = new DataView(head.buffer);
  head[8] = 1;
  head[9] = channels;
  view.setUint16(10, 312, true);
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true);
  head[18] = 0;
  return head;
}

function webmSimpleBlock(track, relativeMs, keyFrame, payload) {
  const header = new Uint8Array(4);
  header[0] = 0x80 | track;
  new DataView(header.buffer).setInt16(1, relativeMs);
  header[3] = keyFrame ? 0x80 : 0;
  return webmElement(0xA3, webmConcat([header, payload]));
}

function webmMux(chunks, options) {
  if (!chunks.some((chunk) => chunk.track === 1) || !chunks.some((chunk) => chunk.track === 2)) {
    throw new Error('The encoder did not produce both video and audio tracks');
  }
  const ebml = webmElement(0x1A45DFA3, webmConcat([
    webmElement(0x4286, webmUnsigned(1)),
    webmElement(0x42F7, webmUnsigned(1)),
    webmElement(0x42F2, webmUnsigned(4)),
    webmElement(0x42F3, webmUnsigned(8)),
    webmElement(0x4282, webmString('webm')),
    webmElement(0x4287, webmUnsigned(4)),
    webmElement(0x4285, webmUnsigned(2)),
  ]));

  const info = webmElement(0x1549A966, webmConcat([
    webmElement(0x2AD7B1, webmUnsigned(1_000_000)),
    webmElement(0x4D80, webmString('scoreline')),
    webmElement(0x5741, webmString('scoreline offline renderer')),
    webmElement(0x4489, webmFloat64(options.durationMs)),
  ]));

  const videoTrack = webmElement(0xAE, webmConcat([
    webmElement(0xD7, webmUnsigned(1)),
    webmElement(0x73C5, webmUnsigned(1)),
    webmElement(0x83, webmUnsigned(1)),
    webmElement(0x9C, webmUnsigned(0)),
    webmElement(0x86, webmString(options.videoCodecId)),
    webmElement(0xE0, webmConcat([
      webmElement(0xB0, webmUnsigned(options.width)),
      webmElement(0xBA, webmUnsigned(options.height)),
    ])),
  ]));
  const audioTrack = webmElement(0xAE, webmConcat([
    webmElement(0xD7, webmUnsigned(2)),
    webmElement(0x73C5, webmUnsigned(2)),
    webmElement(0x83, webmUnsigned(2)),
    webmElement(0x9C, webmUnsigned(0)),
    webmElement(0x86, webmString('A_OPUS')),
    webmElement(0x63A2, options.opusHead),
    webmElement(0x56AA, webmUnsigned(6_500_000)),
    webmElement(0x56BB, webmUnsigned(80_000_000)),
    webmElement(0xE1, webmConcat([
      webmElement(0xB5, webmFloat64(options.sampleRate)),
      webmElement(0x9F, webmUnsigned(options.channels)),
    ])),
  ]));
  const tracks = webmElement(0x1654AE6B, webmConcat([videoTrack, audioTrack]));

  chunks.sort((left, right) => left.timestamp - right.timestamp || left.track - right.track);
  const clusters = [];
  let clusterTime = -1;
  let blocks = [];
  const closeCluster = () => {
    if (clusterTime < 0) return;
    clusters.push(webmElement(0x1F43B675, webmConcat([
      webmElement(0xE7, webmUnsigned(clusterTime)),
      ...blocks,
    ])));
  };
  for (const chunk of chunks) {
    const timestampMs = Math.max(0, Math.round(chunk.timestamp / 1000));
    if (clusterTime < 0 || timestampMs - clusterTime > 30_000) {
      closeCluster();
      clusterTime = timestampMs;
      blocks = [];
    }
    blocks.push(webmSimpleBlock(chunk.track, timestampMs - clusterTime, chunk.keyFrame, chunk.data));
  }
  closeCluster();

  // Unknown segment length allows the muxer to avoid another full-size copy.
  const segmentHeader = webmConcat([webmId(0x18538067), webmBytes(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff)]);
  return new Blob([ebml, segmentHeader, info, tracks, ...clusters], { type: 'video/webm' });
}

async function webmVideoConfig(width, height, fps) {
  const candidates = [
    { codec: 'vp8', codecId: 'V_VP8' },
    { codec: 'vp09.00.10.08', codecId: 'V_VP9' },
  ];
  for (const candidate of candidates) {
    const config = {
      codec: candidate.codec,
      width,
      height,
      bitrate: Math.round((width > height ? 4_800_000 : 5_600_000) * (fps >= 50 ? 1.45 : 1)),
      framerate: fps,
      latencyMode: 'realtime',
      hardwareAcceleration: 'prefer-hardware',
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return { ...support.config, codecId: candidate.codecId };
    } catch {}
  }
  throw new Error('This browser cannot encode VP9 or VP8 video');
}

export async function canEncodeWebM(width, height, fps) {
  if (!globalThis.VideoEncoder || !globalThis.AudioEncoder) return false;
  try {
    await webmVideoConfig(width, height, fps);
    return true;
  } catch {
    return false;
  }
}

function audioBufferToWav(audioBuffer) {
  const channels = 2;
  const sampleRate = audioBuffer.sampleRate;
  const frames = audioBuffer.length;
  const bytesPerSample = 2;
  const dataBytes = frames * channels * bytesPerSample;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeText = (offset, value) => {
    for (let index = 0; index < value.length; index++) bytes[offset + index] = value.charCodeAt(index);
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.getChannelData(Math.min(1, audioBuffer.numberOfChannels - 1));
  let offset = 44;
  for (let index = 0; index < frames; index++) {
    view.setInt16(offset, Math.round(Math.max(-1, Math.min(1, left[index])) * 32767), true);
    view.setInt16(offset + 2, Math.round(Math.max(-1, Math.min(1, right[index])) * 32767), true);
    offset += 4;
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

async function localJson(path, options = {}) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  let result = {};
  try {
    result = await response.json();
  } catch (error) {
    if (options.signal?.aborted || error.name === 'AbortError') {
      throw new DOMException('Rendering cancelled', 'AbortError');
    }
  }
  if (options.signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
  if (!response.ok || !result.ok) throw new Error(result.error || `Local renderer returned ${response.status}`);
  return result;
}

function canvasJpeg(source, quality = 0.9, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException('Rendering cancelled', 'AbortError'));
  const embeddedOrHidden = document.visibilityState !== 'visible' || globalThis.top !== globalThis;
  if (source?.toBlob && !embeddedOrHidden) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const onAbort = () => {
        finished = true;
        reject(new DOMException('Rendering cancelled', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      source.toBlob((blob) => {
        signal?.removeEventListener('abort', onAbort);
        if (finished || signal?.aborted) return;
        if (blob) resolve(blob);
        else reject(new Error('Could not rasterize an export frame'));
      }, 'image/jpeg', quality);
    });
  }
  // toBlob callbacks are heavily throttled in background/embedded tabs. The
  // synchronous path keeps diagnostics and background renders deterministic.
  if (source?.toDataURL) {
    const encoded = source.toDataURL('image/jpeg', quality);
    if (signal?.aborted) return Promise.reject(new DOMException('Rendering cancelled', 'AbortError'));
    const marker = encoded.indexOf(',');
    const binary = atob(encoded.slice(marker + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return Promise.resolve(new Blob([bytes], { type: 'image/jpeg' }));
  }
  if (source?.convertToBlob) return source.convertToBlob({ type: 'image/jpeg', quality }).then((blob) => {
    if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
    return blob;
  });
  if (source?.toBlob) {
    return new Promise((resolve, reject) => source.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('Could not rasterize an export frame')),
      'image/jpeg',
      quality,
    ));
  }
  throw new Error('The frame source cannot be sent to the local renderer');
}

export async function renderLocalVideo({
  width,
  height,
  fps,
  duration,
  filename,
  audioBuffer,
  drawFrame,
  signal,
  onProgress,
}) {
  let job = '';
  const post = (path, body, headers = {}) => localJson(path, {
    method: 'POST',
    headers,
    body,
    signal,
  });
  try {
    const started = await post('/api/render/start', JSON.stringify({ width, height, fps, filename }), {
      'Content-Type': 'application/json',
    });
    job = started.job;
    await post(`/api/render/${job}/audio`, audioBufferToWav(audioBuffer), { 'Content-Type': 'audio/wav' });
    await post(`/api/render/${job}/begin`);

    const totalFrames = Math.ceil(duration * fps);
    let parts = [];
    let batchFrames = 0;
    let batchBytes = 0;
    let uploadChain = Promise.resolve();
    let queuedBatches = 0;
    const flush = async () => {
      if (!batchFrames) return;
      const payload = new Blob(parts, { type: 'application/octet-stream' });
      parts = [];
      batchFrames = 0;
      batchBytes = 0;
      uploadChain = uploadChain.then(() => post(`/api/render/${job}/frames`, payload, {
        'Content-Type': 'application/octet-stream',
      }));
      queuedBatches++;
      // Double buffering overlaps frame rasterization with loopback transfer
      // without allowing an unbounded queue for long or dense scores.
      if (queuedBatches >= 2) {
        await uploadChain;
        queuedBatches = 0;
      }
    };

    for (let index = 0; index < totalFrames; index++) {
      if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
      const source = await drawFrame(index / fps, index, totalFrames);
      const image = await canvasJpeg(source, 0.84, signal);
      const header = new Uint8Array(4);
      new DataView(header.buffer).setUint32(0, image.size, false);
      parts.push(header, image);
      batchFrames++;
      batchBytes += image.size + 4;
      if (batchFrames >= 12 || batchBytes >= 32 * 1024 * 1024 || index === totalFrames - 1) await flush();
      if (index % Math.max(1, fps >> 1) === 0) {
        onProgress?.(index / totalFrames);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    await uploadChain;
    const result = await post(`/api/render/${job}/finish`);
    onProgress?.(1);
    return { method: 'local', path: result.relativePath, bytes: result.bytes, frames: result.frames };
  } catch (error) {
    if (job) {
      fetch(`/api/render/${job}/abort`, { method: 'POST', keepalive: true }).catch(() => {});
    }
    throw error;
  }
}

export async function renderWebM({
  width,
  height,
  fps = 30,
  duration,
  audioBuffer,
  drawFrame,
  signal,
  onProgress,
}) {
  if (!globalThis.VideoEncoder || !globalThis.AudioEncoder || !globalThis.VideoFrame || !globalThis.AudioData) {
    throw new Error('Offline video rendering requires WebCodecs support');
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) {
    throw new Error('Invalid export dimensions');
  }
  if (![30, 60].includes(fps) || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('Invalid frame rate or export duration');
  }
  if (!audioBuffer?.length || !audioBuffer?.sampleRate || audioBuffer.numberOfChannels < 1) {
    throw new Error('The offline piano render did not produce audio');
  }
  const videoConfig = await webmVideoConfig(width, height, fps);
  const audioConfig = { codec: 'opus', sampleRate: 48_000, numberOfChannels: 2, bitrate: 192_000 };
  const audioSupport = await AudioEncoder.isConfigSupported(audioConfig);
  if (!audioSupport.supported) throw new Error('This browser cannot encode Opus audio');

  const chunks = [];
  let codecError = null;
  const copyChunk = (chunk, track) => {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    chunks.push({ track, timestamp: chunk.timestamp, keyFrame: track === 1 && chunk.type === 'key', data });
  };
  const videoEncoder = new VideoEncoder({ output: (chunk) => copyChunk(chunk, 1), error: (error) => { codecError = error; } });
  const audioEncoder = new AudioEncoder({ output: (chunk) => copyChunk(chunk, 2), error: (error) => { codecError = error; } });
  const { codecId, ...encoderConfig } = videoConfig;
  videoEncoder.configure(encoderConfig);
  audioEncoder.configure(audioSupport.config);

  try {
    const sampleRate = audioBuffer.sampleRate;
    const audioFrames = 960;
    for (let offset = 0; offset < audioBuffer.length; offset += audioFrames) {
      if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
      const count = Math.min(audioFrames, audioBuffer.length - offset);
      const planar = new Float32Array(count * 2);
      planar.set(audioBuffer.getChannelData(0).subarray(offset, offset + count), 0);
      planar.set(audioBuffer.getChannelData(Math.min(1, audioBuffer.numberOfChannels - 1)).subarray(offset, offset + count), count);
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: 2,
        timestamp: Math.round(offset / sampleRate * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(data);
      data.close();
      while (audioEncoder.encodeQueueSize > 96) await new Promise((resolve) => setTimeout(resolve, 0));
      if (codecError) throw codecError;
    }
    await audioEncoder.flush();
    if (codecError) throw codecError;

    const totalFrames = Math.ceil(duration * fps);
    const frameDuration = Math.round(1_000_000 / fps);
    for (let index = 0; index < totalFrames; index++) {
      if (signal?.aborted) throw new DOMException('Rendering cancelled', 'AbortError');
      const timestamp = Math.round(index / fps * 1_000_000);
      const source = await drawFrame(index / fps, index, totalFrames);
      const frame = source instanceof VideoFrame
        ? source
        : new VideoFrame(source, { timestamp, duration: frameDuration });
      try {
        videoEncoder.encode(frame, { keyFrame: index % (fps * 5) === 0 });
      } finally {
        frame.close();
      }
      while (videoEncoder.encodeQueueSize > 24) await new Promise((resolve) => setTimeout(resolve, 0));
      if (index % Math.max(1, fps) === 0) {
        onProgress?.(index / totalFrames);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (codecError) throw codecError;
    }
    await videoEncoder.flush();
    if (codecError) throw codecError;
    onProgress?.(1);

    const blob = webmMux(chunks, {
      width,
      height,
      durationMs: duration * 1000,
      videoCodecId: codecId,
      opusHead: webmOpusHead(2, sampleRate),
      sampleRate,
      channels: 2,
    });
    if (blob.size < 64) throw new Error('The completed WebM file is empty');
    return blob;
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder.state !== 'closed') audioEncoder.close();
  }
}
