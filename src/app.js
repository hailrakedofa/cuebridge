'use strict';
(() => {
  const C = Cuebridge;
  const $ = id => document.getElementById(id);
  const make = (name, className, value) => {
    const el = document.createElement(name);
    if (className) el.className = className;
    if (value !== undefined) el.textContent = value;
    return el;
  };
  const demo = [
    [1800, 2950, 'NORTH PIER RADIO'],
    [4000, 5800, 'Can you see the harbor light?'],
    [7100, 9600, 'I can. It’s the only one still on.'],
    [11600, 14500, 'Leave the rope where the tide can’t reach it.'],
    [16500, 18200, 'There’s another boat coming in.'],
    [20300, 22600, 'Wait until you hear the bell.'],
    [27300, 29800, 'Did you leave the cabin unlocked?'],
    [34000, 35250, 'The ferry’s here.'],
    [38300, 41000, 'Take the lantern when you go.'],
    [44000, 46000, 'See you on the other side.']
  ].map(([start, end, text], i) => ({ id: i + 1, start, end, text, settings: '' }));
  const demoLen = 49000;
  const fields = ['a-source', 'a-target', 'b-source', 'b-target'];
  let cues = [], result, map, invalid = false, selected = null, position = 0, mode = 'after';
  let name = '', isDemo = false, page = 0, filtered = [], indexBefore, indexAfter, visibleNeedles = [], bounds = [0, demoLen];
  let playing = false, lastFrame = 0, animation = 0, videoUrl = '', duration = 0, readKey = 0;
  const perPage = 8, video = $('video');
  const seconds = ms => (ms / 1000).toFixed(3) + ' s';
  function signed(ms) {
    const n = Math.round(ms);
    return n === 0 ? '0 ms' : (n < 0 ? '−' : '+') + (Math.abs(n) < 1000 ? Math.abs(n) + ' ms' : seconds(Math.abs(n)));
  }
  function showNotice(text, type = '') {
    const el = $('notice');
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('problem', type === 'error');
  }
  function endTime(list) { return list.reduce((m, c) => Math.max(m, c.end), 0); }
  function extent() { return Math.max(1000, endTime(cues), endTime(result?.cues ?? []), isDemo ? demoLen : 0, duration); }
  function playLimit() { return videoUrl && duration > 0 ? duration : isDemo ? demoLen : extent(); }
  function updateOverlay() {
    $('scrub').value = position;
    $('play-time').value = C.stamp(position);
    $('scrub').setAttribute('aria-valuetext', C.stamp(position));
    const source = mode === 'before' || invalid ? indexBefore : indexAfter;
    const lines = C.activeAt(source, position).slice(0, 3).map(c => C.plain(c.text)).join('\n');
    if ($('overlay').value !== lines) $('overlay').value = lines;
    for (const needle of visibleNeedles) {
      needle.hidden = position < bounds[0] || position > bounds[1];
      needle.style.left = 'min(calc(100% - 2px), ' + (((position - bounds[0]) / (bounds[1] - bounds[0])) * 100).toFixed(4) + '%)';
    }
  }
  function setPosition(ms, seek = true) {
    position = Math.max(0, Math.min(Math.round(ms), playLimit()));
    if (seek && videoUrl && duration > 0 && Math.abs(video.currentTime * 1000 - position) > .4) video.currentTime = position / 1000;
    updateOverlay();
  }
  function playButton() {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg');
    svg.setAttribute('width','16'); svg.setAttribute('height','16'); svg.setAttribute('viewBox','0 0 16 16');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(ns,'path');
    path.setAttribute('fill','currentColor');
    path.setAttribute('d',playing ? 'M4 3h3v10H4zm5 0h3v10H9z' : 'M5 2.8l8 5.2-8 5.2z');
    svg.append(path); $('play').replaceChildren(svg);
    $('play').setAttribute('aria-label', playing ? 'Pause preview' : 'Play preview');
  }
  function pause() {
    playing = false;
    if (animation) cancelAnimationFrame(animation);
    animation = 0;
    if (!video.paused) video.pause();
    playButton();
  }
  function frame(now) {
    if (!playing || !isDemo || videoUrl) return;
    const step = Math.min(100, Math.max(0, now - lastFrame));
    lastFrame = now;
    setPosition(position + step, false);
    if (position >= demoLen) pause(); else animation = requestAnimationFrame(frame);
  }
  function updateMedia() {
    const loaded = videoUrl && duration > 0;
    video.hidden = !loaded;
    $('scene').hidden = Boolean(videoUrl) || !isDemo;
    $('empty-scene').hidden = Boolean(loaded) || (!videoUrl && isDemo);
    $('play').disabled = !(loaded || (isDemo && !videoUrl));
    $('source-badge').textContent = loaded ? 'Local video' : isDemo && !videoUrl ? 'Sample scene' : 'Clock only';
    $('preview-info').textContent = loaded ? 'Playback stays on this device.' : isDemo && !videoUrl ? 'A synthetic scene and clock; no audio.' : 'Scrub the clock, or add compatible video.';
    $('scrub').max = playLimit();
  }
  function removeVideo() {
    pause();
    if (!videoUrl) return;
    const gone = videoUrl;
    videoUrl = '';
    duration = 0;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(gone);
  }
  function updateInputs() {
    $('project-name').textContent = name;
    $('project-detail').textContent = (isDemo ? 'Sample · ' : '') + cues.length.toLocaleString('en-US') + (cues.length === 1 ? ' cue' : ' cues');
  }
  function anchors() {
    const values = fields.map(id => $(id).value.trim());
    const get = (a, b, letter) => {
      if (!a && !b) return null;
      if (!a || !b) throw new Error('Enter both times for anchor ' + letter + '.');
      try { return { source: C.parseTime(a), target: C.parseTime(b) }; }
      catch (e) { throw new Error('Anchor ' + letter + ': ' + e.message); }
    };
    const a = get(values[0], values[1], 'A'), b = get(values[2], values[3], 'B');
    if (!a && b) throw new Error('Set anchor A before using B.');
    return { a, b };
  }
  let pins = { a: null, b: null };
  function sync() {
    invalid = false;
    let error = '';
    try {
      const p = anchors();
      map = C.model(p.a, p.b);
      result = C.retime(cues, map);
      pins = p;
    } catch (e) {
      invalid = true; error = e.message;
      map = C.model();
      result = C.retime(cues, map);
      pins = { a: null, b: null };
    }
    indexBefore = C.makeIndex(cues);
    indexAfter = C.makeIndex(result.cues);
    $('anchor-error').hidden = !error;
    if ($('anchor-error').textContent !== error) $('anchor-error').textContent = error;
    fields.forEach(id => $(id).setAttribute('aria-invalid', invalid && $(id).value.trim() ? 'true' : 'false'));
    ['a-grab','b-grab'].forEach(id => { $(id).disabled = !cues.length; });
    $('download').disabled = invalid || !pins.a || !result.cues.length;
    $('model-label').textContent = invalid ? 'Timing map incomplete' : !pins.a ? 'Original timing' : pins.b && map.drift ? 'Drift + offset' : 'Offset only';
    $('model-explain').textContent = invalid ? 'Previewing the original. Export is paused until both times are valid.' :
      !pins.a ? 'Enter an early anchor to shift the file.' : pins.b && map.drift ? 'An offset-only fix would miss by ' + seconds(Math.abs(map.drift)) + ' at B.' :
      'Every cue shifts by the same amount. Add B to correct gradual drift.';
    $('anchor-deltas').hidden = invalid || !pins.b;
    if (pins.b) {
      $('delta-a').textContent = signed(pins.a.target - pins.a.source);
      $('delta-b').textContent = signed(pins.b.target - pins.b.source);
      const y = map.drift > 0 ? 6 : map.drift < 0 ? 19 : 14;
      $('drift-line').setAttribute('d','M5 14L45 ' + y);
      $('drift-dot').setAttribute('cy',y);
    }
    $('offset').textContent = invalid ? '—' : signed(map.intercept);
    $('scale').textContent = invalid ? '—' : Number(map.scale.toPrecision(6)).toString() + '×';
    $('maxshift').textContent = invalid ? '—' : seconds(result.maxShift);
    updateMedia();
    setPosition(position, false);
    renderRail();
    patchRows();
    updateOverlay();
  }
  function tick(ms, span) {
    const s = Math.round(ms / 1000);
    if (span < 9000) return (ms / 1000).toFixed(1) + 's';
    if (span < 90000) return s + 's';
    if (span < 3600000) return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    return Math.floor(s / 3600) + 'h' + String(Math.floor(s / 60) % 60).padStart(2,'0');
  }
  function renderRail() {
    const total = extent();
    const base = selected == null ? null : cues[selected - 1];
    const adjusted = selected == null ? null : result.byId.get(selected);
    const left = base ? Math.min(base.start, adjusted?.start ?? base.start) : 0;
    const right = base ? Math.max(base.end, adjusted?.end ?? base.end) : total;
    bounds = base && total > demoLen ? [Math.max(0, left - 5000), Math.min(total, right + 5000)] : [0,total];
    const [min, max] = bounds, span = max - min;
    const pct = n => 100 * (n - min) / span;
    $('ticks').replaceChildren(...Array.from({length:5}, (_,i) => make('span','',tick(min+span*i/4,span))));
    visibleNeedles = [];
    for (const [id, items, final] of [['before-rail', cues, false],['after-rail', invalid ? [] : result.cues, true]]) {
      const rail = $(id), fragment = document.createDocumentFragment();
      const visible = items.filter(c => c.end > min && c.start <= max);
      const step = Math.max(1, Math.ceil(visible.length / 500));
      visible.forEach((c, i) => {
        if (i % step && c.id !== selected) return;
        const node = make('span', 'cue-bar' + (final ? ' final' : '') + (selected === c.id ? ' chosen' : ''));
        node.style.left = Math.max(0, pct(c.start)) + '%';
        node.style.width = Math.max(0, Math.min(100, pct(c.end)) - Math.max(0, pct(c.start))) + '%';
        fragment.append(node);
      });
      for (const [key, p] of Object.entries(pins)) {
        const value = final ? p?.target : p?.source;
        if (value === undefined || value < min || value > max) continue;
        const m = make('span', 'anchor-marker ' + key);
        m.style.left = 'min(calc(100% - 1px), ' + pct(value) + '%)';
        fragment.append(m);
      }
      const needle = make('span','needle'); fragment.append(needle); visibleNeedles.push(needle);
      rail.replaceChildren(fragment);
    }
    const flags = [];
    if (result.dropped) flags.push(result.dropped + ' entirely before zero · omitted');
    if (result.clipped) flags.push(result.clipped + ' start' + (result.clipped === 1 ? '' : 's') + ' trimmed at zero');
    if (result.lengthened) flags.push(result.lengthened + ' sub-millisecond cue' + (result.lengthened === 1 ? '' : 's') + ' kept at 1 ms');
    if (invalid) flags.push('Corrected track is unavailable until the anchors are valid');
    const originalStyle = base && total > demoLen ? 'Cue ' + selected + ' detail' : 'Whole file';
    const subsampled = cues.length > 500 && (!base || total <= demoLen);
    $('timeline-info').textContent = originalStyle + ' · ' + (flags.length ? flags.join(' · ') + '.' : 'The purple line is the preview playhead.') + (subsampled ? ' Dense tracks show representative cues.' : '');
  }
  function patchRows() {
    for (const row of $('cue-list').querySelectorAll('.cue-row')) {
      const n = Number(row.dataset.cue), adjusted = result.byId.get(n), flag = result.flags.get(n);
      const dst = row.querySelector('[data-result]');
      row.classList.toggle('chosen', n === selected);
      dst.textContent = invalid ? '—' : adjusted ? C.stamp(adjusted.start) : 'Omitted';
      dst.title = flag ?? '';
      dst.classList.toggle('warn', !invalid && !adjusted);
      dst.classList.toggle('correct', invalid || !!adjusted);
    }
  }
  function drawRows() {
    const needle = $('search').value.trim().toLowerCase();
    filtered = cues.filter(c => !needle || C.plain(c.text).toLowerCase().includes(needle) || String(c.id) === needle);
    page = Math.max(0,Math.min(page,Math.ceil(filtered.length / perPage) - 1));
    const lo = page * perPage, hi = Math.min(filtered.length, lo + perPage);
    const rows = [];
    for (const c of filtered.slice(lo,hi)) {
      const row = make('div','cue-row'); row.dataset.cue = c.id; row.setAttribute('role','listitem');
      const focus = make('button','cue-review'); focus.type = 'button';
      focus.append(make('small','',String(c.id).padStart(2,'0')),make('span','',C.plain(c.text)));
      focus.setAttribute('aria-description','Seek to this cue in the active track');
      focus.addEventListener('click', () => selectCue(c));
      const source = make('span','cue-time',C.stamp(c.start));
      const dest = make('span','cue-time correct'); dest.dataset.result = '';
      const buttons = make('div','cue-buttons');
      for (const label of ['A','B']) {
        const b = make('button','','Use for ' + label); b.type = 'button';
        b.setAttribute('aria-label','Use for ' + label + ' (cue ' + c.id + ')');
        b.addEventListener('click',() => {
          selectCue(c);
          $(label.toLowerCase()+'-source').value = C.stamp(c.start);
          sync();
          $(label.toLowerCase()+'-target').focus();
        });
        buttons.append(b);
      }
      row.append(focus,source,dest,buttons); rows.push(row);
    }
    if (!rows.length) rows.push(make('div','cue-empty','No cue matches your search.'));
    $('cue-list').replaceChildren(...rows);
    $('pagination-info').textContent = filtered.length ? (lo+1) + '–' + hi + ' of ' + filtered.length : '0 matches';
    $('earlier').disabled = page === 0;
    $('later').disabled = hi >= filtered.length;
    patchRows();
  }
  function selectCue(c) {
    selected = c.id;
    const adjusted = result.byId.get(c.id);
    const seekTo = mode === 'after' && !invalid && adjusted ? adjusted.start : c.start;
    pause(); setPosition(seekTo); renderRail(); patchRows(); updateOverlay();
  }
  function setMode(next) {
    mode = next;
    $('preview-before').setAttribute('aria-pressed',String(mode === 'before'));
    $('preview-after').setAttribute('aria-pressed',String(mode === 'after'));
    updateOverlay();
  }
  function loadDemo(msg = false) {
    ++readKey;
    removeVideo();
    isDemo = true; cues = demo; name = 'north-pier.srt'; page = 0; selected = 8;
    $('search').value = '';
    const times = [4000,4400,34000,35600];
    fields.forEach((id,i) => { $(id).value = C.stamp(times[i]); });
    position = 35600;
    sync(); setMode('after'); updateInputs(); drawRows();
    showNotice(msg ? 'North Pier sample loaded. Compare Original and Corrected at the current cue.' : '');
  }
  $('demo-reset').addEventListener('click',() => loadDemo(true));
  $('help').setAttribute('aria-controls','anchor-help');
  $('help').setAttribute('aria-expanded','false');
  $('help').addEventListener('click',() => {
    $('anchor-help').hidden = !$('anchor-help').hidden;
    $('help').setAttribute('aria-expanded', String(!$('anchor-help').hidden));
  });
  $('srt-file').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const key = ++readKey;
    try {
      if (f.size > C.INPUT_BYTES) throw new Error('This subtitle file is over the 5 MiB limit.');
      const next = C.parseSrt(C.decode(await f.arrayBuffer()));
      if (key !== readKey) return;
      pause(); cues = next; name = f.name; page = 0; selected = null; isDemo = false;
      $('search').value = '';
      fields.forEach(id => { $(id).value = ''; });
      position = 0;
      sync(); setPosition(0); setMode('after'); updateInputs(); drawRows();
      showNotice('Subtitle loaded. Select a cue below and set its video start.');
    } catch (err) {
      if (key === readKey) showNotice(err.message + ' The current project is unchanged.', 'error');
    }
  });
  if (!globalThis.URL?.createObjectURL) $('video-file').disabled = true;
  $('video-file').addEventListener('change', e => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!f.size) { showNotice('This video file is empty.', 'error'); return; }
    removeVideo();
    videoUrl = URL.createObjectURL(f);
    video.src = videoUrl;
    position = 0;
    updateMedia(); updateOverlay(); showNotice('Opening the local video…');
  });
  video.addEventListener('loadedmetadata', () => {
    if (!videoUrl || video.currentSrc !== videoUrl) return;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration * 1000 > C.LIMIT) {
      removeVideo(); updateMedia(); setPosition(position,false); renderRail(); updateOverlay();
      showNotice('This video has no usable duration. Try an MP4 or WebM supported by your browser.', 'error'); return;
    }
    duration = Math.round(video.duration * 1000);
    updateMedia(); setPosition(0,false); renderRail(); updateOverlay(); showNotice('Local video ready. Its file never leaves this device.');
  });
  video.addEventListener('error', () => {
    if (!videoUrl || video.currentSrc !== videoUrl) return;
    removeVideo(); updateMedia(); setPosition(position,false); renderRail(); updateOverlay();
    showNotice('Your browser couldn’t play this video. Try MP4 or WebM, or enter known times without video.', 'error');
  });
  video.addEventListener('timeupdate', () => {
    if (videoUrl && duration) setPosition(video.currentTime*1000,false);
  });
  video.addEventListener('play', () => { if (videoUrl) { playing = true; playButton(); } });
  video.addEventListener('pause', () => { if (videoUrl) { playing = false; playButton(); } });
  video.addEventListener('ended', pause);
  $('play').addEventListener('click', async () => {
    if (playing || (videoUrl && !video.paused)) { pause(); return; }
    const limit = playLimit();
    if (position >= limit - 1) setPosition(0);
    if (videoUrl && duration > 0) {
      try { await video.play(); }
      catch (err) { if (err.name !== 'AbortError') showNotice('Playback did not start: try a supported local video.', 'error'); }
    } else if (isDemo) {
      playing = true; playButton(); lastFrame = performance.now();
      animation = requestAnimationFrame(frame);
    }
  });
  $('scrub').addEventListener('input', (e) => setPosition(Number(e.target.value)));
  for (const [id,delta] of [['nudge-back',-100],['nudge-next',100]]) $(id).addEventListener('click',() => {
    pause(); setPosition(position+delta);
  });
  $('scrub').addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); pause(); setPosition(position+(e.key==='ArrowLeft'?-100:100));
    }
  });
  $('preview-before').addEventListener('click',() => setMode('before'));
  $('preview-after').addEventListener('click',() => setMode('after'));
  fields.forEach(id => $(id).addEventListener('input', sync));
  for (const ord of ['a','b']) $(''+ord+'-grab').addEventListener('click',() => {
    pause(); $(ord+'-target').value = C.stamp(position); sync();
  });
  $('reset').addEventListener('click',() => {
    fields.forEach(id => { $(id).value = ''; });
    sync();
  });
  $('search').addEventListener('input',() => { page = 0; drawRows(); });
  for (const [id, delta] of [['earlier',-1],['later',1]]) $(id).addEventListener('click',() => { page += delta; drawRows(); });
  $('download').addEventListener('click', () => {
    if (invalid || !pins.a || !result.cues.length) return;
    const blob = new Blob([C.exportSrt(result.cues)],{type:'application/x-subrip;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const filename = name.replace(/\.srt$/i,'').slice(0,100) + '.fixed.srt';
    const a = make('a'); a.href = url; a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showNotice('Saved ' + filename + '. The original subtitle is unchanged.');
  });
  loadDemo();
  playButton();
})();

