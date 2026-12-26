/* 올겐 플레이어 PWA v1.0 — 내 MP3·WAV·M4A + .lrc 가사를 아이폰 파일 앱에서 불러와 재생
 * 색·스킨은 themes.js(SkinTheme.java 값), 파일은 기기 밖으로 나가지 않고 IndexedDB에 메타·설정만 저장합니다. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var SAMPLE_ID = 'sample:byeolbit';
  var SAMPLE_META = { id: SAMPLE_ID, name: '별빛 산책 (창작 샘플)', size: 327713, duration: 41.2, sample: true, addedAt: 0 };

  var S = {
    skin: 'classic', vol: 100, sync: 0, key: 0, speed: 100, shuffle: false,
    lastId: null,
    tracks: [], current: -1,
    lines: [], plain: null, synced: false, noLyrics: false, lyricName: '',
    lineIdx: -2
  };
  var urls = Object.create(null);     // track id -> object URL (지금 세션에 고른 파일만)
  var pendingPickId = null;

  // ------------------------------------------------------------ IndexedDB (localStorage fallback)
  var DB_NAME = 'olgen-pwa', DB_VER = 1;
  var dbp = null, mem = { tracks: {}, lyrics: {}, kv: {} };
  function idbSupported() { return typeof indexedDB !== 'undefined'; }
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (!idbSupported()) { reject(new Error('no idb')); return; }
      var r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks');
        if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error || new Error('idb open failed')); };
    }).catch(function (e) { dbp = null; throw e; });
    return dbp;
  }
  function tx(store, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode), st = t.objectStore(store), req;
        req = fn(st);
        t.oncomplete = function () { resolve(req && 'result' in req ? req.result : undefined); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  function idbGet(store, key) {
    return tx(store, 'readonly', function (st) { return st.get(key); }).catch(function () { return mem[store][key]; });
  }
  function idbPut(store, key, val) {
    mem[store][key] = val;
    return tx(store, 'readwrite', function (st) { return st.put(val, key); }).catch(function () {});
  }
  function idbDel(store, key) {
    delete mem[store][key];
    return tx(store, 'readwrite', function (st) { return st.delete(key); }).catch(function () {});
  }
  function idbAll(store) {
    return tx(store, 'readonly', function (st) { return st.getAll(); }).catch(function () {
      return Object.keys(mem[store]).map(function (k) { return mem[store][k]; });
    });
  }

  // ------------------------------------------------------------ colour helpers
  function hexToRgb(h) {
    h = String(h || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
  }
  function hexA(h, a) { var c = hexToRgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function mix(a, b, t) {
    var x = hexToRgb(a), y = hexToRgb(b), o = [];
    for (var i = 0; i < 3; i++) o.push(Math.round(x[i] + (y[i] - x[i]) * t));
    return '#' + o.map(function (n) { return ('0' + n.toString(16)).slice(-2); }).join('');
  }
  function patternLayer(th) {
    var p = th.pattern;
    var a08 = hexA(p, 0.08), a14 = hexA(p, 0.14), a22 = hexA(p, 0.22), a30 = hexA(p, 0.30);
    switch (th.patternStyle) {
      case 'wood':
        return 'repeating-linear-gradient(90deg,' + a08 + ' 0 2px,transparent 2px 27px),repeating-linear-gradient(0deg,' + a08 + ' 0 1px,transparent 1px 90px),radial-gradient(90% 50% at 50% 0%,' + a14 + ',transparent 70%)';
      case 'velvet':
        return 'radial-gradient(120% 55% at 50% 0%,' + a30 + ',transparent 70%),repeating-linear-gradient(45deg,' + a08 + ' 0 2px,transparent 2px 10px)';
      case 'cybergrid':
        return 'linear-gradient(' + a22 + ' 1px,transparent 1px) 0 0/28px 28px,linear-gradient(90deg,' + a22 + ' 1px,transparent 1px) 0 0/28px 28px,radial-gradient(100% 45% at 50% 0%,' + a14 + ',transparent 70%)';
      case 'aluminum':
        return 'repeating-linear-gradient(0deg,' + a14 + ' 0 1px,transparent 1px 4px),radial-gradient(110% 50% at 50% 0%,' + a14 + ',transparent 70%)';
      default: /* oled */
        return 'radial-gradient(circle,' + a22 + ' 1px,transparent 1.5px) 0 0/18px 18px';
    }
  }

  // ------------------------------------------------------------ skin
  function applySkin(id, save) {
    var list = window.SKIN_THEMES || [];
    var th = list.filter(function (t) { return t.id === id; })[0] || list[0];
    if (!th) return;
    var r = document.documentElement;
    r.dataset.skin = th.id;
    r.dataset.pattern = th.patternStyle;
    var vars = {
      '--ground': th.ground, '--pattern': th.pattern, '--topbar': th.topBar, '--topbarsub': th.topBarSub,
      '--text': th.text, '--quiet': th.quiet, '--accent': th.accent,
      '--accent-top': th.accentTop, '--accent-bottom': th.accentBottom, '--accent-bg': th.accentBg,
      '--accent-stroke': th.accentStroke, '--on-accent': th.onAccent,
      '--chip-bg': th.chipBg, '--chip-stroke': th.chipStroke, '--chip-text': th.chipText,
      '--deck-top': th.deckTop, '--deck-bottom': th.deckBottom, '--deck-stroke': th.deckStroke,
      '--lcd-top': th.lcdTop, '--lcd-bottom': th.lcdBottom, '--lcd-stroke': th.lcdStroke,
      '--lcd-bright': th.lcdBright, '--lcd-dim': th.lcdDim,
      '--btn-top': th.btnTop, '--btn-bottom': th.btnBottom, '--btn-stroke': th.btnStroke, '--btn-text': th.btnText,
      '--btnon-top': th.btnOnTop, '--btnon-bottom': th.btnOnBottom, '--btnon-stroke': th.btnOnStroke, '--btnon-text': th.btnOnText,
      '--row-cur-bg': th.rowCurrentBg, '--row-cur-text': th.rowCurrentText,
      '--badge-bg': th.badgeBg, '--badge-text': th.badgeText,
      '--badge2-bg': th.badge2Bg, '--badge2-text': th.badge2Text,
      '--seek-track': th.seekTrack, '--credit': th.credit, '--mini-bg': th.miniBg,
      '--vu1': th.vuPrimary, '--vu2': th.vuSecondary, '--vu3': th.vuAccent,
      '--lyric-unsung': th.text, '--lyric-sung': th.lyricStrip, '--lyric-glow': th.accent,
      '--lyric-prev1': mix(th.text, th.ground, 0.42), '--lyric-prev2': mix(th.text, th.ground, 0.70),
      '--lyric-next': mix(th.text, th.ground, 0.30),
      '--line': hexA(th.credit, 0.34)
    };
    Object.keys(vars).forEach(function (k) { r.style.setProperty(k, vars[k]); });
    r.style.setProperty('--pat', patternLayer(th));
    r.style.colorScheme = th.dialogLight ? 'light' : 'dark';
    var meta = $('themeColor'); if (meta) meta.setAttribute('content', th.statusBar);
    var nm = $('skinName'); if (nm) nm.textContent = th.name;
    S.skin = th.id;
    renderSkinList();
    if (save !== false) saveSettingsSoon();
  }

  function renderSkinList() {
    var ul = $('skinList'); if (!ul) return;
    ul.innerHTML = '';
    (window.SKIN_THEMES || []).forEach(function (t) {
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'skin-item' + (t.id === S.skin ? ' active' : '');
      b.setAttribute('data-skin-id', t.id);
      b.setAttribute('aria-pressed', t.id === S.skin ? 'true' : 'false');
      var sw = '<span class="skin-swatch" aria-hidden="true"><i style="background:' + t.accentTop + '"></i><i style="background:' + t.lcdTop + '"></i><i style="background:' + t.ground + '"></i></span>';
      b.innerHTML = sw + '<span class="skin-info"><strong>' + t.name + '</strong><small>' + t.desc + '</small></span>' +
        '<span class="skin-check">' + (t.id === S.skin ? '✓ 사용 중' : '') + '</span>';
      b.addEventListener('click', function () {
        applySkin(t.id);
        closeSheet();
        toast('🎨 스킨: ' + t.name);
      });
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function openSheet() { $('skinSheet').hidden = false; }
  function closeSheet() { $('skinSheet').hidden = true; }

  // ------------------------------------------------------------ toast
  var toastTimer = 0;
  function toast(msg) {
    var el = $('toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  // ------------------------------------------------------------ settings
  var saveTimer = 0;
  function saveSettingsSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      idbPut('kv', 'settings', {
        skin: S.skin, vol: S.vol, sync: S.sync, key: S.key, speed: S.speed, shuffle: S.shuffle, lastId: S.lastId
      });
    }, 250);
  }

  // ------------------------------------------------------------ audio graph (volume boost)
  var audio = new Audio();
  audio.preload = 'metadata';
  var ctx = null, gain = null, analyser = null, freqBuf = null;
  var graphState = 'none'; // none | ok | failed

  function ensureGraph() {
    if (graphState !== 'none') return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('no AudioContext');
      ctx = new AC();
      var src = ctx.createMediaElementSource(audio);
      gain = ctx.createGain();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 64; analyser.smoothingTimeConstant = 0.72;
      src.connect(gain); gain.connect(analyser); analyser.connect(ctx.destination);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      gain.gain.value = S.vol / 100;
      graphState = 'ok';
    } catch (e) {
      graphState = 'failed'; ctx = null; gain = null; analyser = null;
      toast('이 브라우저에서는 음량 부스트를 쓸 수 없어요 · 기기 볼륨 버튼을 눌러 주세요');
    }
  }
  function applyVolume() {
    if (gain && ctx) {
      try { gain.gain.setTargetAtTime(S.vol / 100, ctx.currentTime, 0.02); } catch (e) { gain.gain.value = S.vol / 100; }
    } else if (graphState === 'failed') {
      audio.volume = Math.min(1, S.vol / 100);
    }
    $('volOut').textContent = S.vol + '%';
    $('vol').value = String(S.vol);
    updateChips();
    saveSettingsSoon();
  }
  function applyRate() {
    var rate = clamp((S.speed / 100) * Math.pow(2, S.key / 12), 0.25, 4);
    try {
      audio.playbackRate = rate;
      var keep = S.key === 0;
      audio.preservesPitch = keep;
      audio.webkitPreservesPitch = keep;
      audio.mozPreservesPitch = keep;
    } catch (e) { /* older engines */ }
    $('keyOut').textContent = S.key === 0 ? '원키' : (S.key > 0 ? '+' : '') + S.key + '반음';
    $('speedOut').textContent = (S.speed / 100).toFixed(2) + '×';
    $('speed').value = String(S.speed);
    updateChips();
    saveSettingsSoon();
  }
  function updateChips() {
    var eff = clamp((S.speed / 100) * Math.pow(2, S.key / 12), 0.25, 4);
    var k = $('stKey'); k.textContent = '키 ' + (S.key > 0 ? '+' : '') + S.key; k.classList.toggle('hot', S.key !== 0);
    var sp = $('stSpeed'); sp.textContent = '속도 ' + eff.toFixed(2) + '×'; sp.classList.toggle('hot', S.speed !== 100 || S.key !== 0);
    var vo = $('stVol'); vo.textContent = '음량 ' + S.vol + '%'; vo.classList.toggle('hot', S.vol !== 100);
    var sy = $('stSync'); sy.textContent = '싱크 ' + (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's'; sy.classList.toggle('hot', S.sync !== 0);
    $('syncOut').textContent = (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's';
  }

  // ------------------------------------------------------------ playlist
  function playable(t) { return !!(t && (t.sample || urls[t.id])); }
  function trackUrl(t) { if (!t) return null; return t.sample ? 'samples/sample-track.m4a' : (urls[t.id] || null); }
  function fmtTime(s) {
    s = Math.max(0, Math.round(s || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
  function baseName(n) { return String(n || '').replace(/\.[^.]+$/, ''); }

  function renderPlaylist() {
    var ul = $('playlist'); if (!ul) return;
    ul.innerHTML = '';
    $('plCount').textContent = '(' + S.tracks.length + '곡)';
    if (!S.tracks.length) {
      var li0 = document.createElement('li');
      li0.className = 'pl-empty'; li0.style.padding = '10px 8px'; li0.style.color = 'var(--quiet)'; li0.style.fontSize = '.85rem';
      li0.textContent = '목록이 비어 있어요. “＋ 음악 불러오기”를 눌러 주세요.';
      ul.appendChild(li0);
      return;
    }
    S.tracks.forEach(function (t, i) {
      var li = document.createElement('li');
      li.className = 'pl-item' + (i === S.current ? ' current' : '');
      li.setAttribute('data-track-id', t.id);
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'pl-main';
      var meta = [];
      if (t.sample) meta.push('<span class="pl-badge">창작 샘플</span>');
      if (t.duration) meta.push('<span>' + fmtTime(t.duration) + '</span>');
      if (t.size) meta.push('<span>' + fmtSize(t.size) + '</span>');
      if (!playable(t)) meta.push('<span class="pl-badge again">다시 선택</span>');
      if (i === S.current) meta.push('<span>지금 선택</span>');
      b.innerHTML = '<span class="pl-name">' + escapeHtml(baseName(t.name)) + '</span><span class="pl-meta">' + meta.join('') + '</span>';
      b.addEventListener('click', function () {
        loadTrack(i, { autoplay: true });
      });
      li.appendChild(b);
      if (!t.sample) {
        var x = document.createElement('button');
        x.type = 'button'; x.className = 'pl-del'; x.setAttribute('aria-label', baseName(t.name) + ' 목록에서 빼기'); x.textContent = '✕';
        x.addEventListener('click', function () { removeTrack(i); });
        li.appendChild(x);
      }
      ul.appendChild(li);
    });
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  async function removeTrack(i) {
    var t = S.tracks[i]; if (!t || t.sample) return;
    if (i === S.current) { audio.pause(); audio.removeAttribute('src'); audio.load(); S.current = -1; S.lastId = null; clearLyrics(); updateDeck(); }
    else if (i < S.current) S.current--;
    S.tracks.splice(i, 1);
    if (urls[t.id]) { try { URL.revokeObjectURL(urls[t.id]); } catch (e) {} delete urls[t.id]; }
    await idbDel('tracks', t.id); await idbDel('lyrics', t.id);
    renderPlaylist(); saveSettingsSoon();
    toast('목록에서 뺐어요');
  }

  // ------------------------------------------------------------ track loading / playback
  function updateDeck() {
    var t = S.tracks[S.current];
    var title = $('nowTitle'), sub = $('nowSub'), tag = $('lcdTag');
    if (!t) {
      title.textContent = '곡을 골라 주세요';
      sub.textContent = '아래 “＋ 음악 불러오기”로 내 MP3를 넣어요';
      tag.textContent = '올겐 플레이어'; tag.style.visibility = 'hidden';
    } else {
      tag.style.visibility = 'visible';
      tag.textContent = t.sample ? '창작 샘플' : '내 음악';
      title.textContent = baseName(t.name);
      if (!playable(t)) sub.textContent = '앱을 다시 열어 파일을 한 번 더 골라 주세요 — 누르면 파일 선택이 열려요';
      else sub.textContent = (t.duration ? fmtTime(t.duration) + ' · ' : '') + (t.size ? fmtSize(t.size) : '') + (S.synced && S.lines.length ? ' · 🎤 노래방 가사 ' + S.lines.length + '줄' : (S.plain ? ' · 📄 일반 가사' : ''));
    }
    $('timeText').textContent = fmtTime(audio.currentTime || 0) + ' / ' + fmtTime(isFinite(audio.duration) ? audio.duration : (t && t.duration) || 0);
    $('btnPlay').textContent = audio.paused ? '▶' : '⏸';
    $('btnPlay').setAttribute('aria-label', audio.paused ? '재생' : '일시정지');
  }

  function loadTrack(i, opts) {
    opts = opts || {};
    var t = S.tracks[i]; if (!t) return;
    var url = trackUrl(t);
    if (!url) {
      pendingPickId = t.id;
      $('fileAudio').value = '';
      $('fileAudio').click();
      toast('🎵 ‘' + baseName(t.name) + '’ 파일을 다시 골라 주세요');
      return;
    }
    S.current = i; S.lastId = t.id;
    try { audio.pause(); } catch (e) {}
    audio.src = url;
    audio.load();
    applyRate();
    updateDeck();
    renderPlaylist();
    loadLyricsFor(t);
    saveSettingsSoon();
    if (opts.autoplay) play();
  }

  function play() {
    if (S.current < 0) {
      var i = S.tracks.findIndex(playable);
      if (i >= 0) { loadTrack(i, { autoplay: true }); return; }
      toast('먼저 “＋ 음악 불러오기”로 곡을 넣어 주세요');
      return;
    }
    ensureGraph();
    if (ctx && ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
    var p = audio.play();
    if (p && p.catch) p.catch(function () { toast('재생을 시작할 수 없어요 · 다시 눌러 주세요'); });
  }
  function togglePlay() { if (audio.paused) play(); else audio.pause(); }

  function nextIndex(dir) {
    var n = S.tracks.length; if (!n) return -1;
    var cand = [];
    for (var i = 0; i < n; i++) if (playable(S.tracks[i])) cand.push(i);
    if (!cand.length) return -1;
    if (S.shuffle && cand.length > 1) {
      for (var k = 0; k < 20; k++) {
        var r = cand[Math.floor(Math.random() * cand.length)];
        if (r !== S.current) return r;
      }
    }
    var cur = S.current < 0 ? (dir > 0 ? -1 : 0) : S.current;
    for (var step = 1; step <= n; step++) {
      var j = ((cur + dir * step) % n + n) % n;
      if (playable(S.tracks[j])) return j;
    }
    return S.current;
  }
  function nextTrack() { var i = nextIndex(1); if (i >= 0 && i !== S.current) loadTrack(i, { autoplay: true }); else if (i === S.current) { audio.currentTime = 0; play(); } }
  function prevTrack() {
    if (audio.currentTime > 3 && !audio.paused) { audio.currentTime = 0; return; }
    var i = nextIndex(-1);
    if (i >= 0) loadTrack(i, { autoplay: true });
  }

  audio.addEventListener('play', function () {
    $('btnPlay').textContent = '⏸'; $('btnPlay').setAttribute('aria-label', '일시정지');
    $('vu').classList.add('on');
    startLoop();
  });
  audio.addEventListener('pause', function () {
    $('btnPlay').textContent = '▶'; $('btnPlay').setAttribute('aria-label', '재생');
    $('vu').classList.remove('on');
    stopLoop(); zeroVU(); updateTimeOnly(); updateLyricsFrame();
  });
  audio.addEventListener('ended', function () { nextTrack(); });
  audio.addEventListener('timeupdate', function () { if (audio.paused) { updateTimeOnly(); updateLyricsFrame(); } });
  audio.addEventListener('loadedmetadata', function () {
    var t = S.tracks[S.current];
    var d = audio.duration;
    if (t && isFinite(d) && d > 0 && Math.abs((t.duration || 0) - d) > 0.5) {
      t.duration = Math.round(d * 10) / 10;
      idbPut('tracks', t.id, t).then(function () { renderPlaylist(); updateDeck(); });
    }
    applyRate();
    updateTimeOnly();
  });
  audio.addEventListener('error', function () {
    if (!audio.src) return;
    toast('재생 오류 · 파일을 다시 골라 주세요');
  });

  function updateTimeOnly() {
    var t = S.tracks[S.current];
    var d = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t && t.duration) || 0;
    var cur = audio.currentTime || 0;
    $('timeText').textContent = fmtTime(cur) + ' / ' + fmtTime(d);
    var sk = $('seek');
    if (document.activeElement !== sk) sk.value = d ? String(Math.round(cur / d * 1000)) : '0';
  }

  // ------------------------------------------------------------ rAF loop + VU
  var rafId = 0, phase = 0;
  function startLoop() { if (!rafId) rafId = requestAnimationFrame(loop); }
  function stopLoop() { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  function loop() {
    rafId = 0;
    updateTimeOnly();
    updateLyricsFrame();
    drawVU();
    if (!audio.paused && !audio.ended) rafId = requestAnimationFrame(loop);
  }
  function zeroVU() {
    var bars = $('vu').children;
    for (var i = 0; i < bars.length; i++) { bars[i].style.transform = 'scaleY(.08)'; }
  }
  function drawVU() {
    var bars = $('vu').children, n = bars.length;
    if (analyser && freqBuf) {
      analyser.getByteFrequencyData(freqBuf);
      for (var i = 0; i < n; i++) {
        var idx = Math.min(freqBuf.length - 1, Math.floor(i * freqBuf.length / n / 1.6));
        var v = freqBuf[idx] / 255;
        bars[i].style.transform = 'scaleY(' + (0.1 + v * 0.9).toFixed(3) + ')';
      }
    } else {
      phase += 0.09;
      for (var j = 0; j < n; j++) {
        var w = 0.25 + 0.7 * Math.abs(Math.sin(phase + j * 0.7)) * (0.5 + 0.5 * Math.sin(phase * 0.37 + j));
        bars[j].style.transform = 'scaleY(' + clamp(w, 0.08, 1).toFixed(3) + ')';
      }
    }
  }

  // ------------------------------------------------------------ lyrics
  function parseLrc(text) {
    var out = [], offset = 0;
    var rows = String(text || '').split(/\r?\n/);
    for (var i = 0; i < rows.length; i++) {
      var raw = rows[i].trim(); if (!raw) continue;
      var om = raw.match(/^\[offset:\s*([+-]?\d+(?:\.\d+)?)\s*\]$/i);
      if (om) { offset = parseFloat(om[1]) / 1000; continue; }
      var times = [], re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, m;
      while ((m = re.exec(raw))) {
        var frac = m[3] ? parseFloat('0.' + (m[3] + '000').slice(0, 3)) : 0;
        times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
      }
      if (!times.length) continue;
      var lyric = raw.replace(/^(\[[^\]]*\])+/, '').trim();
      for (var k = 0; k < times.length; k++) out.push({ t: times[k] - offset, text: lyric });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    // 가사가 빈 줄(간주)은 시간 표시용으로만 남기지 않고 뺀다
    return out.filter(function (l) { return l.text; });
  }
  function plainLines(text) {
    return String(text || '').split(/\r?\n/)
      .map(function (s) { return s.replace(/^\[[^\]]*\]/, '').trim(); })
      .filter(function (s) { return s && !/^(ti|ar|al|by|offset|length|re|ve)\s*:/i.test(s); });
  }

  function clearLyrics() { S.lines = []; S.plain = null; S.synced = false; S.noLyrics = true; S.lineIdx = -2; renderLyrics(); }

  function applyLyricsText(text, name) {
    var parsed = parseLrc(text);
    S.lyricName = name || '';
    S.lines = []; S.plain = null; S.synced = false; S.noLyrics = false;
    if (parsed.length >= 2) {
      S.lines = parsed; S.synced = true;
    } else {
      var pl = plainLines(text);
      if (pl.length) S.plain = pl; else S.noLyrics = true;
    }
    S.lineIdx = -2;
    renderLyrics();
    updateLyricsFrame();
  }

  async function loadLyricsFor(t) {
    var rec = null;
    try { rec = await idbGet('lyrics', t.id); } catch (e) {}
    if (!rec && t.sample) {
      try {
        var res = await fetch('samples/sample-lyrics.lrc');
        var txt = await res.text();
        rec = { name: 'sample-lyrics.lrc', text: txt };
        idbPut('lyrics', t.id, rec);
      } catch (e) {}
    }
    if (S.tracks[S.current] !== t) return; // 그 사이 다른 곡으로 바뀜
    if (!rec || !rec.text) { clearLyrics(); updateDeck(); return; }
    applyLyricsText(rec.text, rec.name);
    updateDeck();
  }

  function renderLyrics() {
    var box = $('lyrics'), label = $('lyricLabel'), note = $('lyricNote');
    box.className = 'lyrics';
    if (S.noLyrics || (!S.synced && !S.plain)) {
      label.textContent = '📝 가사 없음';
      note.textContent = '';
      box.innerHTML = '<p class="lyrics-empty">이 곡에 가사가 없어요.<br>“＋ 가사 (.lrc/.txt)”로 가사를 붙이면 노래방식으로 나와요.</p>';
      return;
    }
    if (S.plain) {
      label.textContent = '📄 일반 가사';
      note.textContent = '타임스탬프가 없어 손으로 스크롤해요';
      box.className = 'lyrics scroll';
      var html = '';
      for (var i = 0; i < S.plain.length; i++) html += '<p class="plain-line">' + escapeHtml(S.plain[i]) + '</p>';
      box.innerHTML = html;
      return;
    }
    // synced
    label.textContent = '🎤 노래방 가사';
    note.textContent = (S.lineIdx >= 0 ? (S.lineIdx + 1) + ' / ' + S.lines.length + '줄' : S.lines.length + '줄') + (S.sync !== 0 ? ' · 싱크 ' + (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's' : '');
    var idx = S.lineIdx;
    var wrap = document.createElement('div'); wrap.className = 'lyric-slots';
    var slots = idx < 0 ? [[0, 'next1'], [1, 'next2'], [2, 'next2'], [3, 'next2']] : [[idx - 2, 'prev2'], [idx - 1, 'prev1'], [idx, 'cur'], [idx + 1, 'next1'], [idx + 2, 'next2']];
    for (var s = 0; s < slots.length; s++) {
      var li = slots[s][0], cls = slots[s][1];
      if (li < 0 || li >= S.lines.length) continue;
      var txt = S.lines[li].text;
      var p = document.createElement('p');
      p.className = 'lyric-line ' + cls;
      p.setAttribute('data-line', String(li));
      if (cls === 'cur') {
        p.innerHTML = sungHtml(txt);
      } else {
        p.textContent = txt;
      }
      wrap.appendChild(p);
    }
    box.innerHTML = ''; box.appendChild(wrap);
  }

  function lineFill(idx, time) {
    var cur = S.lines[idx], next = S.lines[idx + 1];
    var chars = cur.text.replace(/\s+/g, '').length || 4;
    var start = cur.t;
    var span = Math.max(0.9, Math.min(chars * 0.32, 6));
    var end = start + span;
    if (next && next.t > start) end = Math.min(end, next.t);
    if (end <= start + 0.35) end = start + 0.35;
    return clamp((time - start) / (end - start), 0, 1);
  }

  function updateLyricsFrame() {
    if (!S.synced || !S.lines.length) return;
    var time = (audio.currentTime || 0) - S.sync;
    var lines = S.lines, idx = -1;
    // 현재 시각보다 먼저 시작한 마지막 줄
    var lo = 0, hi = lines.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lines[mid].t <= time) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx !== S.lineIdx) {
      S.lineIdx = idx;
      renderLyrics();
    }
    var curEl = $('lyrics').querySelector('.lyric-line.cur');
    if (!curEl) return;
    var p = idx >= 0 ? lineFill(idx, time) : 0;
    paintWipe(curEl, p);
  }
  // 글자(음절) 단위 노래방 와이프 — 줄이 두 줄로 접혀도 읽는 순서대로 색이 차요
  function sungHtml(text) {
    return escapeHtml(text).split(/(\s+)/).map(function (part) {
      if (!part) return '';
      if (/^\s+$/.test(part)) return ' ';
      return Array.from(part).map(function (c) { return '<i class="w">' + c + '</i>'; }).join('');
    }).join('');
  }
  function paintWipe(curEl, p) {
    var ws = curEl.querySelectorAll('.w'), n = ws.length;
    for (var i = 0; i < n; i++) ws[i].classList.toggle('on', (i + 0.5) / n <= p);
  }

  // ------------------------------------------------------------ file pickers
  function readDuration(url) {
    return new Promise(function (resolve) {
      var a = new Audio(); var done = false;
      function fin(v) { if (!done) { done = true; a.src = ''; resolve(v); } }
      a.preload = 'metadata';
      a.addEventListener('loadedmetadata', function () { fin(isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration * 10) / 10 : null); });
      a.addEventListener('error', function () { fin(null); });
      setTimeout(function () { fin(null); }, 4000);
      a.src = url;
    });
  }

  async function addAudioFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var added = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var id = 'user:' + f.name + ':' + f.size;
      var url = URL.createObjectURL(f);
      if (urls[id]) { try { URL.revokeObjectURL(urls[id]); } catch (e) {} }
      urls[id] = url;
      var t = S.tracks.filter(function (x) { return x.id === id; })[0];
      if (!t) {
        t = { id: id, name: f.name, size: f.size, duration: null, sample: false, addedAt: Date.now() };
        S.tracks.push(t);
        await idbPut('tracks', id, t);
      }
      added++;
      (function (tr) {
        readDuration(tr.url || urls[tr.id]).then(function (d) {
          if (d && (!tr.duration || Math.abs(tr.duration - d) > 0.5)) {
            tr.duration = d; idbPut('tracks', tr.id, tr).then(function () { renderPlaylist(); if (S.tracks[S.current] === tr) updateDeck(); });
          }
        });
      })(t);
    }
    // 다시 선택 흐름: 기다리던 곡이 있으면 바로 재생
    if (pendingPickId) {
      var want = pendingPickId; pendingPickId = null;
      var wi = S.tracks.findIndex(function (x) { return x.id === want; });
      if (wi >= 0 && playable(S.tracks[wi]) && (urls[want] !== undefined)) {
        renderPlaylist();
        loadTrack(wi, { autoplay: true });
        toast('🎵 ‘' + baseName(S.tracks[wi].name) + '’ 다시 연결했어요');
        return;
      }
    }
    renderPlaylist();
    if (S.current < 0) {
      var first = S.tracks.findIndex(function (x) { return !x.sample && playable(x); });
      // 첫 곡을 자동 선택만 해 둔다 (자동 재생은 사용자 탭에서)
      if (first >= 0) loadTrack(first, { autoplay: false });
    }
    toast('🎵 ' + added + '곡을 재생목록에 넣었어요');
  }

  async function addLyricsFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var attached = 0, firstUnmatched = true;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var text = '';
      try { text = await f.text(); } catch (e) { continue; }
      var base = baseName(f.name).trim().toLowerCase();
      var t = S.tracks.filter(function (x) { return baseName(x.name).trim().toLowerCase() === base; })[0];
      if (!t && firstUnmatched && S.current >= 0) { t = S.tracks[S.current]; firstUnmatched = false; }
      if (!t) continue;
      await idbPut('lyrics', t.id, { name: f.name, text: text });
      attached++;
      if (S.current >= 0 && S.tracks[S.current].id === t.id) applyLyricsText(text, f.name);
    }
    if (attached) {
      toast('🎤 가사를 ' + attached + '곡에 붙였어요');
      updateDeck(); renderPlaylist();
    } else {
      toast('곡 이름과 맞는 곡이 없어요 — 가사를 붙일 곡을 먼저 골라 주세요');
    }
  }

  // ------------------------------------------------------------ events
  function bind() {
    $('btnPlay').addEventListener('click', togglePlay);
    $('btnNext').addEventListener('click', nextTrack);
    $('btnPrev').addEventListener('click', prevTrack);
    $('btnShuffle').addEventListener('click', function () {
      S.shuffle = !S.shuffle;
      this.setAttribute('aria-pressed', S.shuffle ? 'true' : 'false');
      this.querySelector('span').textContent = S.shuffle ? '랜덤 ON' : '랜덤 OFF';
      saveSettingsSoon();
      toast(S.shuffle ? '🔀 랜덤 재생 ON — 곡이 끝나면 무작위로 다음 곡' : '🔀 랜덤 재생 OFF — 목록 순서대로');
    });
    $('seek').addEventListener('input', function () {
      var t = S.tracks[S.current];
      var d = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t && t.duration) || 0;
      if (d) { audio.currentTime = (this.value / 1000) * d; updateTimeOnly(); updateLyricsFrame(); }
    });
    $('vol').addEventListener('input', function () { S.vol = parseInt(this.value, 10) || 0; applyVolume(); });
    $('speed').addEventListener('input', function () { S.speed = parseInt(this.value, 10) || 100; applyRate(); });
    $('syncMinus').addEventListener('click', function () { nudgeSync(-0.5); });
    $('syncPlus').addEventListener('click', function () { nudgeSync(0.5); });
    $('syncZero').addEventListener('click', function () { S.sync = 0; syncChanged('가사 싱크를 0.0s로 되돌렸어요'); });
    $('keyMinus').addEventListener('click', function () { setKey(S.key - 1); });
    $('keyPlus').addEventListener('click', function () { setKey(S.key + 1); });
    $('keyZero').addEventListener('click', function () { setKey(0); });
    $('btnSkin').addEventListener('click', openSheet);
    $('skinClose').addEventListener('click', closeSheet);
    $('skinSheet').addEventListener('click', function (e) { if (e.target && e.target.getAttribute('data-close')) closeSheet(); });
    $('btnAddAudio').addEventListener('click', function () { pendingPickId = null; $('fileAudio').value = ''; $('fileAudio').click(); });
    $('btnAddLyrics').addEventListener('click', function () { $('fileLyrics').value = ''; $('fileLyrics').click(); });
    $('fileAudio').addEventListener('change', function () { addAudioFiles(this.files); this.value = ''; });
    $('fileLyrics').addEventListener('change', function () { addLyricsFiles(this.files); this.value = ''; });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSheet();
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    });
  }
  function setKey(v) { S.key = clamp(v, -6, 6); applyRate(); if (S.key === 0) toast('🎹 원키'); else toast('🎹 키 ' + (S.key > 0 ? '+' : '') + S.key + '반음 · 재생속도 ' + clamp((S.speed / 100) * Math.pow(2, S.key / 12), 0.25, 4).toFixed(2) + '×'); }
  function nudgeSync(d) {
    if (!S.synced) { toast('타임스탬프(LRC) 가사에서만 싱크를 조절할 수 있어요'); return; }
    var v = Math.round((S.sync + d) * 10) / 10;
    if (v > 3 || v < -3) { toast(v > 3 ? '더 늦출 수 없어요 (최대 +3.0s)' : '더 앞당길 수 없어요 (최대 −3.0s)'); return; }
    S.sync = v; syncChanged('가사 싱크 ' + (v > 0 ? '+' : '') + v.toFixed(1) + 's' + (v > 0 ? ' (가사가 늦게)' : v < 0 ? ' (가사가 빨리)' : ''));
  }
  function syncChanged(msg) {
    updateChips(); updateLyricsFrame();
    if (!audio.paused) { /* loop handles it */ } else { updateLyricsFrame(); }
    if (S.synced) renderLyrics();
    saveSettingsSoon(); toast(msg);
  }

  // ------------------------------------------------------------ service worker
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var ok = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!ok) return;
    var reg = function () { navigator.serviceWorker.register('sw.js').catch(function () {}); };
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }

  // ------------------------------------------------------------ init
  async function init() {
    var st = null;
    try { st = await idbGet('kv', 'settings'); } catch (e) {}
    if (st) {
      S.skin = st.skin || 'classic';
      S.vol = clamp(parseInt(st.vol, 10) || 100, 0, 200);
      S.sync = clamp(parseFloat(st.sync) || 0, -3, 3);
      S.key = clamp(parseInt(st.key, 10) || 0, -6, 6);
      S.speed = clamp(parseInt(st.speed, 10) || 100, 50, 150);
      S.shuffle = !!st.shuffle;
      S.lastId = st.lastId || null;
    }
    var saved = [];
    try { saved = await idbAll('tracks'); } catch (e) {}
    saved = (saved || []).filter(function (t) { return t && t.id && !t.sample; });
    saved.sort(function (a, b) { return (a.addedAt || 0) - (b.addedAt || 0); });
    S.tracks = [SAMPLE_META].concat(saved);

    $('vol').value = String(S.vol);
    $('speed').value = String(S.speed);
    $('btnShuffle').setAttribute('aria-pressed', S.shuffle ? 'true' : 'false');
    $('btnShuffle').querySelector('span').textContent = S.shuffle ? '랜덤 ON' : '랜덤 OFF';

    bind();
    applySkin(S.skin, false);
    applyVolume();
    applyRate();
    updateChips();
    renderPlaylist();
    updateDeck();

    // 마지막에 고른 곡(처음이면 창작 샘플)을 선택만 해 둔다 — 소리는 사용자가 ▶를 눌러야 나요
    var want = S.lastId || SAMPLE_ID;
    var i = S.tracks.findIndex(function (t) { return t.id === want; });
    if (i < 0) i = 0;
    if (S.tracks[i]) {
      S.current = i;
      var u = trackUrl(S.tracks[i]);
      if (u) { audio.src = u; audio.load(); }
      loadLyricsFor(S.tracks[i]);
      updateDeck(); renderPlaylist();
    }
    registerSW();
    document.documentElement.dataset.ready = '1';
  }

  // 테스트용 상태 훅 (읽기 전용 용도)
  window.__olgen = {
    state: S,
    audio: audio,
    graphState: function () { return graphState; },
    applySkin: applySkin,
    applyLyricsText: applyLyricsText,
    parseLrc: parseLrc
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
