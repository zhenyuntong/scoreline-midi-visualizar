// Tiny SFZ reader — just enough of the opcode set for the Upright Piano KW mapping.

const NUMERIC = new Set([
  'key', 'lokey', 'hikey', 'lovel', 'hivel', 'pitch_keycenter', 'volume',
  'ampeg_release', 'tune', 'cutoff', 'loop_start', 'loop_end', 'width',
]);

export function parseSfz(text) {
  const clean = text.replace(/\/\/.*$/gm, '');
  const tokens = clean.match(/<\w+>|[\w#]+=[^\s]+/g) || [];

  let global = {};
  let group = {};
  let region = null;
  const regions = [];

  const flush = () => {
    if (region) {
      const resolved = { ...global, ...group, ...region };
      // SFZ key= is shorthand for a one-key region and its pitch center. If it
      // is treated as an unknown opcode, that region accidentally spans the
      // whole keyboard and can transpose later notes out of audible range.
      if (Number.isFinite(resolved.key)) {
        resolved.lokey = resolved.key;
        resolved.hikey = resolved.key;
        resolved.pitch_keycenter = resolved.key;
      }
      regions.push(resolved);
    }
    region = null;
  };

  for (const tok of tokens) {
    if (tok === '<global>') {
      flush();
      global = {};
      group = {};
    } else if (tok === '<group>') {
      flush();
      group = {};
    } else if (tok === '<region>') {
      flush();
      region = {};
    } else if (tok.startsWith('<')) {
      flush();
    } else {
      const eq = tok.indexOf('=');
      const key = tok.slice(0, eq);
      const raw = tok.slice(eq + 1);
      const value = NUMERIC.has(key) ? Number(raw) : raw;
      const target = region || (Object.keys(group).length || regions.length ? group : global);
      target[key] = value;
    }
  }
  flush();

  return regions.filter((r) => r.sample);
}

// Pick the region covering this key at this velocity, preferring an exact
// velocity-layer match and falling back to whatever covers the key.
export function selectRegion(regions, midi, velocity) {
  let best = null;
  let bestScore = Infinity;
  let fallback = null;
  let fallbackScore = Infinity;
  for (const r of regions) {
    const lokey = r.lokey ?? 0;
    const hikey = r.hikey ?? 127;
    if (midi < lokey || midi > hikey) continue;
    const lovel = r.lovel ?? 0;
    const hivel = r.hivel ?? 127;
    const keyWidth = Math.max(0, hikey - lokey);
    const velocityWidth = Math.max(0, hivel - lovel);
    const score = keyWidth * 256 + velocityWidth;
    if (velocity >= lovel && velocity <= hivel) {
      if (score < bestScore) { best = r; bestScore = score; }
    } else if (score < fallbackScore) {
      fallback = r;
      fallbackScore = score;
    }
  }
  return best || fallback;
}
