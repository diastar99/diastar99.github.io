/* SX900 미디 스튜디오 PWA v1.0 — 내 .mid·.lrc를 아이폰 파일 앱에서 불러와
 * 간이 악보·색소폰 키 이조(원키·알토 E♭·테너 B♭·KEY ±)·노래방 가사·WebAudio 신디 미리듣기·Web MIDI(CC 7)로 재생.
 * 파일은 기기 밖으로 나가지 않고, IndexedDB에는 메타·가사·설정만 저장합니다. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  var PC = { 'C': 0, 'C#': 1, 'Db': 1, 'C♯': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'D♯': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'F♯': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'G♯': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'A♯': 10, 'B': 11 };
  var SAX = { concert: 0, alto: 9, tenor: 2 };
  var SAX_LABEL = { concert: '원키 (콘서트)', alto: '알토 E♭', tenor: '테너 B♭' };
  var TEXTSIZES = ['normal', 'large', 'xlarge'];
  var TEXTSIZE_LABEL = { normal: '보통', large: '크게', xlarge: '왕크게' };
  var SAMPLE_ID = 'sample:byeolbit';
  var SAMPLE_META = { id: SAMPLE_ID, name: '별빛 산책 (창작 샘플)', size: 1467, duration: 40.0, bpm: 96, sample: true, addedAt: 0 };
  var MIDI_IOS_MSG = '아이폰 Safari는 USB MIDI를 기본 지원하지 않아, 실기기 연결은 Web MIDI Browser 앱 또는 별도 네이티브 iOS 앱이 필요해요';

  var S = {
    skin: 'classic', textsize: 'normal', vol: 100, sync: 0, sax: 'concert', keyShift: 0,
    shuffleOff: true, lastId: null,
    tracks: [], current: -1,
    data: null, posMs: 0, barIdx: -1,
    lines: [], plain: null, synced: false, noLyrics: true, lyricName: '', lineIdx: -2
  };
  var buffers = Object.create(null);   // track id -> ArrayBuffer (이번 세션에 고른 파일)
  var pendingPickId = null;
  var pickedOnce = false;

  // ------------------------------------------------------------ IndexedDB
  var DB_NAME = 'sx900-pwa', DB_VER = 1;
  var dbp = null, mem = { tracks: {}, lyrics: {}, kv: {} };
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') { reject(new Error('no idb')); return; }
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
        var t = db.transaction(store, mode), st = t.objectStore(store), req = fn(st);
        t.oncomplete = function () { resolve(req && 'result' in req ? req.result : undefined); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  function idbGet(store, key) { return tx(store, 'readonly', function (st) { return st.get(key); }).catch(function () { return mem[store][key]; }); }
  function idbPut(store, key, val) { mem[store][key] = val; return tx(store, 'readwrite', function (st) { return st.put(val, key); }).catch(function () {}); }
  function idbDel(store, key) { delete mem[store][key]; return tx(store, 'readwrite', function (st) { return st.delete(key); }).catch(function () {}); }
  function idbAll(store) {
    return tx(store, 'readonly', function (st) { return st.getAll(); }).catch(function () {
      return Object.keys(mem[store]).map(function (k) { return mem[store][k]; });
    });
  }

  // ------------------------------------------------------------ helpers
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
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function fmtTime(s) { s = Math.max(0, Math.round(s || 0)); var m = Math.floor(s / 60), r = s % 60; return m + ':' + (r < 10 ? '0' : '') + r; }
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
  function baseName(n) { return String(n || '').replace(/\.[^.]+$/, ''); }
  function noteName(midi) { return NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1); }
  function fullOffset() { return SAX[S.sax] + S.keyShift; }

  var toastTimer = 0;
  function toast(msg) {
    var el = $('toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  // ------------------------------------------------------------ skin (SkinTheme.java 5종)
  function patternLayer(th) {
    var p = th.pattern, a08 = hexA(p, 0.08), a14 = hexA(p, 0.14), a22 = hexA(p, 0.22), a30 = hexA(p, 0.30);
    switch (th.patternStyle) {
      case 'wood': return 'repeating-linear-gradient(90deg,' + a08 + ' 0 2px,transparent 2px 27px),repeating-linear-gradient(0deg,' + a08 + ' 0 1px,transparent 1px 90px),radial-gradient(90% 50% at 50% 0%,' + a14 + ',transparent 70%)';
      case 'velvet': return 'radial-gradient(120% 55% at 50% 0%,' + a30 + ',transparent 70%),repeating-linear-gradient(45deg,' + a08 + ' 0 2px,transparent 2px 10px)';
      case 'cybergrid': return 'linear-gradient(' + a22 + ' 1px,transparent 1px) 0 0/28px 28px,linear-gradient(90deg,' + a22 + ' 1px,transparent 1px) 0 0/28px 28px,radial-gradient(100% 45% at 50% 0%,' + a14 + ',transparent 70%)';
      case 'aluminum': return 'repeating-linear-gradient(0deg,' + a14 + ' 0 1px,transparent 1px 4px),radial-gradient(110% 50% at 50% 0%,' + a14 + ',transparent 70%)';
      default: return 'radial-gradient(circle,' + a22 + ' 1px,transparent 1.5px) 0 0/18px 18px';
    }
  }
  function applySkin(id, save) {
    var list = window.SKIN_THEMES || [];
    var th = list.filter(function (t) { return t.id === id; })[0] || list[0];
    if (!th) return;
    var r = document.documentElement;
    r.dataset.skin = th.id; r.dataset.pattern = th.patternStyle;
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
      b.innerHTML = '<span class="skin-swatch" aria-hidden="true"><i style="background:' + t.accentTop + '"></i><i style="background:' + t.lcdTop + '"></i><i style="background:' + t.ground + '"></i></span>' +
        '<span class="skin-info"><strong>' + t.name + '</strong><small>' + t.desc + '</small></span>' +
        '<span class="skin-check">' + (t.id === S.skin ? '✓ 사용 중' : '') + '</span>';
      b.addEventListener('click', function () { applySkin(t.id); closeSheet(); toast('🎨 스킨: ' + t.name); });
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function openSheet() { $('skinSheet').hidden = false; }
  function closeSheet() { $('skinSheet').hidden = true; }

  // ------------------------------------------------------------ settings
  var saveTimer = 0;
  function saveSettingsSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      idbPut('kv', 'settings', { skin: S.skin, textsize: S.textsize, vol: S.vol, sync: S.sync, sax: S.sax, keyShift: S.keyShift, lastId: S.lastId });
    }, 250);
  }

  // ============================================================ MIDI PARSER
  function utf8(buf, off, len) {
    try { return new TextDecoder('utf-8').decode(new Uint8Array(buf, off, len)); }
    catch (e) { var s = ''; for (var i = 0; i < len; i++) s += String.fromCharCode(new Uint8Array(buf, off + i, 1)[0]); return s; }
  }
  function midiErr(msg) { var e = new Error(msg); e.midi = true; return e; }

  function parseMidi(buffer) {
    var dv = new DataView(buffer), len = buffer.byteLength;
    function str(o, n) { var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(o + i)); return s; }
    if (len < 14 || str(0, 4) !== 'MThd') throw midiErr('MIDI 헤더가 아니에요 · .mid 파일인지 확인해 주세요');
    var hlen = dv.getUint32(4);
    var format = dv.getUint16(8), ntrks = dv.getUint16(10), division = dv.getUint16(12);
    if (division & 0x8000) throw midiErr('이 SMPTE 방식 MIDI는 아직 읽지 못해요');
    var ppq = division || 480;
    var pos = 8 + hlen;
    var tempoEvents = [], timeSig = null, rawNotes = [], programs = {}, channelNames = {}, lyricsEvents = [];
    var maxTick = 0, noteTotal = 0;

    for (var tr = 0; tr < ntrks && pos + 8 <= len; tr++) {
      var cid = str(pos, 4);
      if (cid !== 'MTrk') { var sl = dv.getUint32(pos + 4); pos += 8 + sl; continue; }
      var tlen = dv.getUint32(pos + 4);
      var end = Math.min(len, pos + 8 + tlen), p = pos + 8;
      var tick = 0, running = 0, active = {}, trName = '', trChans = {};
      while (p < end) {
        var d = 0, b, guard = 0;
        do { if (p >= end) break; b = dv.getUint8(p++); d = (d << 7) | (b & 0x7f); if (++guard > 5) throw midiErr('MIDI 시간 값이 손상됐어요'); } while (b & 0x80);
        tick += d;
        if (p >= end) break;
        var st = dv.getUint8(p);
        if (st & 0x80) { p++; if (st < 0xF0) running = st; }
        else { st = running; if (!st) throw midiErr('MIDI 이벤트 형식 오류'); }
        if (st === 0xFF) {
          if (p >= end) break;
          var type = dv.getUint8(p++), l = 0;
          do { b = dv.getUint8(p++); l = (l << 7) | (b & 0x7f); } while (b & 0x80);
          var q = p; p += l;
          if (type === 0x51 && l >= 3) tempoEvents.push({ tick: tick, us: (dv.getUint8(q) << 16) | (dv.getUint8(q + 1) << 8) | dv.getUint8(q + 2) });
          else if (type === 0x58 && l >= 2 && !timeSig) timeSig = { num: dv.getUint8(q) || 4, den: Math.pow(2, Math.min(6, dv.getUint8(q + 1))) };
          else if (type === 0x03 && l > 0 && !trName) trName = utf8(buffer, q, l);
          else if ((type === 0x01 || type === 0x05) && l > 0) lyricsEvents.push({ tick: tick, text: utf8(buffer, q, l) });
          else if (type === 0x2F) { if (tick > maxTick) maxTick = tick; break; }
        } else if (st === 0xF0 || st === 0xF7) {
          var l2 = 0; do { b = dv.getUint8(p++); l2 = (l2 << 7) | (b & 0x7f); } while (b & 0x80);
          p += l2;
        } else {
          var cmd = st & 0xF0, ch = st & 0x0F;
          trChans[ch] = true;
          if (cmd === 0xC0) { var d1 = dv.getUint8(p++); programs[ch] = d1; }
          else if (cmd === 0xD0) { p++; }
          else {
            var a = dv.getUint8(p++), v = dv.getUint8(p++);
            if (cmd === 0x90 && v > 0) {
              var k = ch + ':' + a;
              (active[k] || (active[k] = [])).push({ tick: tick, vel: v });
            } else if (cmd === 0x80 || (cmd === 0x90 && v === 0)) {
              var arr = active[ch + ':' + a];
              if (arr && arr.length) { var o = arr.shift(); rawNotes.push({ ch: ch, midi: a, vel: o.vel, t0: o.tick, t1: tick }); noteTotal++; }
            }
          }
        }
        if (tick > maxTick) maxTick = tick;
      }
      // 트랙 끝에서 안 닫힌 노트는 끝 시각으로 닫는다
      Object.keys(active).forEach(function (k) {
        var chx = parseInt(k.split(':')[0], 10), mx = parseInt(k.split(':')[1], 10);
        active[k].forEach(function (o) { rawNotes.push({ ch: chx, midi: mx, vel: o.vel, t0: o.tick, t1: Math.max(o.tick + ppq / 8, tick) }); noteTotal++; });
      });
      if (trName) Object.keys(trChans).forEach(function (c) { (channelNames[c] = channelNames[c] || []).push(trName); });
      pos = end;
    }
    if (!noteTotal) throw midiErr('이 파일에는 연주할 노트가 없어요');

    // ---- tempo map
    tempoEvents.sort(function (a, b) { return a.tick - b.tick; });
    if (!tempoEvents.length || tempoEvents[0].tick > 0) tempoEvents.unshift({ tick: 0, us: 500000 });
    var tmap = [], accMs = 0, lastTick = 0, lastUs = tempoEvents[0].us;
    tempoEvents.forEach(function (e) {
      if (e.tick > lastTick) { accMs += (e.tick - lastTick) * lastUs / 1000 / ppq; lastTick = e.tick; }
      lastUs = e.us; tmap.push({ tick: e.tick, ms: accMs, us: e.us });
    });
    function tickToMs(tk) {
      var lo = 0, hi = tmap.length - 1, idx = 0;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (tmap[mid].tick <= tk) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
      var e = tmap[idx];
      return e.ms + (tk - e.tick) * e.us / 1000 / ppq;
    }
    var endTick = Math.max(maxTick, rawNotes.reduce(function (m, n) { return Math.max(m, n.t1); }, 0));
    if (endTick <= 0) endTick = ppq * 4 * 8;

    var notes = rawNotes.map(function (n) {
      var tMs = tickToMs(n.t0), eMs = tickToMs(n.t1);
      return { tMs: tMs, durMs: Math.max(25, eMs - tMs), t0Tick: n.t0, t1Tick: n.t1, midi: n.midi, vel: n.vel, ch: n.ch, prog: programs[n.ch] || 0 };
    }).sort(function (a, b) { return a.tMs - b.tMs || a.midi - b.midi; });

    // ---- channel summary
    var chMap = {};
    notes.forEach(function (n) {
      var c = chMap[n.ch] || (chMap[n.ch] = { ch: n.ch, prog: n.prog, count: 0 });
      c.count++;
    });
    var channels = Object.keys(chMap).map(function (k) { return chMap[k]; }).sort(function (a, b) { return a.ch - b.ch; });
    var gm = window.GM_NAMES || [];
    channels.forEach(function (c) { c.name = c.ch === 9 ? '드럼' : (gm[c.prog] || '악기'); });

    var ts = timeSig || { num: 4, den: 4 };
    var bars = Math.max(1, Math.round(endTick / (ppq * ts.num * 4 / ts.den)));
    var data = {
      format: format, ppq: ppq, timeSig: ts, bpm: Math.round(60000000 / tmap[0].us),
      durationMs: Math.round(tickToMs(endTick)), tickToMs: tickToMs, totalTicks: endTick,
      notes: notes, channels: channels, channelNames: channelNames,
      lyricsEvents: lyricsEvents, barCount: bars, name: (channelNames && Object.keys(channelNames).length ? channelNames[Object.keys(channelNames)[0]][0] : '')
    };
    analyze(data);
    return data;
  }

  // ------------------------------------------------------------ 분석: 멜로디 채널 · 코드 · 마디(간이 악보)
  function detectMelody(parsed) {
    var chans = parsed.channels.filter(function (c) { return c.ch !== 9 && c.count >= 3; });
    if (!chans.length) chans = parsed.channels.filter(function (c) { return c.count >= 1; });
    if (!chans.length) return -1;
    var hintRe = /(melody|mel\b|vocal|voice|lead|right|rh\b|top|보컬|멜로디|주선율|가락|선율|노래)/i;
    for (var i = 0; i < chans.length; i++) {
      var names = parsed.channelNames[chans[i].ch] || [];
      for (var j = 0; j < names.length; j++) if (hintRe.test(names[j])) return chans[i].ch;
    }
    var best = -1, bestScore = -1e9;
    for (var k = 0; k < chans.length; k++) {
      var c = chans[k];
      var ns = parsed.notes.filter(function (n) { return n.ch === c.ch; });
      var sum = 0; for (var a = 0; a < ns.length; a++) sum += ns[a].midi;
      var avg = sum / ns.length;
      var ov = 0, endT = -1;
      for (var b = 0; b < ns.length; b++) { if (ns[b].tMs < endT - 15) ov++; if (ns[b].tMs + ns[b].durMs > endT) endT = ns[b].tMs + ns[b].durMs; }
      var mono = 1 - ov / ns.length;
      var score = avg + 14 * mono - (ns.length < 8 ? 4 : 0);
      if (score > bestScore) { bestScore = score; best = c.ch; }
    }
    return best;
  }

  var CHORD_TPL = [
    ['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['m7', [0, 3, 7, 10]], ['M7', [0, 4, 7, 11]],
    ['m7♭5', [0, 3, 6, 10]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
    ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]]
  ];
  function detectChord(pcs, bassPc) {
    if (!pcs || pcs.length < 2) return null;
    var best = null;
    for (var root = 0; root < 12; root++) {
      for (var ti = 0; ti < CHORD_TPL.length; ti++) {
        var iv = CHORD_TPL[ti][1], have = 0;
        for (var k = 0; k < iv.length; k++) if (pcs.indexOf((root + iv[k]) % 12) >= 0) have++;
        if (have < 2) continue;
        var missing = iv.length - have, extra = pcs.length - have;
        var score = have * 2 - missing * 1.6 - extra * 1.3 + (root === bassPc ? 0.9 : 0) - ti * 0.05;
        if (!best || score > best.score) best = { rootPc: root, suf: CHORD_TPL[ti][0], score: score };
      }
    }
    if (!best || best.score < 2.0) return null;
    return best;
  }

  function analyze(parsed) {
    parsed.melodyCh = detectMelody(parsed);
    var ts = parsed.timeSig, ticksPerBar = parsed.ppq * ts.num * 4 / ts.den;
    var half = ticksPerBar / 2;
    var harmAll = parsed.notes.filter(function (n) { return n.ch !== 9; });
    var harmAcc = harmAll.filter(function (n) { return n.ch !== parsed.melodyCh; });
    var harm = harmAcc.length >= 6 ? harmAcc : harmAll;   // 반주 파트가 있으면 반주만으로 코드를 판정
    var timeline = [], lastKey = null;
    for (var t = 0; t < parsed.totalTicks; t += half) {
      var pcsSet = {}, bass = 999;
      for (var i = 0; i < harm.length; i++) {
        var n = harm[i];
        if (n.t0Tick <= t && n.t1Tick > t) { pcsSet[n.midi % 12] = true; if (n.midi < bass) bass = n.midi; }
      }
      var pcs = Object.keys(pcsSet).map(Number);
      var ch = detectChord(pcs, bass === 999 ? -1 : bass % 12);
      var key = ch ? ch.rootPc + ':' + ch.suf : null;
      if (key !== lastKey) { if (ch) timeline.push({ tMs: parsed.tickToMs(t), rootPc: ch.rootPc, suf: ch.suf }); lastKey = key; }
    }
    parsed.chords = timeline;
    // 마디별 간이 악보
    var mel = parsed.notes.filter(function (n) { return n.ch === parsed.melodyCh; });
    parsed.melody = mel;
    var bars = [];
    for (var b = 0; b * ticksPerBar < parsed.totalTicks; b++) {
      var bMs = parsed.tickToMs(b * ticksPerBar), eMs = parsed.tickToMs((b + 1) * ticksPerBar);
      var chord = null;
      for (var c = timeline.length - 1; c >= 0; c--) if (timeline[c].tMs <= bMs + 1) { chord = timeline[c]; break; }
      var ns = mel.filter(function (n) { return n.tMs >= bMs - 8 && n.tMs < eMs - 8; });
      bars.push({ i: b, tMs: bMs, endMs: eMs, chord: chord, notes: ns });
    }
    parsed.bars = bars;
  }

  // ============================================================ SYNTH (WebAudio)
  var actx = null, master = null, analyser = null, freqBuf = null, noiseBuf = null;
  var voices = new Set();
  var schedTimer = 0, nextIdx = 0, playing = false, startedCtxTime = 0, startedPos = 0;
  var rafId = 0, phase = 0;

  function ensureAudio() {
    if (actx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { toast('이 브라우저에서는 소리를 낼 수 없어요'); return false; }
    try {
      actx = new AC();
      master = actx.createGain(); master.gain.value = (S.vol / 100) * 0.72;
      analyser = actx.createAnalyser(); analyser.fftSize = 64; analyser.smoothingTimeConstant = 0.72;
      master.connect(analyser); analyser.connect(actx.destination);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      var nb = actx.createBuffer(1, Math.floor(actx.sampleRate * 0.2), actx.sampleRate), nd = nb.getChannelData(0);
      for (var i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      noiseBuf = nb;
      return true;
    } catch (e) { actx = null; toast('이 브라우저에서는 소리를 낼 수 없어요'); return false; }
  }

  function trackVoice(nodes, gain) {
    var v = { nodes: nodes, gain: gain };
    voices.add(v);
    var last = nodes[nodes.length - 1];
    last.onended = function () { voices.delete(v); try { gain.disconnect(); } catch (e) {} };
    return v;
  }
  function stopVoices() {
    if (!actx) { voices.clear(); return; }
    var now = actx.currentTime;
    voices.forEach(function (v) {
      try { v.gain.gain.cancelScheduledValues(now); v.gain.gain.setValueAtTime(0, now); } catch (e) {}
      v.nodes.forEach(function (o) { try { o.stop(now); } catch (e) {} });
    });
    voices.clear();
  }
  function drumHit(when, midi, vol) {
    // 간단한 타격음: 노이즈 + 낮은 사인 (킥/스네어/하이햇 대략 구분)
    var g = actx.createGain(); g.connect(master);
    var src, peak = 0.16 * vol;
    if (midi === 35 || midi === 36 || (midi >= 35 && midi <= 36)) {
      var o = actx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(120, when); o.frequency.exponentialRampToValueAtTime(45, when + 0.12);
      o.connect(g); g.gain.setValueAtTime(peak * 1.6, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.16);
      o.start(when); o.stop(when + 0.18); trackVoice([o], g);
    } else {
      src = actx.createBufferSource(); src.buffer = noiseBuf;
      var f = actx.createBiquadFilter(); f.type = midi === 38 || midi === 40 ? 'bandpass' : 'highpass'; f.frequency.value = midi === 38 || midi === 40 ? 1800 : 6000;
      src.connect(f); f.connect(g);
      g.gain.setValueAtTime(peak, when); g.gain.exponentialRampToValueAtTime(0.001, when + (midi <= 42 ? 0.05 : 0.12));
      src.start(when); src.stop(when + 0.14); trackVoice([src], g);
    }
  }
  function scheduleNote(n, when) {
    var durS = Math.max(0.05, n.durMs / 1000), midi = n.midi + S.keyShift, vel = (n.vel || 80) / 100;
    if (n.ch === 9) { drumHit(when, n.midi, vel); return; }
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    var g = actx.createGain(); g.connect(master);
    var isMel = n.ch === S.data.melodyCh;
    var isBass = (n.prog >= 32 && n.prog <= 39) || midi < 50;
    if (isMel) {
      var o = actx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      var o2 = actx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
      var g2 = actx.createGain(); g2.gain.value = 0.22; o2.connect(g2); g2.connect(g);
      o.connect(g);
      var peak = 0.26 * vel;
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(peak, when + 0.012);
      g.gain.setTargetAtTime(peak * 0.62, when + 0.02, 0.12);
      g.gain.setTargetAtTime(0, when + Math.max(0.06, durS * 0.92), 0.06);
      o.start(when); o2.start(when); o.stop(when + durS + 0.35); o2.stop(when + durS + 0.35);
      trackVoice([o, o2], g);
    } else if (isBass) {
      var ob = actx.createOscillator(); ob.type = 'sine'; ob.frequency.value = f; ob.connect(g);
      var pb = 0.3 * vel;
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(pb, when + 0.02);
      g.gain.setTargetAtTime(pb * 0.6, when + 0.05, 0.2);
      g.gain.setTargetAtTime(0, when + Math.max(0.08, durS * 0.9), 0.08);
      ob.start(when); ob.stop(when + durS + 0.3);
      trackVoice([ob], g);
    } else {
      var oc = actx.createOscillator(); oc.type = 'sawtooth'; oc.frequency.value = f;
      var lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(2400, f * 4);
      var oc2 = actx.createOscillator(); oc2.type = 'triangle'; oc2.frequency.value = f * 1.003;
      oc.connect(lp); lp.connect(g); oc2.connect(g);
      var pc = 0.055 * vel;
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(pc, when + 0.05);
      g.gain.setTargetAtTime(pc * 0.7, when + 0.1, 0.3);
      g.gain.setTargetAtTime(0, when + Math.max(0.1, durS * 0.9), 0.12);
      oc.start(when); oc2.start(when); oc.stop(when + durS + 0.4); oc2.stop(when + durS + 0.4);
      trackVoice([oc, oc2], g);
    }
  }
  function lowerBound(arr, tMs) {
    var lo = 0, hi = arr.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid].tMs < tMs) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function getPosMs() {
    if (!playing || !S.data) return S.posMs;
    return clamp(startedPos + (actx.currentTime - startedCtxTime) * 1000, 0, S.data.durationMs);
  }
  function playFrom(ms) {
    if (!S.data) { toast('곡을 먼저 골라 주세요'); return; }
    if (!ensureAudio()) return;
    if (actx.state === 'suspended') { try { actx.resume(); } catch (e) {} }
    stopVoices();
    ms = clamp(ms, 0, S.data.durationMs);
    if (ms >= S.data.durationMs - 40) ms = 0;
    S.posMs = ms; playing = true;
    startedCtxTime = actx.currentTime + 0.07; startedPos = ms;
    master.gain.setTargetAtTime((S.vol / 100) * 0.72, actx.currentTime, 0.02);
    var notes = S.data.notes;
    nextIdx = lowerBound(notes, ms - 1);
    while (nextIdx > 0 && notes[nextIdx - 1].tMs + notes[nextIdx - 1].durMs > ms) nextIdx--;
    $('btnPlay').textContent = '⏸'; $('btnPlay').setAttribute('aria-label', '일시정지');
    $('vu').classList.add('on');
    clearInterval(schedTimer); schedTimer = setInterval(schedulerTick, 40);
    schedulerTick();
    if (!rafId) rafId = requestAnimationFrame(loop);
  }
  function schedulerTick() {
    if (!playing || !S.data || !actx) return;
    var nowMs = getPosMs(), horizon = nowMs + 300, notes = S.data.notes;
    while (nextIdx < notes.length && notes[nextIdx].tMs <= horizon) {
      var n = notes[nextIdx++];
      if (n.tMs + n.durMs < nowMs - 30) continue;
      var when = startedCtxTime + (n.tMs - startedPos) / 1000;
      if (when < actx.currentTime - 0.03) when = actx.currentTime + 0.005;
      scheduleNote(n, when);
    }
  }
  function pausePlayback() {
    if (!playing) return;
    S.posMs = getPosMs(); playing = false;
    clearInterval(schedTimer); schedTimer = 0;
    stopVoices();
    $('btnPlay').textContent = '▶'; $('btnPlay').setAttribute('aria-label', '재생');
    $('vu').classList.remove('on'); zeroVU();
    renderTransport(); updateLyricFrame(); updateChord();
  }
  function stopPlayback(reset) {
    if (playing) pausePlayback();
    if (reset) { S.posMs = 0; renderTransport(); updateChord(); updateScoreHighlight(true); }
  }
  function onEnded() {
    playing = false; clearInterval(schedTimer); schedTimer = 0; stopVoices();
    S.posMs = 0;
    $('btnPlay').textContent = '▶'; $('btnPlay').setAttribute('aria-label', '재생');
    $('vu').classList.remove('on'); zeroVU();
    renderTransport(); updateLyricFrame(); updateChord(); updateScoreHighlight(true);
  }
  function togglePlay() { if (playing) pausePlayback(); else if (S.data) playFrom(S.posMs); else if (S.current >= 0) selectTrack(S.current, { autoplay: true }); else toast('곡을 먼저 골라 주세요'); }

  // ------------------------------------------------------------ loop / VU
  function zeroVU() { var b = $('vu').children; for (var i = 0; i < b.length; i++) b[i].style.transform = 'scaleY(.08)'; }
  function drawVU() {
    var bars = $('vu').children, n = bars.length;
    if (analyser && freqBuf) {
      analyser.getByteFrequencyData(freqBuf);
      for (var i = 0; i < n; i++) {
        var idx = Math.min(freqBuf.length - 1, Math.floor(i * freqBuf.length / n / 1.6));
        bars[i].style.transform = 'scaleY(' + (0.1 + (freqBuf[idx] / 255) * 0.9).toFixed(3) + ')';
      }
    } else {
      phase += 0.09;
      for (var j = 0; j < n; j++) bars[j].style.transform = 'scaleY(' + clamp(0.25 + 0.7 * Math.abs(Math.sin(phase + j * 0.7)) * (0.5 + 0.5 * Math.sin(phase * 0.37 + j)), 0.08, 1).toFixed(3) + ')';
    }
  }
  function loop() {
    rafId = 0;
    if (!playing || !S.data) return;
    if (getPosMs() >= S.data.durationMs - 5) { onEnded(); return; }
    renderTransport(); updateLyricFrame(); updateChord(); updateScoreHighlight(false); drawVU();
    rafId = requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ render: transport / deck
  function renderTransport() {
    if (!S.data) { $('timeText').textContent = '0:00 / 0:00'; $('seek').value = '0'; return; }
    var dur = S.data.durationMs / 1000, cur = (playing ? getPosMs() : S.posMs) / 1000;
    $('timeText').textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
    var sk = $('seek'); if (document.activeElement !== sk) sk.value = String(Math.round(dur ? cur / dur * 1000 : 0));
  }
  function renderChips() {
    var k = $('stKey');
    k.textContent = '키 ' + SAX_LABEL[S.sax] + (S.keyShift ? ' ' + (S.keyShift > 0 ? '+' : '') + S.keyShift : '');
    k.classList.toggle('hot', S.sax !== 'concert' || S.keyShift !== 0);
    var bpm = S.data ? S.data.bpm : 0;
    $('stBpm').textContent = '♩ ' + (bpm || '—');
    var v = $('stVol'); v.textContent = '음량 ' + S.vol + '%'; v.classList.toggle('hot', S.vol !== 100);
    var sy = $('stSync'); sy.textContent = '싱크 ' + (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's'; sy.classList.toggle('hot', S.sync !== 0);
    $('syncOut').textContent = (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's';
  }
  function updateDeck() {
    var t = S.tracks[S.current], d = S.data;
    var tag = $('lcdTag'), title = $('nowTitle'), sub = $('nowSub');
    if (!t) {
      tag.style.visibility = 'hidden'; title.textContent = '곡을 골라 주세요';
      sub.textContent = '아래 “＋ MIDI 불러오기”로 내 .mid 파일을 넣어요';
    } else {
      tag.style.visibility = 'visible'; tag.textContent = t.sample ? '창작 샘플' : '내 MIDI';
      title.textContent = baseName(t.name);
      if (!buffers[t.id] && !t.sample) sub.textContent = '앱을 다시 열어 파일을 한 번 더 골라 주세요 — 누르면 파일 선택이 열려요';
      else if (d) {
        var melCh = d.channels.filter(function (c) { return c.ch === d.melodyCh; })[0];
        sub.textContent = '♩' + d.bpm + ' · ' + d.timeSig.num + '/' + d.timeSig.den + ' · ' + fmtTime(d.durationMs / 1000) +
          ' · ' + d.channels.length + '파트' + (melCh ? ' · 멜로디 ' + melCh.name : '');
      } else sub.textContent = '';
    }
    $('btnPlay').textContent = playing ? '⏸' : '▶';
    $('btnPlay').setAttribute('aria-label', playing ? '일시정지' : '재생');
    $('scoreCount').textContent = d ? (d.barCount + '마디 · 멜로디 ' + d.melody.length + '음') : '';
    renderTransport(); renderChips();
  }

  // ------------------------------------------------------------ render: chords
  function chordText(entry, shift) {
    if (!entry) return '—';
    var pc = ((entry.rootPc + shift) % 12 + 12) % 12;
    return NAMES[pc] + entry.suf;
  }
  function updateChord() {
    var now = $('chordNow'), next = $('chordNext');
    if (!S.data || !S.data.chords.length) { now.textContent = '—'; next.textContent = '코드를 찾지 못했어요 (멜로디만 있는 파일)'; return; }
    var ms = playing ? getPosMs() : S.posMs, list = S.data.chords, idx = -1;
    for (var i = 0; i < list.length; i++) { if (list[i].tMs <= ms + 30) idx = i; else break; }
    var off = fullOffset();
    now.textContent = idx >= 0 ? chordText(list[idx], off) : chordText(list[0], off);
    var nx = idx + 1 < list.length ? list[idx + 1] : null;
    next.textContent = nx ? '다음 코드 ' + chordText(nx, off) : '다음 코드 — (마지막 코드)';
  }

  // ------------------------------------------------------------ render: 간이 악보
  var scoreNoteEls = [], scoreBarEls = [], scoreCurBar = -1;
  function renderScore() {
    var box = $('score'); box.innerHTML = ''; scoreNoteEls = []; scoreBarEls = []; scoreCurBar = -1;
    if (!S.data || !S.data.bars.length) { box.innerHTML = '<span class="score-empty">MIDI를 불러오면 마디별 간이 악보가 여기에 나와요.</span>'; return; }
    var off = fullOffset();
    S.data.bars.forEach(function (bar) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'bar'; b.dataset.bar = String(bar.i);
      var small = document.createElement('small');
      small.textContent = (bar.i + 1) + '마디' + (bar.chord ? ' · ' + chordText(bar.chord, off) : '');
      var notesWrap = document.createElement('span'); notesWrap.className = 'notes';
      var list = [];
      bar.notes.forEach(function (n) {
        var i = document.createElement('i');
        i.textContent = noteName(n.midi + off);
        i.dataset.t = String(Math.round(n.tMs));
        notesWrap.appendChild(i);
        list.push({ note: n, el: i });
      });
      if (!bar.notes.length) { var dash = document.createElement('i'); dash.textContent = '·'; dash.style.opacity = '.35'; notesWrap.appendChild(dash); }
      b.appendChild(small); b.appendChild(notesWrap);
      b.addEventListener('click', function () { seekTo(bar.tMs); });
      box.appendChild(b);
      scoreBarEls.push(b); scoreNoteEls.push(list);
    });
    updateScoreHighlight(true);
  }
  function updateScoreHighlight(force) {
    if (!S.data) return;
    var ms = playing ? getPosMs() : S.posMs;
    var barIdx = -1, bars = S.data.bars;
    for (var i = 0; i < bars.length; i++) { if (bars[i].tMs <= ms + 1 && ms < bars[i].endMs) { barIdx = i; break; } }
    if (barIdx >= 0 && (force || barIdx !== scoreCurBar)) {
      if (scoreBarEls[scoreCurBar]) scoreBarEls[scoreCurBar].classList.remove('cur');
      scoreCurBar = barIdx;
      if (scoreBarEls[barIdx]) {
        scoreBarEls[barIdx].classList.add('cur');
        if (!force) {
          var box = $('score'), el = scoreBarEls[barIdx];
          try { box.scrollTo({ left: Math.max(0, el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2), behavior: 'smooth' }); } catch (e) {}
        }
      }
    } else if (barIdx < 0 && scoreCurBar >= 0 && force) {
      if (scoreBarEls[scoreCurBar]) scoreBarEls[scoreCurBar].classList.remove('cur');
      scoreCurBar = -1;
    }
    // 현재 음 하이라이트 (지금 마디 안에서 지금 울리는 멜로디 음)
    var onKey = null;
    if (barIdx >= 0 && scoreNoteEls[barIdx]) {
      for (var k = 0; k < scoreNoteEls[barIdx].length; k++) {
        var it = scoreNoteEls[barIdx][k];
        if (it.note.tMs <= ms + 5 && ms < it.note.tMs + it.note.durMs) { onKey = it; break; }
      }
    }
    if (S._onEl && S._onEl !== (onKey && onKey.el)) S._onEl.classList.remove('on');
    if (onKey) { onKey.el.classList.add('on'); S._onEl = onKey.el; }
    else if (S._onEl && force) { S._onEl.classList.remove('on'); S._onEl = null; }
  }

  // ------------------------------------------------------------ lyrics
  function parseLrc(text) {
    var out = [], offset = 0, rows = String(text || '').split(/\r?\n/);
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
    if (parsed.length >= 2) { S.lines = parsed; S.synced = true; }
    else { var pl = plainLines(text); if (pl.length) S.plain = pl; else S.noLyrics = true; }
    S.lineIdx = -2; renderLyrics(); updateLyricFrame();
  }
  async function loadLyricsFor(t) {
    var rec = null;
    try { rec = await idbGet('lyrics', t.id); } catch (e) {}
    if (!rec && t.sample) {
      try { var txt = await (await fetch('samples/sample-song.lrc')).text(); rec = { name: 'sample-song.lrc', text: txt }; idbPut('lyrics', t.id, rec); } catch (e) {}
    }
    if (S.tracks[S.current] !== t) return;
    if (!rec || !rec.text) { clearLyrics(); return; }
    applyLyricsText(rec.text, rec.name);
  }
  function renderLyrics() {
    var box = $('lyrics'), label = $('lyricLabel'), note = $('lyricNote');
    box.className = 'lyrics';
    if (S.noLyrics || (!S.synced && !S.plain)) {
      label.textContent = '📝 가사 없음'; note.textContent = '';
      box.innerHTML = '<p class="lyrics-empty">이 곡에 가사가 없어요.<br>“＋ 가사 (.lrc/.txt)”로 가사를 붙이면 노래방식으로 나와요.</p>';
      return;
    }
    if (S.plain) {
      label.textContent = '📄 일반 가사'; note.textContent = '타임스탬프가 없어 손으로 스크롤해요';
      box.className = 'lyrics scroll';
      var html = ''; for (var i = 0; i < S.plain.length; i++) html += '<p class="plain-line">' + escapeHtml(S.plain[i]) + '</p>';
      box.innerHTML = html; return;
    }
    label.textContent = '🎤 노래방 가사';
    note.textContent = (S.lineIdx >= 0 ? (S.lineIdx + 1) + ' / ' + S.lines.length + '줄' : S.lines.length + '줄') + (S.sync !== 0 ? ' · 싱크 ' + (S.sync > 0 ? '+' : '') + S.sync.toFixed(1) + 's' : '');
    var idx = S.lineIdx;
    var wrap = document.createElement('div'); wrap.className = 'lyric-slots';
    var slots = idx < 0 ? [[0, 'next1'], [1, 'next2'], [2, 'next2'], [3, 'next2']] : [[idx - 2, 'prev2'], [idx - 1, 'prev1'], [idx, 'cur'], [idx + 1, 'next1'], [idx + 2, 'next2']];
    for (var s = 0; s < slots.length; s++) {
      var li = slots[s][0], cls = slots[s][1];
      if (li < 0 || li >= S.lines.length) continue;
      var p = document.createElement('p'); p.className = 'lyric-line ' + cls; p.setAttribute('data-line', String(li));
      if (cls === 'cur') p.innerHTML = sungHtml(S.lines[li].text);
      else p.textContent = S.lines[li].text;
      wrap.appendChild(p);
    }
    box.innerHTML = ''; box.appendChild(wrap);
  }
  function lineFill(idx, time) {
    var cur = S.lines[idx], next = S.lines[idx + 1];
    var chars = cur.text.replace(/\s+/g, '').length || 4;
    var start = cur.t, span = Math.max(0.9, Math.min(chars * 0.32, 6)), end = start + span;
    if (next && next.t > start) end = Math.min(end, next.t);
    if (end <= start + 0.35) end = start + 0.35;
    return clamp((time - start) / (end - start), 0, 1);
  }
  function updateLyricFrame() {
    if (!S.synced || !S.lines.length) return;
    var time = (playing ? getPosMs() : S.posMs) / 1000 - S.sync;
    var lines = S.lines, idx = -1, lo = 0, hi = lines.length - 1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (lines[mid].t <= time) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx !== S.lineIdx) { S.lineIdx = idx; renderLyrics(); }
    var curEl = $('lyrics').querySelector('.lyric-line.cur'); if (!curEl) return;
    var p = idx >= 0 ? lineFill(idx, time) : 0;
    var ws = curEl.querySelectorAll('.w'), n = ws.length;
    for (var i = 0; i < n; i++) ws[i].classList.toggle('on', (i + 0.5) / n <= p);
  }
  function sungHtml(text) {
    return escapeHtml(text).split(/(\s+)/).map(function (part) {
      if (!part) return '';
      if (/^\s+$/.test(part)) return ' ';
      return Array.from(part).map(function (c) { return '<i class="w">' + c + '</i>'; }).join('');
    }).join('');
  }

  // ------------------------------------------------------------ playlist
  function renderPlaylist() {
    var ul = $('playlist'); if (!ul) return;
    ul.innerHTML = '';
    $('plCount').textContent = '(' + S.tracks.length + '곡)';
    S.tracks.forEach(function (t, i) {
      var li = document.createElement('li');
      li.className = 'pl-item' + (i === S.current ? ' current' : '');
      li.setAttribute('data-track-id', t.id);
      var b = document.createElement('button'); b.type = 'button'; b.className = 'pl-main';
      var meta = [];
      if (t.sample) meta.push('<span class="pl-badge">창작 샘플</span>');
      if (t.duration) meta.push('<span>' + fmtTime(t.duration) + '</span>');
      if (t.bpm) meta.push('<span>♩' + t.bpm + '</span>');
      if (t.size) meta.push('<span>' + fmtSize(t.size) + '</span>');
      if (!t.sample && !buffers[t.id]) meta.push('<span class="pl-badge again">다시 선택</span>');
      if (i === S.current) meta.push('<span>지금 선택</span>');
      b.innerHTML = '<span class="pl-name">' + escapeHtml(baseName(t.name)) + '</span><span class="pl-meta">' + meta.join('') + '</span>';
      b.addEventListener('click', function () { selectTrack(i, { autoplay: true }); });
      li.appendChild(b);
      if (!t.sample) {
        var x = document.createElement('button'); x.type = 'button'; x.className = 'pl-del';
        x.setAttribute('aria-label', baseName(t.name) + ' 목록에서 빼기'); x.textContent = '✕';
        x.addEventListener('click', function () { removeTrack(i); });
        li.appendChild(x);
      }
      ul.appendChild(li);
    });
  }
  async function removeTrack(i) {
    var t = S.tracks[i]; if (!t || t.sample) return;
    if (i === S.current) { stopPlayback(true); S.current = -1; S.data = null; S.lastId = null; clearLyrics(); renderScore(); updateChord(); updateDeck(); }
    else if (i < S.current) S.current--;
    S.tracks.splice(i, 1);
    delete buffers[t.id];
    await idbDel('tracks', t.id); await idbDel('lyrics', t.id);
    renderPlaylist(); saveSettingsSoon(); toast('목록에서 뺐어요');
  }

  async function selectTrack(i, opts) {
    opts = opts || {};
    var t = S.tracks[i]; if (!t) return;
    var buf = buffers[t.id];
    if (!buf) {
      if (t.sample) {
        try { buf = await (await fetch('samples/sample-song.mid')).arrayBuffer(); buffers[t.id] = buf; }
        catch (e) { toast('샘플을 불러오지 못했어요 · 인터넷 연결을 확인해 주세요'); return; }
      } else {
        pendingPickId = t.id; $('fileMidi').value = ''; $('fileMidi').click();
        toast('🎵 ‘' + baseName(t.name) + '’ 파일을 다시 골라 주세요');
        return;
      }
    }
    var parsed;
    try { parsed = parseMidi(buf); }
    catch (e) { toast((e && e.message) ? e.message : '이 파일을 읽을 수 없어요. MIDI(.mid) 파일인지 확인해 주세요'); return; }

    stopPlayback(true);
    S.current = i; S.lastId = t.id; S.data = parsed; S.posMs = 0; S._onEl = null;
    var sec = Math.round(parsed.durationMs / 100) / 10;
    if (!t.duration || Math.abs(t.duration - sec) > 0.3 || !t.bpm) {
      t.duration = sec; t.bpm = parsed.bpm;
      idbPut('tracks', t.id, t).then(function () { renderPlaylist(); });
    }
    await loadLyricsFor(t);
    renderPlaylist(); updateDeck(); renderScore(); updateChord(); updateLyricFrame(); renderTransport();
    saveSettingsSoon();
    if (opts.autoplay) playFrom(0);
  }

  // ------------------------------------------------------------ transpose / sax / key
  function setSax(mode, silent) {
    if (!SAX.hasOwnProperty(mode)) return;
    S.sax = mode;
    ['saxConcert', 'saxAlto', 'saxTenor'].forEach(function (id) {
      var el = $(id), on = el.dataset.sax === mode;
      el.classList.toggle('on', on); el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    updateKeyLabels(); renderScore(); updateChord(); renderChips(); saveSettingsSoon();
    if (!silent) toast('🎷 ' + SAX_LABEL[mode] + ' 악보' + (SAX[mode] ? ' — 콘서트보다 +' + SAX[mode] + '반음 높게 그려요. 소리(키)는 그대로!' : ' — 콘서트 피치 그대로'));
  }
  function setKeyShift(v) {
    var nv = clamp(v, -6, 6);
    S.keyShift = nv;
    updateKeyLabels(); renderScore(); updateChord(); renderChips(); saveSettingsSoon();
    toast(nv === 0 ? '🎹 조옮김 0 (원곡 키)' : '🎹 조옮김 ' + (nv > 0 ? '+' : '') + nv + '반음 — 소리와 악보가 함께 옮겨져요');
  }
  function updateKeyLabels() {
    var off = SAX[S.sax], total = off + S.keyShift;
    $('keyOut').textContent = SAX_LABEL[S.sax] + (S.keyShift ? ' · KEY ' + (S.keyShift > 0 ? '+' : '') + S.keyShift : '');
    $('keyZero').classList.toggle('reset', S.keyShift === 0);
    var hint = $('keyHint');
    if (S.sax === 'concert' && S.keyShift === 0) hint.textContent = '콘서트 피치 그대로 보여줘요. 소리(키)도 그대로예요.';
    else {
      hint.textContent = '악보·코드를 콘서트보다 ' + (total > 0 ? '+' : '') + total + '반음 높게 그려요' +
        (S.keyShift ? '. KEY ' + (S.keyShift > 0 ? '+' : '') + S.keyShift + '은 소리(신디 미리듣기)도 함께 옮겨요.' : '. 소리(키)는 그대로예요.');
    }
    $('scoreKey').textContent = (S.sax === 'concert' ? '원키 (콘서트 피치)' : SAX_LABEL[S.sax] + ' 악보') + (S.keyShift ? ' · KEY ' + (S.keyShift > 0 ? '+' : '') + S.keyShift : '');
  }
  function nudgeSync(d) {
    if (!S.synced) { toast('타임스탬프(LRC) 가사에서만 싱크를 조절할 수 있어요'); return; }
    var v = Math.round((S.sync + d) * 10) / 10;
    if (v > 3 || v < -3) { toast(v > 3 ? '더 늦출 수 없어요 (최대 +3.0s)' : '더 앞당길 수 없어요 (최대 −3.0s)'); return; }
    S.sync = v; renderChips();
    if (S.synced) renderLyrics();
    updateLyricFrame(); saveSettingsSoon();
    toast('가사 싱크 ' + (v > 0 ? '+' : '') + v.toFixed(1) + 's' + (v > 0 ? ' (가사가 늦게)' : v < 0 ? ' (가사가 빨리)' : ''));
  }

  // ------------------------------------------------------------ volume + Web MIDI
  function applyVolume(force) {
    $('volOut').textContent = S.vol + '%'; $('vol').value = String(S.vol);
    if (master && actx) master.gain.setTargetAtTime((S.vol / 100) * 0.72, actx.currentTime, 0.02);
    sendCC7(force);
    renderChips(); saveSettingsSoon();
  }
  var midiAccess = null, midiOut = null, midiOuts = [], ccLast = 0;
  function setMidiBanner(cls, msg) {
    var el = $('midiBanner'); el.className = 'banner' + (cls ? ' ' + cls : ''); el.textContent = msg;
  }
  function midiSupported() { return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'; }
  function refreshMidiOuts() {
    var sel = $('midiOut'); sel.innerHTML = ''; midiOuts = [];
    if (!midiAccess || !midiAccess.outputs) return;
    midiAccess.outputs.forEach(function (o) { midiOuts.push(o); var op = document.createElement('option'); op.value = o.id; op.textContent = o.name || 'MIDI 출력'; sel.appendChild(op); });
    if (!midiOuts.length) { sel.hidden = true; midiOut = null; setMidiBanner('', 'Web MIDI는 지원되지만 연결된 MIDI 출력 장치가 없어요. USB MIDI 인터페이스나 케이블을 꽂고 “MIDI 연결 시도”를 다시 눌러 주세요.'); return; }
    sel.hidden = midiOuts.length < 2;
    midiOut = midiOuts[0]; sel.value = midiOut.id;
    setMidiBanner('ok', '🎹 MIDI 연결됨: ' + (midiOut.name || 'MIDI 출력') + ' — 음량 슬라이더가 채널 볼륨(CC 7)으로 함께 나가요.');
    sendCC7(true);
  }
  function sendCC7(force) {
    if (!midiOut) return;
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    if (!force && now - ccLast < 60) { clearTimeout(sendCC7._t); sendCC7._t = setTimeout(function () { sendCC7(true); }, 80); return; }
    ccLast = now;
    var v = clamp(Math.round(127 * S.vol / 100), 0, 127);
    for (var ch = 0; ch < 16; ch++) { try { midiOut.send([0xB0 | ch, 7, v]); } catch (e) {} }
  }
  async function tryMidi() {
    if (!midiSupported()) { setMidiBanner('warn', MIDI_IOS_MSG); toast('이 브라우저는 Web MIDI를 지원하지 않아요'); return; }
    try {
      setMidiBanner('', 'MIDI 연결하는 중… (브라우저가 권한을 물으면 허용을 눌러 주세요)');
      midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      midiAccess.onstatechange = refreshMidiOuts;
      refreshMidiOuts();
    } catch (e) { setMidiBanner('warn', 'MIDI 권한이 거부됐어요 — 브라우저 주소창의 사이트 권한에서 MIDI를 허용으로 바꿔 주세요'); }
  }
  function initMidiBanner() {
    if (!midiSupported()) setMidiBanner('warn', MIDI_IOS_MSG);
    else setMidiBanner('', '이 브라우저는 Web MIDI를 지원해요. “MIDI 연결 시도”를 누르면 연결된 MIDI 출력으로 음량(CC 7)을 보내요.');
  }

  // ------------------------------------------------------------ text size
  function setTextSize(level, save, silent) {
    if (TEXTSIZES.indexOf(level) < 0) level = 'normal';
    S.textsize = level;
    document.documentElement.dataset.textsize = level;
    $('btnText').textContent = '🔠 ' + TEXTSIZE_LABEL[level];
    if (!silent) {
      var wide = window.matchMedia && window.matchMedia('(min-width: 760px) and (min-height: 560px)').matches;
      toast('🔠 글씨 크기: ' + TEXTSIZE_LABEL[level] + (level === 'xlarge' ? ' — 어르신도 돋보기 없이 시원하게!' : '') + (wide ? ' · 태블릿/큰 화면은 1.7배' : ''));
    }
    if (save !== false) saveSettingsSoon();
  }

  // ------------------------------------------------------------ file pickers
  async function addMidiFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var added = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var id = 'user:' + f.name + ':' + f.size;
      var buf;
      try { buf = await f.arrayBuffer(); } catch (e) { continue; }
      var parsed = null;
      try { parsed = parseMidi(buf); } catch (e) { toast('이 파일을 읽을 수 없어요. MIDI(.mid) 파일인지 확인해 주세요' + (files.length === 1 ? ' (' + e.message + ')' : '')); continue; }
      buffers[id] = buf;
      var t = S.tracks.filter(function (x) { return x.id === id; })[0];
      if (!t) { t = { id: id, name: f.name, size: f.size, duration: Math.round(parsed.durationMs / 100) / 10, bpm: parsed.bpm, sample: false, addedAt: Date.now() }; S.tracks.push(t); }
      else { t.duration = Math.round(parsed.durationMs / 100) / 10; t.bpm = parsed.bpm; }
      await idbPut('tracks', id, t);
      added++;
    }
    if (pendingPickId) {
      var want = pendingPickId; pendingPickId = null;
      var wi = S.tracks.findIndex(function (x) { return x.id === want; });
      if (wi >= 0 && buffers[want]) { renderPlaylist(); selectTrack(wi, { autoplay: true }); toast('🎵 ‘' + baseName(S.tracks[wi].name) + '’ 다시 연결했어요'); return; }
    }
    renderPlaylist();
    if (added) {
      if (S.current < 0) {
        var first = S.tracks.findIndex(function (x) { return !x.sample && buffers[x.id]; });
        if (first >= 0) selectTrack(first, { autoplay: false });
      }
      toast('🎵 ' + added + '곡을 목록에 넣었어요');
    }
  }
  async function addLyricsFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var attached = 0, firstUnmatched = true;
    for (var i = 0; i < files.length; i++) {
      var f = files[i], text = '';
      try { text = await f.text(); } catch (e) { continue; }
      var base = baseName(f.name).trim().toLowerCase();
      var t = S.tracks.filter(function (x) { return baseName(x.name).trim().toLowerCase() === base; })[0];
      if (!t && firstUnmatched && S.current >= 0) { t = S.tracks[S.current]; firstUnmatched = false; }
      if (!t) continue;
      await idbPut('lyrics', t.id, { name: f.name, text: text });
      attached++;
      if (S.current >= 0 && S.tracks[S.current].id === t.id) applyLyricsText(text, f.name);
    }
    if (attached) { toast('🎤 가사를 ' + attached + '곡에 붙였어요'); updateDeck(); }
    else toast('곡 이름과 맞는 곡이 없어요 — 가사를 붙일 곡을 먼저 골라 주세요');
  }

  // ------------------------------------------------------------ seek
  function seekTo(ms) {
    if (!S.data) return;
    ms = clamp(ms, 0, S.data.durationMs);
    if (playing) playFrom(ms);
    else { S.posMs = ms; renderTransport(); updateLyricFrame(); updateChord(); updateScoreHighlight(false); }
  }
  function seekByFraction(frac) { if (!S.data) return; seekTo(frac * S.data.durationMs); }
  function nextTrack(dir) {
    var n = S.tracks.length; if (!n) return;
    var cur = S.current < 0 ? (dir > 0 ? -1 : 0) : S.current;
    for (var step = 1; step <= n; step++) {
      var j = ((cur + dir * step) % n + n) % n;
      var t = S.tracks[j];
      if (t.sample || buffers[t.id]) { if (j === S.current) { seekTo(0); return; } selectTrack(j, { autoplay: true }); return; }
    }
  }

  // ------------------------------------------------------------ events
  function bind() {
    $('btnPlay').addEventListener('click', togglePlay);
    $('btnNext').addEventListener('click', function () { nextTrack(1); });
    $('btnPrev').addEventListener('click', function () { if (S.posMs > 3000 && playing) { seekTo(0); } else nextTrack(-1); });
    $('seek').addEventListener('input', function () { seekByFraction(parseInt(this.value, 10) / 1000); });
    $('vol').addEventListener('input', function () { S.vol = clamp(parseInt(this.value, 10) || 0, 0, 100); applyVolume(false); });
    $('syncMinus').addEventListener('click', function () { nudgeSync(-0.5); });
    $('syncPlus').addEventListener('click', function () { nudgeSync(0.5); });
    $('syncZero').addEventListener('click', function () { if (!S.synced) { toast('타임스탬프(LRC) 가사에서만 싱크를 조절할 수 있어요'); return; } S.sync = 0; renderChips(); renderLyrics(); updateLyricFrame(); saveSettingsSoon(); toast('가사 싱크를 0.0s로 되돌렸어요'); });
    Array.prototype.forEach.call(document.querySelectorAll('.seg[data-sax]'), function (b) { b.addEventListener('click', function () { setSax(b.dataset.sax); }); });
    $('keyMinus').addEventListener('click', function () { setKeyShift(S.keyShift - 1); });
    $('keyPlus').addEventListener('click', function () { setKeyShift(S.keyShift + 1); });
    $('keyZero').addEventListener('click', function () { setKeyShift(0); });
    $('btnMidi').addEventListener('click', tryMidi);
    $('midiOut').addEventListener('change', function () {
      var id = this.value; midiOut = midiOuts.filter(function (o) { return o.id === id; })[0] || null;
      if (midiOut) { setMidiBanner('ok', '🎹 MIDI 연결됨: ' + (midiOut.name || 'MIDI 출력') + ' — 음량 슬라이더가 채널 볼륨(CC 7)으로 함께 나가요.'); sendCC7(true); }
    });
    $('btnText').addEventListener('click', function () { var i = TEXTSIZES.indexOf(S.textsize); setTextSize(TEXTSIZES[(i + 1) % TEXTSIZES.length]); });
    $('btnSkin').addEventListener('click', openSheet);
    $('skinClose').addEventListener('click', closeSheet);
    $('skinSheet').addEventListener('click', function (e) { if (e.target && e.target.getAttribute('data-close')) closeSheet(); });
    $('btnAddMidi').addEventListener('click', function () { pendingPickId = null; $('fileMidi').value = ''; $('fileMidi').click(); });
    $('btnAddLyrics').addEventListener('click', function () { $('fileLyrics').value = ''; $('fileLyrics').click(); });
    $('fileMidi').addEventListener('change', function () { addMidiFiles(this.files); this.value = ''; });
    $('fileLyrics').addEventListener('change', function () { addLyricsFiles(this.files); this.value = ''; });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSheet();
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    });
  }

  // ------------------------------------------------------------ service worker
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (!(location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) return;
    var reg = function () { navigator.serviceWorker.register('sw.js').catch(function () {}); };
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }

  // ------------------------------------------------------------ init
  async function init() {
    var st = null;
    try { st = await idbGet('kv', 'settings'); } catch (e) {}
    if (st) {
      S.skin = st.skin || 'classic'; S.textsize = TEXTSIZES.indexOf(st.textsize) >= 0 ? st.textsize : 'normal';
      S.vol = clamp(parseInt(st.vol, 10) || 100, 0, 100);
      S.sync = clamp(parseFloat(st.sync) || 0, -3, 3);
      S.sax = SAX.hasOwnProperty(st.sax) ? st.sax : 'concert';
      S.keyShift = clamp(parseInt(st.keyShift, 10) || 0, -6, 6);
      S.lastId = st.lastId || null;
    }
    var saved = [];
    try { saved = await idbAll('tracks'); } catch (e) {}
    saved = (saved || []).filter(function (t) { return t && t.id && !t.sample; });
    saved.sort(function (a, b) { return (a.addedAt || 0) - (b.addedAt || 0); });
    S.tracks = [SAMPLE_META].concat(saved);

    $('vol').value = String(S.vol);
    bind();
    applySkin(S.skin, false);
    setTextSize(S.textsize, false, true);
    setSax(S.sax, true);
    updateKeyLabels();
    initMidiBanner();
    renderPlaylist(); renderChips(); renderScore(); updateChord(); updateDeck(); renderLyrics();

    // 복원: 마지막 곡 (샘플이면 자동으로 불러와 첫 화면에 악보를 보여줌)
    var want = S.lastId || SAMPLE_ID;
    var i = S.tracks.findIndex(function (t) { return t.id === want; });
    if (i < 0) i = 0;
    if (S.tracks[i] && (S.tracks[i].sample || buffers[S.tracks[i].id])) selectTrack(i, { autoplay: false });
    else { S.current = i; updateDeck(); renderPlaylist(); }

    registerSW();
    document.documentElement.dataset.ready = '1';
  }

  window.__sx900 = { state: S, getPosMs: function () { return (typeof getPosMs === 'function') ? getPosMs() : S.posMs; }, parseMidi: parseMidi, applySkin: applySkin, applyLyricsText: applyLyricsText, setSax: setSax, setKeyShift: setKeyShift, setTextSize: setTextSize, playFrom: playFrom, pausePlayback: pausePlayback };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
