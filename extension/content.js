(() => {
  'use strict';
  if (window.__filmKeys) return;
  window.__filmKeys = true;

  const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  const HELP = [
    ['Space', 'Play / pause'],
    ['← →', 'Back / forward 1s (Shift: 3s)'],
    [', .', 'One frame back / forward (hold to crawl)'],
    ['↑ ↓', 'Previous / next play'],
    ['Shift ↑ ↓', 'Previous / next play with a note'],
    ['- = 0', 'Slower / faster / normal speed'],
    ['R', 'Restart the play'],
    ['L', 'Loop the play'],
    ['[ ] \\', 'Set loop start / end / clear'],
    ['V', 'Switch angle, same moment'],
    ['F', 'Large player on / off'],
    ['P', 'Only this personnel / show all'],
    ['T', 'Write a note (Enter saves)'],
    ['C', 'Add to / remove from collection'],
    ['H', 'Shrink this panel'],
  ];

  // ---------- storage (chrome.storage in the extension, localStorage as fallback) ----------
  const ext = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const store = {
    async all() {
      if (ext) return ext.get(null);
      const out = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith('fk:')) out[k] = JSON.parse(localStorage.getItem(k));
      }
      return out;
    },
    set(k, v) {
      if (ext) return ext.set({ [k]: v });
      localStorage.setItem(k, JSON.stringify(v));
    },
    remove(k) {
      if (ext) return ext.remove(k);
      localStorage.removeItem(k);
    },
  };

  const settings = { rate: 1, collapsed: false, pos: null, collection: '' };
  const notes = new Map(); // play key -> record
  const pers = new Map(); // "gameId-playId" -> { o: '11', d: 'Nickel', f: '4-2-5' }
  const NOTE = 'fk:n:';
  const PERS = 'fk:p:';
  const COLL = 'fk:c:';
  const collections = new Map(); // collection id -> { id, name, plays: [the site's own play records] }
  const saveSettings = () => store.set('fk:settings', settings);

  // ---------- reading the page ----------
  const squash = s => (s || '').replace(/\s+/g, ' ').trim();
  const normClock = c => { const [m, s] = squash(c).split(':'); return `${+m || 0}:${s}`; };
  const inFilmRoom = () => location.pathname.startsWith('/film');
  const onFilmPage = () => inFilmRoom() && !!document.getElementById('video-container');
  const video = () => [...document.querySelectorAll('#video-container video')].find(v => v.videoWidth > 0) || null;
  const siteButton = label => document.querySelector(`button[aria-label="${label}"]`);

  function rows() {
    return [...document.querySelectorAll('table tr')].filter(r => r.querySelector('[aria-label*="Video:"]'));
  }

  const headCells = row => [...row.closest('table').querySelector('tr').children].map(c => squash(c.textContent));
  // The large player's "View plays" drawer holds a second copy of the table. Each play is listed
  // once, with every copy of its row kept so that notes, personnel and hiding show up in both.
  function plays() {
    const tables = new Map();
    const found = new Map();
    for (const row of rows()) {
      const table = row.closest('table');
      if (!tables.has(table)) tables.set(table, { heads: headCells(row), seen: new Map() });
      const { heads, seen } = tables.get(table);
      const p = readRow(row, heads);
      const ref = playRef(p.clock, p.desc);
      seen.set(ref, (seen.get(ref) || 0) + 1);
      const id = `${ref}|${seen.get(ref)}`; // two identical rows in one table are two plays
      if (found.has(id)) found.get(id).copies.push(p);
      else found.set(id, { ...p, copies: [p] });
    }
    return [...found.values()];
  }

  function readRow(row, heads) {
    const cell = (name, fallback) => {
      const i = heads.indexOf(name);
      return row.children[i >= 0 ? i : fallback];
    };
    const descCell = cell('Play Description', 7);
    const downCell = cell('Down', 5);
    const p = {
      qtr: squash(cell('Qtr', 2)?.textContent),
      clock: normClock(cell('Clock', 3)?.textContent),
      down: squash(downCell?.textContent),
      yard: squash(cell('Yardline', 6)?.textContent),
      desc: squash(descCell?.textContent),
    };
    p.key = [p.qtr, p.clock, p.down, p.yard, p.desc].join('|');
    return { ...p, row, descCell, downCell };
  }

  // The line under the player reads "(3:17) F.Mendoza scrambles ..." and identifies the current play.
  const CAPTION = /^\W*\((\d{0,2}:\d\d)\)\s*(.+)/s;
  let captionEl = null;
  function caption() {
    if (!captionEl?.isConnected || !CAPTION.test(captionEl.textContent)) {
      captionEl = null;
      for (let e = siteButton('Play/Pause Video'), i = 0; e && i < 12 && !captionEl; e = e.parentElement, i++) {
        captionEl = [...e.querySelectorAll('div,span,p')].find(x => !x.children.length && CAPTION.test(x.textContent)) || null;
      }
    }
    const m = captionEl && captionEl.textContent.match(CAPTION);
    return m ? { clock: normClock(m[1]), desc: squash(m[2]) } : null;
  }

  function currentPlay(list) {
    const cap = caption();
    // Kickoffs and extra points have no clock in that line, so go by the row the site has marked.
    const index = list.findIndex(cap
      ? p => p.clock === cap.clock && p.desc.slice(0, 80) === cap.desc.slice(0, 80)
      : p => p.copies.some(c => c.row.classList.contains('v-data-table__selected')));
    return index < 0 ? null : { ...list[index], index, total: list.length };
  }

  function teams() {
    const names = [...document.querySelectorAll('[aria-label$="detail page"], img[alt$="detail page"]')]
      .map(e => squash((e.getAttribute('aria-label') || e.alt).replace(/detail page$/, '')));
    return [...new Set(names)].slice(0, 2).join(' @ ');
  }

  function angleButtons() {
    const picker = document.querySelector('button[title="Select Clip Types to View"]');
    for (let e = picker?.parentElement, i = 0; e && i < 4; e = e.parentElement, i++) {
      const found = [...e.querySelectorAll('button')].filter(b => /^[A-Z]{2,4}$/.test(squash(b.innerText)) && b.getClientRects().length);
      if (found.length) return found;
    }
    return [];
  }
  const isActive = b => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(b).backgroundColor);

  // ---------- personnel ----------
  const AUTO_LOAD = 150; // longer lists wait for a click, to go easy on the site
  const DB_NAMES = { 4: 'Base', 5: 'Nickel', 6: 'Dime' };
  const ids = new Map(); // clock + description -> "gameId-playId"
  const records = new Map(); // "gameId-playId" -> the site's own play record
  const tried = new Set();
  const filter = { o: new Set(), d: new Set() };
  let loading = false;
  let failures = 0;

  const playRef = (clock, desc) => `${normClock(clock)}|${squash(desc).replace(/^\(\d{0,2}:\d\d\)\s*/, '').slice(0, 80)}`;
  const idOf = p => ids.get(playRef(p.clock, p.desc));
  const persOf = p => pers.get(idOf(p));
  const filterOn = () => filter.o.size + filter.d.size > 0;
  // A play whose personnel isn't known stays visible rather than silently disappearing.
  const shown = p => {
    if (removedFromOpen(p)) return false;
    const r = filterOn() && persOf(p);
    return !r || ((!filter.o.size || filter.o.has(r.o)) && (!filter.d.size || filter.d.has(r.d)));
  };

  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.filmKeys !== 'plays' || !Array.isArray(e.data.plays)) return;
    swapped = e.data.swapped === true;
    for (const p of e.data.plays) {
      if (/^\d+$/.test(p?.gameId) && /^\d+$/.test(p.playId)) {
        ids.set(playRef(String(p.gameClock), String(p.playDescription)), recId(p));
        records.set(recId(p), p);
      }
    }
  });

  // Counts the 22 listed players by position group, e.g. 1 back + 2 tight ends = "12".
  function classify(summary) {
    const [off, def] = summary.homeIsOffense ? [summary.home, summary.away] : [summary.away, summary.home];
    if (off?.length !== 11 || def?.length !== 11) return null;
    const n = (side, group) => side.filter(x => x.positionGroup === group).length;
    const ol = n(off, 'OL');
    if (!n(off, 'QB') && (ol < 5 || n(off, 'SPEC') || n(def, 'SPEC'))) return { o: 'Special teams', d: '', f: '' };
    const db = n(def, 'DB');
    return {
      o: `${n(off, 'RB')}${n(off, 'TE')}${ol > 5 ? ` (${ol} OL)` : ''}`,
      d: DB_NAMES[db] || (db < 4 ? 'Goal line' : 'Quarter'),
      f: `${n(def, 'DL')}-${n(def, 'LB')}-${db}`,
    };
  }

  const missing = list => [...new Set(list.map(idOf))].filter(id => id && !pers.has(id) && !tried.has(id));

  async function loadPersonnel(wanted) {
    if (loading || !wanted.length) return;
    loading = true;
    const queue = [...wanted];
    const worker = async () => {
      while (queue.length && failures < 5) {
        const id = queue.shift();
        const [gameId, playId] = id.split('-');
        tried.add(id);
        try {
          const r = await fetch(`/api/plays/summaryPlay?gameId=${gameId}&playId=${playId}`);
          if (!r.ok) throw new Error(r.status);
          const rec = classify(await r.json());
          if (rec) { pers.set(id, rec); store.set(PERS + id, rec); }
          failures = 0;
        } catch {
          failures++;
          tried.delete(id);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    loading = false;
  }

  function filterChanged() {
    tick();
    const list = plays();
    toast(filterOn() ? `${list.filter(shown).length} of ${list.length} plays` : 'All plays');
  }

  function toggleFilter(side, value) {
    if (!filter[side].delete(value)) filter[side].add(value);
    filterChanged();
  }

  function clearFilter() {
    filter.o.clear();
    filter.d.clear();
    filterChanged();
  }

  function samePersonnel() {
    if (filterOn()) return clearFilter();
    const r = play && persOf(play);
    if (!r) return toast('Personnel not loaded for this play');
    toggleFilter('o', r.o);
  }

  // ---------- playback ----------
  const loop = { on: false, a: null, b: null };
  let frame = 1 / 60;
  let lastLoad = 0;
  let pendingAngle = null;

  const clamp = (v, t) => Math.max(0, Math.min(t, (v.duration || 0) - 0.05));
  const fmt = t => `${t.toFixed(2)}s`;

  function togglePlay() {
    const v = video();
    if (!v) return siteButton('Play/Pause Video')?.click();
    if (v.paused) v.play().catch(() => {}); else v.pause();
  }

  function seekBy(d) {
    const v = video();
    if (v) v.currentTime = clamp(v, v.currentTime + d);
  }

  function stepFrame(dir) {
    const v = video();
    if (!v) return;
    if (!v.paused) v.pause();
    if (v.seeking) return; // while a key is held, wait for each frame to be drawn
    v.currentTime = clamp(v, v.currentTime + dir * frame);
  }

  function setRate(r) {
    settings.rate = r;
    const v = video();
    if (v) v.playbackRate = r;
    saveSettings();
    toast(`${r}x`);
    render();
  }

  function nudgeRate(dir) {
    const nearest = SPEEDS.reduce((a, b) => Math.abs(b - settings.rate) < Math.abs(a - settings.rate) ? b : a);
    setRate(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(nearest) + dir))]);
  }

  function restart() {
    const v = video();
    if (!v) return;
    v.currentTime = loop.a ?? 0;
    v.play().catch(() => {});
  }

  function toggleLoop() {
    loop.on = !loop.on;
    toast(loop.on ? 'Loop on' : 'Loop off');
    render();
  }

  function setLoopPoint(which) {
    const v = video();
    if (!v) return;
    loop[which] = v.currentTime;
    if (loop.a != null && loop.b != null && loop.b - loop.a < 0.1) loop[which === 'a' ? 'b' : 'a'] = null;
    loop.on = true;
    toast(`Loop ${which === 'a' ? 'start' : 'end'} ${fmt(v.currentTime)}`);
    render();
  }

  function clearLoop(quiet) {
    loop.a = loop.b = null;
    loop.on = false;
    if (!quiet) toast('Loop cleared');
    render();
  }

  function enforceLoop(v) {
    if (!loop.on || v.paused || v.seeking || pendingAngle || !v.duration) return;
    const start = loop.a ?? 0;
    const end = Math.min(loop.b ?? Infinity, v.duration - 0.12);
    if (v.currentTime >= end) v.currentTime = start;
  }

  function go(dir, notedOnly) {
    const list = plays();
    const cur = currentPlay(list);
    const wanted = p => shown(p) && (!notedOnly || notes.has(p.key));
    let i = cur ? cur.index : dir > 0 ? -1 : list.length;
    do i += dir; while (list[i] && !wanted(list[i]));
    if (!list[i]) return toast(notedOnly ? 'No more plays with notes' : dir > 0 ? 'Last play' : 'First play');
    list[i].row.querySelector('[aria-label*="Video:"]').click();
    const visible = list.filter(shown);
    toast(`Play ${visible.indexOf(list[i]) + 1} of ${visible.length}`);
  }

  function switchAngle() {
    const list = angleButtons();
    if (list.length < 2) return toast('Only one angle is on. Add more with the clapperboard button.');
    const next = list[(list.findIndex(isActive) + 1) % list.length];
    const v = video();
    if (v) pendingAngle = { t: v.currentTime, paused: v.paused, duration: v.duration, armed: false, at: performance.now() };
    toast(squash(next.innerText));
    next.click();
  }

  // The site restarts the clip at 0 on an angle change. Put it back where it was.
  function finishAngle(v, done) {
    const p = pendingAngle;
    if (!p?.armed || !v.videoWidth) return;
    // Sideline and Endzone are cut to the same length; Broadcast is not, so it starts from the top.
    if (Math.abs(v.duration - p.duration) < 0.5 && Math.abs(v.currentTime - p.t) > 0.3) v.currentTime = p.t;
    if (done) {
      if (p.paused) v.pause();
      pendingAngle = null;
    }
  }

  // Measures the clip's real frame length while it plays, and keeps loops tight.
  const watched = new WeakSet();
  function watchFrames(v) {
    if (watched.has(v) || !v.requestVideoFrameCallback) return;
    watched.add(v);
    let last = null;
    const seen = [];
    const cb = (_, meta) => {
      const d = last == null ? 0 : meta.mediaTime - last;
      last = meta.mediaTime;
      if (d > 0.012 && d < 0.045 && v.playbackRate <= 1) {
        seen.push(d);
        if (seen.length === 21) {
          frame = seen.sort((a, b) => a - b)[10];
          seen.length = 0;
        }
      }
      enforceLoop(v);
      v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
  }

  // Media events don't bubble, but they can be captured from window.
  const onMedia = (type, fn) => window.addEventListener(type, e => {
    if (e.target instanceof HTMLVideoElement && e.target.closest('#video-container')) fn(e.target, e);
  }, true);

  const onLoad = () => {
    lastLoad = performance.now();
    if (pendingAngle) pendingAngle.armed = true;
  };
  onMedia('emptied', onLoad);
  onMedia('loadstart', onLoad);
  onMedia('loadeddata', v => { v.playbackRate = settings.rate; finishAngle(v, false); });
  onMedia('playing', v => {
    if (v.playbackRate !== settings.rate) v.playbackRate = settings.rate;
    watchFrames(v);
    finishAngle(v, true);
  });
  onMedia('ratechange', v => {
    // Follow speed changes made in the site's own menu. The site also resets speed around every
    // clip change, so only accept one that sticks with no clip loading before or after it.
    const r = v.playbackRate, at = performance.now();
    if (r === settings.rate || at - lastLoad < 2000) return;
    setTimeout(() => {
      if (lastLoad > at || v.playbackRate !== r || r === settings.rate || !v.videoWidth) return;
      settings.rate = r;
      saveSettings();
      render();
    }, 1200);
  });
  onMedia('timeupdate', enforceLoop);
  const autoplayOn = () => {
    const s = [...document.querySelectorAll('input[role=switch]')].find(i => /autoplay/i.test(i.labels?.[0]?.textContent || ''));
    return !s || s.checked;
  };
  onMedia('ended', (v, e) => {
    if (loop.on) {
      e.stopImmediatePropagation(); // otherwise autoplay moves on
      v.currentTime = loop.a ?? 0;
      v.play().catch(() => {});
    } else if ((filterOn() || openId()) && autoplayOn()) {
      e.stopImmediatePropagation(); // the site's autoplay doesn't know about the filter or removed plays
      go(1);
    }
  });

  // ---------- notes ----------
  let play = null; // the play now in the player

  function editNote(p, note) {
    const old = notes.get(p.key) || {};
    const { row, descCell, downCell, copies, index, total, ...info } = p;
    const src = openId() && records.get(idOf(p)); // in a collection, the page's address isn't this play's game
    const rec = { ...old, ...info, pid: idOf(p) || old.pid, teams: src ? matchup(src) : (p.key === play?.key && teams()) || old.teams || '', url: src ? location.origin + gamePath(src) : location.href, updated: new Date().toISOString(), note };
    if (!note) {
      notes.delete(p.key);
      store.remove(NOTE + p.key);
    } else {
      notes.set(p.key, rec);
      store.set(NOTE + p.key, rec);
    }
    markRows();
    render();
  }

  function setData(el, name, value) {
    if (!el || (el.dataset[name] || '') === value) return;
    if (value) el.dataset[name] = value; else delete el.dataset[name];
  }

  function markRows(list = plays()) {
    for (const p of list) {
      const r = persOf(p);
      const note = notes.get(p.key)?.note || '', label = r ? [r.o, r.d].filter(Boolean).join(' · ') : '', hide = shown(p) ? '' : '1';
      for (const c of p.copies) {
        setData(c.descCell, 'fk', note);
        setData(c.downCell, 'fkPers', label);
        setData(c.row, 'fkHide', hide);
      }
    }
  }

  function exportCsv() {
    if (!notes.size) return toast('No notes yet');
    const esc = s => {
      s = String(s ?? '');
      if (/^[=+\-@]/.test(s)) s = `'${s}`; // keep spreadsheets from reading it as a formula
      return `"${s.replace(/"/g, '""')}"`;
    };
    const cols = ['teams', 'qtr', 'clock', 'down', 'yard', 'desc', 'offense', 'defense', 'front', 'note', 'updated', 'url'];
    const lines = [...notes.values()].map(n => {
      const r = pers.get(n.pid) || persOf(n);
      const row = { ...n, offense: r?.o, defense: r?.d, front: r?.f };
      return cols.map(c => esc(row[c])).join(',');
    });
    const blob = new Blob(['\ufeff' + [cols.join(','), ...lines].join('\r\n')], { type: 'text/csv' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `film-notes-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- collections ----------
  const OPEN = 'fk:open'; // sessionStorage, so a collection is open in one tab only; page-hook.js reads it
  const recId = r => `${r.gameId}-${r.playId}`;
  const matchup = r => `${r.visitorTeamAbbr} @ ${r.homeTeamAbbr}`;
  const gamePath = r => `/film/plays?${new URLSearchParams({ season: r.season, seasonType: r.seasonType, weekSlug: r.weekSlug, gameId: r.fapiGameId })}`;
  const selected = () => collections.get(settings.collection);
  const idSets = new WeakMap(); // plays list -> Set of its ids, since this is asked for every row
  const has = (c, id) => {
    if (!c) return false;
    if (!idSets.has(c.plays)) idSets.set(c.plays, new Set(c.plays.map(recId)));
    return idSets.get(c.plays).has(id);
  };
  const readOpen = () => { try { return JSON.parse(sessionStorage.getItem(OPEN)); } catch { return null; } };
  let opened = null; // the open collection if this page is showing it; kept current by syncOpen
  let swapped = null; // whether the site's latest list was the collection's plays (null: none loaded yet)
  let awaySince = 0;
  let leaving = false;
  window.addEventListener('pageshow', e => { if (e.persisted) leaving = false; }); // the browser's Back button can revive this page
  const openId = () => opened?.id || '';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Picking another game or a site filter closes the collection. While loading, the site can drop the
  // game from its address for a moment and put it back, so only close once it has stayed away.
  function syncOpen() {
    if (leaving) return;
    const saved = readOpen();
    const here = !!saved && swapped !== false && new URLSearchParams(location.search).get('gameId') === saved.gameId;
    opened = here ? saved : null;
    if (!saved || here) { awaySince = 0; return; }
    awaySince ||= performance.now();
    if (performance.now() - awaySince < 3000) return;
    sessionStorage.removeItem(OPEN);
    awaySince = 0;
  }

  // Keeps a reload of the open collection's page up to date.
  function updateOpen(c) {
    const saved = readOpen();
    if (saved?.id === c.id) sessionStorage.setItem(OPEN, JSON.stringify({ ...saved, plays: c.plays }));
  }

  // Plays taken out of the open collection stay in the site's list until it reloads, so hide them.
  function removedFromOpen(p) {
    const c = collections.get(openId()), id = c && idOf(p);
    return !!id && !has(c, id);
  }

  function saveCollection(c) {
    collections.set(c.id, c);
    store.set(COLL + c.id, c);
    updateOpen(c);
    markRows();
    render();
  }

  function selectCollection(id) {
    settings.collection = id;
    saveSettings();
    render();
  }

  function togglePlayIn() {
    if (!play) return toast('No play selected');
    const c = selected(), id = idOf(play), rec = records.get(id);
    if (!rec) return toast('Reload the page to save plays');
    if (!c) return editName('new', rec);
    const removing = has(c, id);
    saveCollection({ ...c, plays: removing ? c.plays.filter(r => recId(r) !== id) : [...c.plays, rec] });
    toast(`${removing ? 'Removed from' : 'Added to'} ${c.name}`);
  }

  // Loads the first play's game page; page-hook.js then puts the collection's plays in its list.
  function openCollection() {
    const c = selected();
    if (!c?.plays.length) return toast('No plays in this collection yet');
    const back = opened?.back || location.pathname + location.search;
    leaving = true;
    sessionStorage.setItem(OPEN, JSON.stringify({ id: c.id, gameId: c.plays[0].fapiGameId, back, plays: c.plays }));
    location.href = gamePath(c.plays[0]);
  }

  function closeCollection() {
    const back = opened?.back;
    leaving = true;
    sessionStorage.removeItem(OPEN);
    location.href = back?.startsWith('/film') ? back : '/film/plays?displayGameFilmCards=true';
  }

  // mode is 'new' or 'rename'. A play passed in is added to the new collection.
  function editName(mode, rec) {
    if (settings.collapsed) setCollapsed(false);
    const c = selected();
    ui.collName.value = mode === 'rename' ? c.name : '';
    ui.collName.cancelled = false;
    ui.collName.commit = name => {
      if (!name) return;
      if (mode === 'rename') return saveCollection({ ...collections.get(c.id), name });
      const id = crypto.randomUUID();
      settings.collection = id;
      saveSettings();
      saveCollection({ id, name, plays: rec ? [rec] : [] });
      toast(rec ? `Added to ${name}` : `Created ${name}`);
    };
    ui.collName.hidden = false;
    place();
    ui.collName.focus();
  }

  // Takes a second click, so a slip can't lose a collection.
  function deleteCollection() {
    const c = selected();
    if (!c) return;
    clearTimeout(deleteCollection.timer);
    if (deleteCollection.armed !== c.id) {
      deleteCollection.armed = c.id;
      deleteCollection.timer = setTimeout(() => { deleteCollection.armed = null; render(); }, 3000);
      return render();
    }
    deleteCollection.armed = null;
    collections.delete(c.id);
    store.remove(COLL + c.id);
    selectCollection([...collections.keys()][0] || '');
    if (openId() === c.id) closeCollection();
    else toast(`Deleted ${c.name}`);
  }

  // Runs often, so it only touches what changed; rebuilding an open dropdown would close it.
  let collState = '';
  function renderCollections() {
    const c = selected(), open = openId();
    const inIt = !!play && has(c, idOf(play)), armed = !!c && deleteCollection.armed === c.id;
    const list = [...collections.values()].sort((a, b) => a.name.localeCompare(b.name));
    // Plays added in another tab aren't in the site's list yet.
    const stale = !!c && c.id === open && swapped && c.plays.some(r => !records.has(recId(r)));
    const state = JSON.stringify([c?.id, open, stale, inIt, armed, !!play, list.map(x => [x.id, x.name, x.plays.length])]);
    if (state === collState) return;
    collState = state;
    ui.coll.replaceChildren(...(c ? [] : [h('option', { value: '', textContent: list.length ? 'Choose a collection' : 'No collections yet' })]),
      ...list.map(x => h('option', { value: x.id, textContent: `${x.id === open ? '▶ ' : ''}${x.name} (${x.plays.length})` })));
    ui.coll.value = c?.id || '';
    ui.coll.disabled = !list.length;
    ui.collAdd.textContent = inIt ? 'Remove play' : 'Add play';
    ui.collAdd.classList.toggle('on', inIt);
    ui.collAdd.hidden = !play;
    ui.collOpen.hidden = !c || (c.id === open && !stale);
    ui.collOpen.textContent = stale ? 'Refresh' : 'Open';
    ui.collOpen.disabled = !c?.plays.length;
    ui.collExit.hidden = !open;
    ui.collRename.hidden = ui.collDelete.hidden = !c;
    ui.collDelete.textContent = armed ? 'Really delete?' : 'Delete';
    place();
  }

  // ---------- panel ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, "Segoe UI", sans-serif; }
    .panel { position: fixed; z-index: 2147483646; width: 292px; background: #161616; color: #eee; border: 1px solid #3b3b3b;
      border-radius: 10px; font-size: 12px; box-shadow: 0 8px 28px #000a; }
    .head { display: flex; align-items: center; gap: 6px; padding: 7px 8px 7px 12px; cursor: move; user-select: none; }
    .head b { flex: 1; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .body { padding: 0 12px 10px; display: grid; gap: 8px; }
    .small .body { display: none; }
    .idle .body > :not(.always) { display: none; }
    .idle .always { border-top: 0; padding-top: 0; }
    select, input { flex: 1; min-width: 0; background: #0d0d0d; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 4px 6px; font-size: 12px; }
    button:disabled, select:disabled { opacity: .5; cursor: default; }
    .small { width: 230px; }
    .line { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    .dim { color: #a5a5a5; }
    .grow { flex: 1; }
    button { background: #2a2a2a; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer; }
    button:hover { background: #383838; }
    button:focus-visible, textarea:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid #e2b85a; outline-offset: 1px; }
    button.on { background: #e2b85a; border-color: #e2b85a; color: #161616; font-weight: 600; }
    .group { border-top: 1px solid #333; padding-top: 8px; display: grid; gap: 6px; }
    .group .line > .dim:first-child { width: 48px; }
    .rate { min-width: 42px; text-align: center; font-variant-numeric: tabular-nums; }
    textarea { width: 100%; background: #0d0d0d; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 6px 8px; font-size: 12px; resize: vertical; }
    dl { margin: 0; display: grid; grid-template-columns: 70px 1fr; gap: 3px 8px; }
    dt { color: #e2b85a; } dd { margin: 0; }
    .toast { position: fixed; z-index: 2147483647; left: 50%; top: 14%; transform: translateX(-50%); background: #000d; color: #fff; padding: 8px 16px;
      border-radius: 8px; font-size: 17px; font-weight: 600; pointer-events: none; opacity: 0; transition: opacity .15s; }
    .toast.show { opacity: 1; }
    [hidden] { display: none !important; }`;

  function h(tag, props = {}, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  }

  const host = h('div', { id: 'film-keys-host' });
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];

  const btn = (text, title, onclick) => h('button', {
    type: 'button', textContent: text, title,
    onclick: () => { onclick(); },
    onmousedown: e => e.preventDefault(), // keep focus on the page so shortcuts still work
  });

  const ui = {
    title: h('b'),
    toast: h('div', { className: 'toast', role: 'status' }),
    rate: h('span', { className: 'rate' }),
    loop: btn('Loop', 'Loop the play (L)', toggleLoop),
    a: btn('Start', 'Set loop start ([)', () => setLoopPoint('a')),
    b: btn('End', 'Set loop end (])', () => setLoopPoint('b')),
    clear: btn('✕', 'Clear loop (\\)', () => clearLoop()),
    off: h('div', { className: 'line' }),
    def: h('div', { className: 'line' }),
    persNote: h('span', { className: 'dim grow' }),
    persLoad: btn('Load', 'Look up personnel for every play in this list', () => {
      failures = 0;
      tried.clear();
      loadPersonnel(missing(plays()));
    }),
    persClear: btn('Show all', 'Clear the personnel filter (P)', clearFilter),
    note: h('textarea', { rows: 2, placeholder: 'Note on this play (T)', ariaLabel: 'Note on this play' }),
    coll: h('select', { ariaLabel: 'Collection' }),
    collName: h('input', { hidden: true, maxLength: 60, placeholder: 'Collection name (Enter saves)', ariaLabel: 'Collection name' }),
    collAdd: btn('Add play', 'Add this play to the collection, or remove it (C)', togglePlayIn),
    collOpen: btn('Open', "Show and play this collection's plays", openCollection),
    collExit: btn('Exit', 'Leave the open collection and go back', closeCollection),
    collRename: btn('Rename', 'Rename this collection', () => editName('rename')),
    collDelete: btn('Delete', 'Delete this collection', deleteCollection),
    count: h('span', { className: 'dim grow' }),
    help: h('dl', { hidden: true }, ...HELP.flatMap(([k, d]) => [h('dt', { textContent: k }), h('dd', { textContent: d })])),
  };

  ui.note.oninput = () => {
    clearTimeout(ui.note.timer);
    const target = ui.note.play;
    ui.note.save = () => {
      clearTimeout(ui.note.timer);
      ui.note.save = null;
      if (target) editNote(target, ui.note.value.trim());
    };
    ui.note.timer = setTimeout(() => ui.note.save?.(), 400);
  };
  ui.note.onblur = () => { ui.note.save?.(); syncNote(); };

  ui.coll.onchange = () => { selectCollection(ui.coll.value); ui.coll.blur(); };
  ui.collName.onblur = () => {
    const { commit, cancelled } = ui.collName;
    ui.collName.commit = null;
    ui.collName.hidden = true;
    if (commit && !cancelled) commit(squash(ui.collName.value));
    place();
  };

  const setCollapsed = c => { settings.collapsed = c; saveSettings(); render(); place(); };
  const toggleHelp = () => { ui.help.hidden = !ui.help.hidden; if (settings.collapsed) setCollapsed(false); place(); };

  const head = h('div', { className: 'head' }, ui.title,
    btn('?', 'Shortcuts (?)', toggleHelp),
    btn('–', 'Shrink or expand (H)', () => setCollapsed(!settings.collapsed)));
  const panel = h('div', { className: 'panel', hidden: true }, head,
    h('div', { className: 'body' },
      h('div', { className: 'line' },
        btn('−', 'Slower (-)', () => nudgeRate(-1)), ui.rate, btn('+', 'Faster (=)', () => nudgeRate(1)),
        btn('◂ Frame', 'Back one frame (,)', () => stepFrame(-1)), btn('Frame ▸', 'Forward one frame (.)', () => stepFrame(1))),
      h('div', { className: 'line' }, ui.loop, ui.a, ui.b, ui.clear, btn('Angle', 'Switch angle, same moment (V)', switchAngle)),
      h('div', { className: 'group' },
        h('div', { className: 'line' }, ui.persNote, ui.persLoad, ui.persClear), ui.off, ui.def),
      h('div', { className: 'group always' },
        h('div', { className: 'line' }, ui.coll, btn('New', 'Create a collection', () => editName('new'))),
        h('div', { className: 'line' }, ui.collName),
        h('div', { className: 'line' }, ui.collAdd, ui.collOpen, ui.collExit, ui.collRename, ui.collDelete)),
      h('div', { className: 'group' }, ui.note),
      h('div', { className: 'line' }, ui.count,
        btn('Export CSV', 'Download all notes', exportCsv)),
      ui.help));
  root.append(panel, ui.toast);

  function toast(text) {
    ui.toast.textContent = text;
    ui.toast.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => ui.toast.classList.remove('show'), 900);
  }

  function place() {
    const w = panel.offsetWidth, hgt = panel.offsetHeight;
    const p = settings.pos || { x: 12, y: innerHeight - hgt - 12 };
    panel.style.left = `${Math.max(0, Math.min(p.x, innerWidth - w))}px`;
    panel.style.top = `${Math.max(0, Math.min(p.y, innerHeight - hgt))}px`;
  }
  window.addEventListener('resize', place);

  head.onpointerdown = e => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
    head.onpointermove = m => { settings.pos = { x: m.clientX - dx, y: m.clientY - dy }; place(); };
    head.onpointerup = head.onpointercancel = () => { head.onpointermove = head.onpointerup = head.onpointercancel = null; saveSettings(); };
  };

  // Never swap the text under someone who is typing, even if autoplay moves to the next play.
  function syncNote() {
    if (root.activeElement === ui.note) return;
    ui.note.play = play;
    ui.note.value = (play && notes.get(play.key)?.note) || '';
    ui.note.disabled = !play;
  }

  function render() {
    panel.classList.toggle('small', settings.collapsed);
    ui.title.textContent = play ? `${play.index + 1}/${play.total}  ${play.qtr} ${play.clock}  ${play.down}` : 'Film Keys';
    ui.rate.textContent = `${settings.rate}x`;
    ui.loop.classList.toggle('on', loop.on);
    ui.a.classList.toggle('on', loop.a != null);
    ui.b.classList.toggle('on', loop.b != null);
    ui.count.textContent = `${plural(notes.size, 'note')} saved`;
    syncNote();
    renderCollections();
  }

  // Chips are rebuilt only when something changed, so a click is never lost mid-press.
  let persState = '';
  function renderPersonnel(list) {
    const count = { o: new Map(), d: new Map() };
    let known = 0;
    for (const p of list) {
      const r = persOf(p);
      if (!r) continue;
      known++;
      for (const side of ['o', 'd']) if (r[side]) count[side].set(r[side], (count[side].get(r[side]) || 0) + 1);
    }
    const left = missing(list).length;
    const status = failures >= 5 ? 'Personnel lookup failed'
      : loading ? `Personnel: ${known} of ${list.length}`
      : left > AUTO_LOAD ? `Personnel for ${left} plays`
      : filterOn() ? `Showing ${list.filter(shown).length} of ${list.length}`
      : known ? 'Filter by personnel' : 'No personnel for this list';
    const state = JSON.stringify([status, left > 0, [...count.o], [...count.d], [...filter.o], [...filter.d]]);
    if (state === persState) return;
    persState = state;

    ui.persNote.textContent = status;
    ui.persLoad.hidden = loading || !(failures >= 5 || left > AUTO_LOAD);
    ui.persLoad.textContent = failures >= 5 ? 'Retry' : 'Load';
    ui.persClear.hidden = !filterOn();
    for (const [side, el, name] of [['o', ui.off, 'Offense'], ['d', ui.def, 'Defense']]) {
      for (const v of filter[side]) if (!count[side].has(v)) count[side].set(v, 0); // keep a chosen chip so it can be turned off
      const chips = [...count[side]].sort((a, b) => b[1] - a[1]).map(([v, n]) => {
        const b = btn(`${v} ×${n}`, `Show only ${v}`, () => toggleFilter(side, v));
        b.classList.toggle('on', filter[side].has(v));
        b.ariaPressed = String(filter[side].has(v));
        return b;
      });
      el.replaceChildren(h('span', { className: 'dim', textContent: name }), ...chips);
      el.hidden = !chips.length;
    }
    place();
  }

  // ---------- keyboard ----------
  const keys = {
    ' ': togglePlay,
    k: togglePlay,
    ArrowLeft: e => seekBy(e.shiftKey ? -3 : -1),
    ArrowRight: e => seekBy(e.shiftKey ? 3 : 1),
    ',': () => stepFrame(-1),
    '.': () => stepFrame(1),
    ArrowUp: e => go(-1, e.shiftKey),
    ArrowDown: e => go(1, e.shiftKey),
    '-': () => nudgeRate(-1),
    '=': () => nudgeRate(1),
    '+': () => nudgeRate(1),
    0: () => setRate(1),
    r: restart,
    l: toggleLoop,
    '[': () => setLoopPoint('a'),
    ']': () => setLoopPoint('b'),
    '\\': () => clearLoop(),
    v: switchAngle,
    f: () => siteButton('Fullscreen/Exit Fullscreen')?.click(),
    p: samePersonnel,
    t: () => { if (settings.collapsed) setCollapsed(false); video()?.pause(); ui.note.focus(); },
    c: togglePlayIn,
    h: () => setCollapsed(!settings.collapsed),
    '?': toggleHelp,
    '/': toggleHelp,
  };
  const REPEATS = new Set(['ArrowLeft', 'ArrowRight', ',', '.', '-', '=', '+']);
  const isField = e => e instanceof Element && (e.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select') || e.isContentEditable);

  // An open site dialog or dropdown holds focus and needs the keys for itself.
  // (The page also keeps empty, invisible dialogs mounted, so looking for one isn't enough.)
  const siteMenuOpen = () => !!document.activeElement?.closest('[role=dialog], [role=listbox], [role=menu]');

  function onKey(e) {
    if (!onFilmPage() && !(inFilmRoom() && e.composedPath().includes(host))) return;
    const path = e.composedPath();
    if (isField(path[0])) {
      if (!path.includes(host)) return; // typing in the site's own search box
      e.stopImmediatePropagation(); // typing in ours: keep the site from reacting
      if (e.type === 'keydown' && (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey))) {
        e.preventDefault();
        if (path[0] === ui.collName) ui.collName.cancelled = e.key === 'Escape';
        path[0].blur();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !onFilmPage()) return;
    if (siteMenuOpen()) return;
    const name = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const action = keys[name];
    if (!action) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && (!e.repeat || REPEATS.has(name))) action(e);
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);

  // ---------- keeping up with the page ----------
  function tick() {
    syncOpen();
    const active = inFilmRoom();
    if (active && !host.isConnected) document.body.append(host);
    if (panel.hidden === active) {
      panel.hidden = !active;
      if (active) { render(); place(); }
    }
    if (!active) return;
    panel.classList.toggle('idle', !onFilmPage()); // no player yet: only collections are useful
    renderCollections();

    // If a new angle never starts playing (autoplay blocked), don't leave it half-switched.
    if (pendingAngle && performance.now() - pendingAngle.at > 6000) {
      const v = video();
      if (v) finishAngle(v, true);
      pendingAngle = null;
    }

    const list = plays();
    const now = currentPlay(list);
    if (now?.key !== play?.key || now?.index !== play?.index || now?.total !== play?.total) {
      if (play && now && now.key !== play.key) {
        if (loop.a != null || loop.b != null) loop.on = false; // marked points belong to one play; a whole-play loop carries on
        loop.a = loop.b = null;
        pendingAngle = null;
      }
      const before = play;
      play = now;
      render();
      // If the site itself moved to a filtered-out play, keep going in the same direction.
      if (before && now && now.key !== before.key && !shown(now)) go(now.index >= before.index ? 1 : -1);
    }
    const wanted = missing(list);
    if (failures < 5 && wanted.length <= AUTO_LOAD) loadPersonnel(wanted);
    renderPersonnel(list);
    markRows(list);
  }

  async function start() {
    const saved = await store.all();
    Object.assign(settings, saved['fk:settings']);
    for (const [k, v] of Object.entries(saved)) {
      if (k.startsWith(NOTE) && v.note) notes.set(k.slice(NOTE.length), v);
      if (k.startsWith(COLL)) collections.set(v.id, v);
      if (k.startsWith(PERS)) pers.set(k.slice(PERS.length), v);
    }
    if (ext) chrome.storage.onChanged.addListener(changes => { // notes and collections changed in another tab
      const changed = Object.entries(changes).filter(([k]) => k.startsWith(NOTE));
      for (const [k, c] of changed) {
        if (c.newValue?.note) notes.set(k.slice(NOTE.length), c.newValue); else notes.delete(k.slice(NOTE.length));
      }
      for (const [k, c] of Object.entries(changes)) {
        if (!k.startsWith(COLL)) continue;
        if (c.newValue) { collections.set(c.newValue.id, c.newValue); updateOpen(c.newValue); } else collections.delete(k.slice(COLL.length));
      }
      if (changed.length) render();
    });
    setInterval(tick, 400);
    tick();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
