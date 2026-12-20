'use strict';
/* Pure timing engine. All transforms happen in integer milliseconds. */
const Cuebridge = (() => {
  const LIMIT = 3_599_999_999; // 999:59:59.999
  const INPUT_BYTES = 5 * 1024 * 1024;
  const MAX_CUES = 12000;
  const STAMP = String.raw`\d{1,3}:\d{2}:\d{2}[,.]\d{3}`;
  const TIMING = new RegExp(String.raw`^\s*(${STAMP})\s*-->\s*(${STAMP})([ \t].*)?$`);
  const IDENTITY = Object.freeze({ scale: 1, intercept: 0, numerator: 1n, denominator: 1n, source: 0, target: 0, drift: 0 });
  function parseClock(value) {
    const s = String(value).trim();
    const m = s.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
    if (!m || +m[2] >= 60 || +m[3] >= 60) throw new Error('Use a time like 04.400, 01:13.250 or 00:01:13.250.');
    return ((+(m[1] || 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 + +(m[4] || '').padEnd(3, '0');
  }
  function parseTime(value) {
    const s = String(value ?? '').trim();
    if (!/^\d{1,7}(?:[.,]\d{1,3})?$/.test(s)) return parseClock(s);
    const [sec, frac = ''] = s.split(/[.,]/);
    const n = +sec * 1000 + +frac.padEnd(3, '0');
    if (n > LIMIT) throw new Error('Times must stay below 1000 hours.');
    return n;
  }
  function stamp(ms, sep = '.') {
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > LIMIT) throw new Error('Time is outside the subtitle range.');
    const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return [h, m, s].map(n => String(n).padStart(2, '0')).join(':') + sep + String(ms % 1000).padStart(3, '0');
  }
  function decode(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length > INPUT_BYTES) throw new Error('This subtitle file is over the 5 MiB limit.');
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
      bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    let value;
    try { value = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { throw new Error('Save this SRT as UTF-8 or BOM-tagged UTF-16 and try again.'); }
    if (value.includes('\0')) throw new Error('This does not look like a Unicode SRT. Try re-saving as UTF-8.');
    return value;
  }
  function parseSrt(input) {
    if (typeof input !== 'string' || input.length > INPUT_BYTES) throw new Error('Subtitle input is over the 5 MiB limit.');
    const body = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/^(?:[\t ]*\n)+|(?:\n[\t ]*)+$/g, '');
    if (!body.trim()) throw new Error('There are no cues in this subtitle file.');
    if (/^WEBVTT(?:\s|$)/.test(body)) throw new Error('This is WebVTT. Cuebridge accepts SubRip (.srt) only.');
    const blocks = body.split(/\n(?:[ \t]*\n)+/);
    if (blocks.length > MAX_CUES) throw new Error('A project can have at most 12,000 cues.');
    return blocks.map((block, i) => {
      const lines = block.split('\n');
      if (/^\s*\d{1,9}\s*$/.test(lines[0])) lines.shift();
      const parts = TIMING.exec(lines.shift() ?? '');
      if (!parts || !lines.some(line => line.trim())) throw new Error('Cue ' + (i + 1) + ': expected a timing line and caption text.');
      let start, end;
      try { start = parseClock(parts[1]); end = parseClock(parts[2]); }
      catch { throw new Error('Cue ' + (i + 1) + ': invalid clock time.'); }
      if (end <= start) throw new Error('Cue ' + (i + 1) + ': end must follow start.');
      return { id: i + 1, start, end, text: lines.join('\n'), settings: parts[3] ?? '' };
    });
  }
  function model(a, b) {
    if (!a) return IDENTITY;
    for (const anchor of [a, b].filter(Boolean)) {
      if (![anchor.source, anchor.target].every(n => Number.isSafeInteger(n) && n >= 0 && n <= LIMIT)) {
        throw new Error('Anchor times must be valid nonnegative millisecond values.');
      }
    }
    const numerator = b ? BigInt(b.target - a.target) : 1n;
    const denominator = b ? BigInt(b.source - a.source) : 1n;
    if (denominator <= 0n || numerator <= 0n) throw new Error('Anchor B must come after A in both the subtitle and the video.');
    const scale = Number(numerator) / Number(denominator);
    const intercept = a.target - scale * a.source;
    const drift = b ? (b.target - b.source) - (a.target - a.source) : 0;
    return { scale, numerator, denominator, source: a.source, target: a.target, intercept, drift };
  }
  function mapTime(ms, m) {
    const value = BigInt(ms - m.source) * m.numerator + BigInt(m.target) * m.denominator;
    const magnitude = value < 0n ? -value : value;
    const rounded = (magnitude + m.denominator / 2n) / m.denominator;
    const signed = value < 0n ? -rounded : rounded;
    if (signed > BigInt(LIMIT)) throw new Error('This timing map would put cues at 1000 hours or later. Check your anchors.');
    // Values below zero are only used for clipping/dropping.
    return signed < BigInt(-LIMIT) ? -LIMIT : Number(signed);
  }
  function retime(cues, m) {
    let dropped = 0, clipped = 0, lengthened = 0, maxShift = 0;
    const out = [], byId = new Map(), flags = new Map();
    for (const c of cues) {
      let start = mapTime(c.start, m), end = mapTime(c.end, m);
      // Round absolute endpoints only once. Preserve very short positive cues at 1 ms.
      if (end < 0 || (end === 0 && (BigInt(c.end - m.source) * m.numerator + BigInt(m.target) * m.denominator) <= 0n)) {
        dropped++; flags.set(c.id, 'Before zero'); continue;
      }
      if (start < 0) { start = 0; clipped++; flags.set(c.id, 'Trimmed at zero'); }
      if (end <= start) {
        if (start === LIMIT) throw new Error('A cue would extend beyond the maximum supported time.');
        end = start + 1; lengthened++; flags.set(c.id, 'Kept at least 1 ms');
      }
      maxShift = Math.max(maxShift, Math.abs(start - c.start), Math.abs(end - c.end));
      const next = { ...c, start, end };
      out.push(next); byId.set(c.id, next);
    }
    return { cues: out, byId, flags, dropped, clipped, lengthened, maxShift };
  }
  function exportSrt(cues) {
    return cues.map((c, i) => (i + 1) + '\r\n' + stamp(c.start, ',') + ' --> ' + stamp(c.end, ',') +
      c.settings + '\r\n' + c.text.replace(/\n/g, '\r\n')).join('\r\n\r\n') + (cues.length ? '\r\n' : '');
  }
  function plain(text) {
    // No HTML is inserted into the preview. Preserve all original text on export.
    return text.replace(/<\/?(?:i|b|u|font|s)\b[^>]*>/gi, '').replace(/\{\\an[1-9]\}/g, '');
  }
  function makeIndex(cues) {
    const sorted = [...cues].sort((a, b) => a.start - b.start || a.id - b.id);
    const prefix = []; let end = -1;
    for (const c of sorted) { end = Math.max(end, c.end); prefix.push(end); }
    return { sorted, prefix };
  }
  function activeAt(index, ms) {
    const { sorted, prefix } = index;
    let l = 0, r = sorted.length;
    while (l < r) {
      const q = (l + r) >> 1;
      if (sorted[q].start <= ms) l = q + 1; else r = q;
    }
    const found = [];
    for (let i = l - 1; i >= 0 && prefix[i] > ms; i--) if (sorted[i].end > ms) found.push(sorted[i]);
    return found.reverse();
  }
  return { LIMIT, MAX_CUES, INPUT_BYTES, parseClock, parseTime, stamp, decode, parseSrt, model, mapTime, retime, exportSrt, plain, makeIndex, activeAt };
})();
if (typeof module !== 'undefined') module.exports = Cuebridge;

