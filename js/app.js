/*!
 * Modern India · UPSC MCQ Practice
 * Plain vanilla JS, no dependencies. Hash-routed single page app.
 *
 * Layout of this file
 *   1. Constants
 *   2. Pure helpers (formatting, sampling, scoring, palette status, storage, import checks)
 *   3. App state, data loading and persistence
 *   4. UI helpers (modal, toast, icons, shared HTML builders)
 *   5. Router
 *   6. Views: home, chapters, builder, question lists, history, result, settings, about
 *   7. Test engine view (exam + practice modes, timer, palette, shortcuts)
 *   8. Global events and boot
 *
 * The pure helpers in section 2 are exported for Node tests (module.exports) and the
 * browser part only boots when a DOM is present.
 */
(function () {
  'use strict';

  /* ==================================================================
   * 1. Constants
   * ================================================================== */
  // One site, many books: the book comes from ?book=<id> (default: modern-india).
  var BOOK = (function () {
    var q = (typeof location !== 'undefined' && location.search) || '';
    var m = /[?&]book=([a-z0-9-]{1,40})(?:&|$)/.exec(q);
    return m ? m[1] : 'modern-india';
  })();
  var SITE_NAME = 'UPSC MCQ Practice';
  var PREFIX = 'upsc_' + BOOK + '_';      // per-book progress, bookmarks, mistakes, history
  var SETTINGS_KEY = 'upsc_settings';      // theme, font size and shuffle are shared by all books
  var BOOKS_URL = 'data/books.json';
  var DATA_URL = 'data/books/' + BOOK + '.json';
  var BOOK_NICE = BOOK.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  var BOOK_META = { id: BOOK, title: BOOK_NICE, short: BOOK_NICE, exam: 'UPSC Prelims', note: '', unitWord: 'Unit' };
  function UW() { return String(BOOK_META.unitWord || 'Unit'); }   // 'Unit' or 'Part', set per book in books.json
  var MARK_RIGHT = 2;
  var MARK_WRONG = 0.66;
  var HISTORY_LIMIT = 50;
  var MIN_PER_Q = 1.2;           // minutes per question for chapter / unit / custom tests
  var UNIT_TEST_MAX = 50;
  var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  var PRESETS = {
    full:  { name: 'Full Mock',   n: 100, min: 120, icon: 'target', blurb: 'Whole syllabus, exam pattern' },
    mini:  { name: 'Mini Mock',   n: 50,  min: 60,  icon: 'file',   blurb: 'Half-length, whole book' },
    quick: { name: 'Quick Drill', n: 20,  min: 24,  icon: 'zap',    blurb: 'Random 20, sharp and fast' }
  };
  var STATUS_LABEL = {
    nv: 'Not visited', na: 'Not answered', ans: 'Answered',
    mr: 'Marked for review', amr: 'Answered & marked',
    ok: 'Correct', bad: 'Wrong'
  };

  /* ==================================================================
   * 2. Pure helpers
   * ================================================================== */
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** Escape any value for safe use inside HTML text or attributes. */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }
  function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  /** 86 -> "86", 81.38 -> "81.38", 1.3 -> "1.3" */
  function fmtNum(x) {
    var r = round2(x);
    if (Number.isInteger(r)) return String(r);
    return r.toFixed(2).replace(/0$/, '');
  }
  function fmtPct(x) { return Math.round(x) + '%'; }

  /** Clock style: 05:09 or 1:05:09. Negative values show as 00:00. */
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return h ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }
  /** Human style: 1h 05m, 12m 30s, 45s */
  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h) return h + 'h ' + (m < 10 ? '0' : '') + m + 'm';
    if (m) return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
    return s + 's';
  }
  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); }
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function minutesFor(n) { return Math.max(1, Math.ceil(n * MIN_PER_Q)); }

  /** Fisher-Yates shuffle that returns a new array. */
  function shuffle(arr, rnd) {
    rnd = rnd || Math.random;
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }
  function sample(arr, k, rnd) { return shuffle(arr, rnd).slice(0, Math.max(0, k)); }

  /**
   * Pick k items spread over several groups in proportion to group size
   * (largest remainder method), then shuffle. Used for mocks so every
   * chapter is represented fairly.
   */
  function sampleProportional(groups, k, rnd) {
    rnd = rnd || Math.random;
    var total = 0;
    groups.forEach(function (g) { total += g.length; });
    k = Math.min(Math.max(0, k), total);
    if (!k) return [];
    var quotas = groups.map(function (g) { return g.length * k / total; });
    var take = quotas.map(Math.floor);
    var left = k - take.reduce(function (s, x) { return s + x; }, 0);
    var order = quotas
      .map(function (q, i) { return [q - Math.floor(q) + rnd() * 1e-6, i]; })
      .sort(function (a, b) { return b[0] - a[0]; });
    for (var j = 0; left > 0 && j < order.length; j++) {
      var gi = order[j][1];
      if (take[gi] < groups[gi].length) { take[gi]++; left--; }
    }
    var out = [];
    groups.forEach(function (g, i) { out = out.concat(sample(g, take[i], rnd)); });
    return shuffle(out, rnd);
  }

  /**
   * Score a set of answers. correct[i] is the right option index, answers[i]
   * is the chosen index or -1 / null when skipped.
   * Marking: +2 right, -0.66 wrong, 0 skipped.
   */
  function scoreAnswers(correct, answers) {
    var c = 0, w = 0, s = 0;
    for (var i = 0; i < correct.length; i++) {
      var a = answers[i];
      if (a == null || a < 0) s++;
      else if (a === correct[i]) c++;
      else w++;
    }
    var total = correct.length, max = total * MARK_RIGHT;
    var net = round2(c * MARK_RIGHT - w * MARK_WRONG);
    return {
      total: total, correct: c, wrong: w, skipped: s, attempted: c + w,
      net: net, max: max,
      accuracy: c + w ? round2(c / (c + w) * 100) : 0,
      pct: max ? round2(net / max * 100) : 0
    };
  }

  /** NTA style palette status for exam mode. */
  function paletteStatus(visited, answered, marked) {
    if (answered && marked) return 'amr';
    if (marked) return 'mr';
    if (answered) return 'ans';
    if (visited) return 'na';
    return 'nv';
  }
  /** Status for one question of a running test (practice mode shows right / wrong). */
  function testCellStatus(test, i, correctIdx) {
    var answered = test.answers[i] >= 0;
    if (test.mode === 'practice' && answered) return test.answers[i] === correctIdx ? 'ok' : 'bad';
    return paletteStatus(!!test.visited[i], answered, !!test.marked[i]);
  }
  function countStatuses(test) {
    var c = { nv: 0, na: 0, ans: 0, mr: 0, amr: 0 };
    for (var i = 0; i < test.qids.length; i++) {
      c[paletteStatus(!!test.visited[i], test.answers[i] >= 0, !!test.marked[i])]++;
    }
    return c;
  }

  /** "Unit 2 · The Revolt of 1857" -> { key: "Unit 2", name: "The Revolt of 1857" } */
  function splitTheme(theme) {
    var s = String(theme == null ? '' : theme).trim();
    var i = s.indexOf(' · ');
    var len = 3;
    if (i < 0) { i = s.indexOf('·'); len = 1; }
    if (i < 0) return { key: s || 'Other', name: '' };
    return { key: s.slice(0, i).trim() || 'Other', name: s.slice(i + len).trim() };
  }

  /**
   * Turn raw JSON into indexed structures.
   * Returns { chapters: [..], units: [..], qmap: Map(qid -> question), total, skipped }.
   * Question ids are "<chapter n>-<index in chapter>".
   */
  function indexData(json) {
    if (!Array.isArray(json)) throw new Error('The question file is not in the expected format.');
    var chapters = [], units = [], unitByKey = {}, qmap = new Map(), total = 0, skipped = 0;
    var raw = json.filter(function (c) { return isObj(c) && Array.isArray(c.qs); });
    raw.sort(function (a, b) { return (Number(a.n) || 0) - (Number(b.n) || 0); });
    raw.forEach(function (c, ci) {
      var n = isNum(Number(c.n)) && c.n !== '' && c.n != null ? Number(c.n) : ci + 1;
      if (chapters.some(function (x) { return x.n === n; })) n = 1000 + ci; // guard duplicate numbers
      var th = splitTheme(c.theme);
      var ch = { n: n, title: String(c.title || 'Chapter ' + n), theme: String(c.theme || ''), unitKey: th.key, unitName: th.name, qids: [] };
      c.qs.forEach(function (q, qi) {
        var ok = isObj(q) && typeof q.q === 'string' && Array.isArray(q.o) && q.o.length >= 2 &&
          q.o.length <= LETTERS.length && Number.isInteger(q.a) && q.a >= 0 && q.a < q.o.length;
        if (!ok) { skipped++; return; }
        var id = n + '-' + qi;
        qmap.set(id, {
          id: id, n: n, idx: qi, q: q.q, o: q.o.map(String), a: q.a,
          e: typeof q.e === 'string' ? q.e : '', t: typeof q.t === 'string' ? q.t : ''
        });
        ch.qids.push(id);
        total++;
      });
      chapters.push(ch);
      var u = unitByKey[th.key];
      if (!u) {
        u = unitByKey[th.key] = { key: th.key, name: th.name, chapters: [], qids: [] };
        units.push(u);
      }
      if (!u.name && th.name) u.name = th.name;
      u.chapters.push(ch);
      u.qids = u.qids.concat(ch.qids);
    });
    return { chapters: chapters, units: units, qmap: qmap, total: total, skipped: skipped };
  }

  /** Sort question ids into book order (chapter, then position). */
  function naturalOrder(qids) {
    return qids.slice().sort(function (x, y) {
      var a = x.split('-'), b = y.split('-');
      return (Number(a[0]) - Number(b[0])) || (Number(a[1]) - Number(b[1]));
    });
  }

  /** Key-value store over localStorage with a prefix, falling back to memory. */
  function createStore(storage) {
    var mem = {};
    var failed = false;
    function fk(k) { return k === 'settings' ? SETTINGS_KEY : PREFIX + k; }
    function rawGet(k) {
      if (storage) { try { return storage.getItem(fk(k)); } catch (e) { /* fall through */ } }
      return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
    }
    return {
      get: function (k, fallback) {
        var r = rawGet(k);
        if (r == null) return fallback;
        try { return JSON.parse(r); } catch (e) { return fallback; }
      },
      set: function (k, v) {
        var s = JSON.stringify(v);
        mem[k] = s;
        if (!storage) return false;
        try { storage.setItem(fk(k), s); return true; } catch (e) { failed = true; return false; }
      },
      remove: function (k) {
        delete mem[k];
        if (storage) { try { storage.removeItem(fk(k)); } catch (e) { /* ignore */ } }
      },
      get failed() { return failed; },
      persistent: !!storage
    };
  }

  function emptyProgress() {
    return { v: 1, totals: { tests: 0, attempted: 0, correct: 0, wrong: 0, pctSum: 0 }, ch: {}, q: {} };
  }
  function normSettings(s) {
    s = isObj(s) ? s : {};
    return {
      theme: ['auto', 'light', 'dark'].indexOf(s.theme) >= 0 ? s.theme : 'auto',
      fontSize: ['s', 'm', 'l'].indexOf(s.fontSize) >= 0 ? s.fontSize : 'm',
      shuffle: !!s.shuffle
    };
  }
  function normProgress(p) {
    var out = emptyProgress();
    if (!isObj(p)) return out;
    if (isObj(p.totals)) {
      Object.keys(out.totals).forEach(function (k) { if (isNum(p.totals[k])) out.totals[k] = p.totals[k]; });
    }
    if (isObj(p.ch)) {
      Object.keys(p.ch).forEach(function (k) {
        var c = p.ch[k];
        if (!isObj(c)) return;
        out.ch[k] = {
          best: isNum(c.best) ? c.best : null,
          attempts: isNum(c.attempts) ? c.attempts : 0,
          last: isNum(c.last) ? c.last : null
        };
      });
    }
    if (isObj(p.q)) {
      Object.keys(p.q).forEach(function (k) {
        var v = p.q[k];
        if (Array.isArray(v) && v.length === 3 && v.every(isNum)) out.q[k] = v.slice();
      });
    }
    return out;
  }
  function normRecord(r) {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.name !== 'string') return null;
    if (!Array.isArray(r.qids) || !Array.isArray(r.answers) || r.qids.length !== r.answers.length || !r.qids.length) return null;
    if (!r.qids.every(function (x) { return typeof x === 'string'; })) return null;
    if (!r.answers.every(function (x) { return x === null || isNum(x); })) return null;
    if (!isObj(r.sum) || !isNum(r.sum.net) || !isNum(r.sum.max)) return null;
    return {
      id: r.id, name: r.name, kind: typeof r.kind === 'string' ? r.kind : 'custom',
      ref: r.ref == null ? null : String(r.ref), mode: r.mode === 'practice' ? 'practice' : 'exam',
      date: isNum(r.date) ? r.date : Date.now(), limit: isNum(r.limit) ? r.limit : 0,
      timeTaken: isNum(r.timeTaken) ? r.timeTaken : 0, timedOut: !!r.timedOut,
      qids: r.qids.slice(), answers: r.answers.map(function (a) { return a == null ? -1 : a; }),
      marked: Array.isArray(r.marked) && r.marked.length === r.qids.length ? r.marked.map(function (m) { return m ? 1 : 0; }) : r.qids.map(function () { return 0; }),
      sum: {
        total: r.qids.length, correct: r.sum.correct | 0, wrong: r.sum.wrong | 0, skipped: r.sum.skipped | 0,
        attempted: r.sum.attempted | 0, net: r.sum.net, max: r.sum.max,
        accuracy: isNum(r.sum.accuracy) ? r.sum.accuracy : 0, pct: isNum(r.sum.pct) ? r.sum.pct : 0
      }
    };
  }
  /** Validate and clean an exported progress file. Throws a readable Error. */
  function sanitizeImport(obj) {
    if (!isObj(obj)) throw new Error('This is not a valid progress file.');
    if ((obj.app !== 'upscMcq' && obj.app !== 'modIndia') || !isObj(obj.data)) throw new Error('This file was not exported from this site.');
    var d = obj.data;
    var mistakes = {};
    if (isObj(d.mistakes)) {
      Object.keys(d.mistakes).forEach(function (k) { if (isNum(d.mistakes[k])) mistakes[k] = d.mistakes[k]; });
    }
    return {
      settings: normSettings(d.settings),
      progress: normProgress(d.progress),
      bookmarks: Array.isArray(d.bookmarks) ? d.bookmarks.filter(function (x) { return typeof x === 'string'; }).slice(0, 10000) : [],
      mistakes: mistakes,
      history: Array.isArray(d.history) ? d.history.map(normRecord).filter(Boolean).slice(0, HISTORY_LIMIT) : []
    };
  }
  /** Check a saved in-progress test. Returns a clean copy or null. */
  function normActive(t, qmap) {
    if (!isObj(t) || !Array.isArray(t.qids) || !t.qids.length) return null;
    var n = t.qids.length;
    if (!t.qids.every(function (id) { return qmap.has(id); })) return null;
    var arr = function (a, fill) { return Array.isArray(a) && a.length === n ? a : t.qids.map(function () { return fill; }); };
    return {
      v: 1, id: typeof t.id === 'string' ? t.id : uid(), name: String(t.name || 'Test'),
      kind: typeof t.kind === 'string' ? t.kind : 'custom', ref: t.ref == null ? null : String(t.ref),
      mode: t.mode === 'practice' ? 'practice' : 'exam',
      qids: t.qids.slice(),
      answers: arr(t.answers, -1).map(function (a, i) { return isNum(a) && a >= 0 && a < qmap.get(t.qids[i]).o.length ? a : -1; }),
      marked: arr(t.marked, 0).map(function (m) { return m ? 1 : 0; }),
      visited: arr(t.visited, 0).map(function (m) { return m ? 1 : 0; }),
      cur: clamp(Number(t.cur) | 0, 0, n - 1),
      timed: !!t.timed, limit: isNum(t.limit) && t.limit > 0 ? t.limit : minutesFor(n) * 60,
      elapsed: isNum(t.elapsed) && t.elapsed > 0 ? t.elapsed : 0,
      created: isNum(t.created) ? t.created : Date.now()
    };
  }

  /** Make a new in-progress test object. */
  function newTest(spec, mode, timed, minutes) {
    var n = spec.qids.length;
    var t = {
      v: 1, id: uid(), name: spec.name, kind: spec.kind, ref: spec.ref == null ? null : String(spec.ref),
      mode: mode === 'practice' ? 'practice' : 'exam',
      qids: spec.qids.slice(),
      answers: spec.qids.map(function () { return -1; }),
      marked: spec.qids.map(function () { return 0; }),
      visited: spec.qids.map(function () { return 0; }),
      cur: 0, timed: !!timed, limit: Math.max(60, Math.round((minutes || minutesFor(n)) * 60)),
      elapsed: 0, created: Date.now()
    };
    if (n) t.visited[0] = 1;
    return t;
  }

  /** Build the history record for a finished test. */
  function buildRecord(test, correct, now, timedOut) {
    return {
      id: test.id, name: test.name, kind: test.kind, ref: test.ref, mode: test.mode, date: now,
      limit: test.timed ? test.limit : 0,
      timeTaken: Math.round(test.timed ? Math.min(test.elapsed, test.limit) : test.elapsed),
      timedOut: !!timedOut,
      qids: test.qids.slice(), answers: test.answers.slice(), marked: test.marked.slice(),
      sum: scoreAnswers(correct, test.answers)
    };
  }

  /**
   * Fold a finished test into progress and the mistakes bank (mutates both).
   * A wrong answer adds the question to mistakes; a right answer removes it.
   */
  function applyRecord(progress, mistakes, rec, correctOf) {
    rec.qids.forEach(function (id, i) {
      var ca = correctOf(id);
      var a = rec.answers[i];
      if (ca === undefined || a == null || a < 0) return;
      var st = progress.q[id] || (progress.q[id] = [0, 0, 0]);
      st[0]++;
      if (a === ca) { st[1]++; st[2] = 1; delete mistakes[id]; }
      else { st[2] = 0; mistakes[id] = rec.date; }
    });
    var t = progress.totals;
    t.tests++; t.attempted += rec.sum.attempted; t.correct += rec.sum.correct; t.wrong += rec.sum.wrong;
    t.pctSum = round2(t.pctSum + rec.sum.pct);
    if (rec.kind === 'chapter' && rec.ref != null) {
      var c = progress.ch[rec.ref] || (progress.ch[rec.ref] = { best: null, attempts: 0, last: null });
      c.attempts++;
      c.last = rec.sum.pct;
      c.best = c.best == null ? rec.sum.pct : Math.max(c.best, rec.sum.pct);
    }
  }

  /** Render question text: one paragraph per line, list-like lines indented. */
  var ITEM_RE = /^((\d{1,2}|[ivxIVX]{1,4}|[a-hA-H])[.)]\s|\((\d{1,2}|[a-hA-H]|[ivxIVX]{1,4})\)\s|(Statement[- ]?(I{1,3}|[123])|Assertion|Reason)\b|List[- ]?(I{1,2}|[12])\b)/;
  function qTextHTML(text) {
    return String(text == null ? '' : text).split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(Boolean)
      .map(function (line) {
        return '<p class="' + (ITEM_RE.test(line) ? 'q-item' : 'q-line') + '">' + esc(line) + '</p>';
      }).join('');
  }

  var Core = {
    PREFIX: PREFIX, MARK_RIGHT: MARK_RIGHT, MARK_WRONG: MARK_WRONG, HISTORY_LIMIT: HISTORY_LIMIT,
    esc: esc, round2: round2, fmtNum: fmtNum, fmtClock: fmtClock, fmtDuration: fmtDuration,
    shuffle: shuffle, sample: sample, sampleProportional: sampleProportional,
    scoreAnswers: scoreAnswers, paletteStatus: paletteStatus, testCellStatus: testCellStatus,
    countStatuses: countStatuses, splitTheme: splitTheme, indexData: indexData, naturalOrder: naturalOrder,
    createStore: createStore, emptyProgress: emptyProgress, normSettings: normSettings,
    normProgress: normProgress, normRecord: normRecord, sanitizeImport: sanitizeImport,
    normActive: normActive, newTest: newTest, buildRecord: buildRecord, applyRecord: applyRecord,
    qTextHTML: qTextHTML, minutesFor: minutesFor
  };
  if (typeof module === 'object' && module.exports) module.exports = Core;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  /* ==================================================================
   * 3. App state, data loading and persistence
   * ================================================================== */
  var App = {
    store: null,
    chapters: [], chapterByN: new Map(), units: [], q: new Map(), totalQ: 0,
    settings: normSettings(null), progress: emptyProgress(), bookmarks: new Set(), mistakes: {}, history: [],
    active: null,
    route: { name: '', param: '' },
    loaded: false, loadError: null,
    cleanup: null,
    builder: null,
    storageWarned: false
  };
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var deskMQ = window.matchMedia ? window.matchMedia('(min-width: 1024px)') : { matches: true };

  function safeLocalStorage() {
    try {
      var ls = window.localStorage;
      ls.setItem(PREFIX + '_t', '1');
      ls.removeItem(PREFIX + '_t');
      return ls;
    } catch (e) { return null; }
  }

  function loadState() {
    var s = App.store;
    App.settings = normSettings(s.get('settings', null));
    App.progress = normProgress(s.get('progress', null));
    var b = s.get('bookmarks', []);
    App.bookmarks = new Set(Array.isArray(b) ? b.filter(function (x) { return typeof x === 'string'; }) : []);
    var m = s.get('mistakes', {});
    App.mistakes = {};
    if (isObj(m)) Object.keys(m).forEach(function (k) { if (isNum(m[k])) App.mistakes[k] = m[k]; });
    var h = s.get('history', []);
    App.history = Array.isArray(h) ? h.map(normRecord).filter(Boolean).slice(0, HISTORY_LIMIT) : [];
    App.active = s.get('active', null); // validated after the data loads
  }

  /** Persist one or more state slices. */
  function save() {
    var keys = Array.prototype.slice.call(arguments);
    keys.forEach(function (k) {
      var v;
      if (k === 'settings') v = App.settings;
      else if (k === 'progress') v = App.progress;
      else if (k === 'bookmarks') v = Array.from(App.bookmarks);
      else if (k === 'mistakes') v = App.mistakes;
      else if (k === 'history') v = App.history;
      else if (k === 'active') { if (!App.active) { App.store.remove('active'); return; } v = App.active; }
      App.store.set(k, v);
    });
    if (App.store.failed && !App.storageWarned) {
      App.storageWarned = true;
      toast('Your browser storage is full or blocked, so progress may not be saved.', 'warn');
    }
  }

  function applyBrand() {
    var el = $('#brandName'); if (el) el.textContent = BOOK_META.short;
    var fb = $('#footerBrand'); if (fb) fb.textContent = BOOK_META.short + ' · ' + SITE_NAME;
    var fn = $('#footerNote'); if (fn && BOOK_META.note) fn.textContent = BOOK_META.note;
  }

  function loadData() {
    applyBrand();
    return fetch(BOOKS_URL, { cache: 'no-cache' }).then(function (res) {
      return res.ok ? res.json() : [];
    }).catch(function () { return []; }).then(function (books) {
      var meta = Array.isArray(books) ? books.filter(function (b) { return b && b.id === BOOK; })[0] : null;
      if (Array.isArray(books) && books.length && !meta) throw new Error('This book is not on the site yet. Go back to All books and pick one.');
      if (meta) Object.keys(meta).forEach(function (k) { BOOK_META[k] = meta[k]; });
      applyBrand();
      return fetch(DATA_URL, { cache: 'no-cache' });
    }).then(function (res) {
      if (!res.ok) throw new Error('The question bank could not be downloaded (HTTP ' + res.status + ').');
      return res.json();
    }).then(function (json) {
      var d = indexData(json);
      App.chapters = d.chapters;
      App.units = d.units;
      App.q = d.qmap;
      App.totalQ = d.total;
      App.chapterByN = new Map(d.chapters.map(function (c) { return [c.n, c]; }));
      App.loaded = true;
      App.active = normActive(App.active, App.q);
      if (!App.active) App.store.remove('active');
    });
  }

  function correctOf(qid) { var q = App.q.get(qid); return q ? q.a : undefined; }
  function existing(qids) { return qids.filter(function (id) { return App.q.has(id); }); }
  function mistakeIds() {
    return existing(Object.keys(App.mistakes)).sort(function (a, b) { return App.mistakes[b] - App.mistakes[a]; });
  }
  function bookmarkIds() { return naturalOrder(existing(Array.from(App.bookmarks))); }
  function unitLabel(u) { return u.key; }
  function unitFull(u) { return u.name ? u.key + ' · ' + u.name : u.key; }

  /** Per chapter: unique questions seen, total attempts, correct attempts. */
  function chapterCoverage() {
    var map = {};
    Object.keys(App.progress.q).forEach(function (id) {
      var q = App.q.get(id);
      if (!q) return;
      var st = App.progress.q[id];
      var m = map[q.n] || (map[q.n] = { seen: 0, att: 0, cor: 0 });
      m.seen++; m.att += st[0]; m.cor += st[1];
    });
    return map;
  }

  /* ==================================================================
   * 4. UI helpers
   * ================================================================== */
  function icon(name, cls) {
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" aria-hidden="true" focusable="false"><use href="#i-' + name + '"/></svg>';
  }
  function announce(msg) {
    var el = $('#announcer');
    if (!el) return;
    el.textContent = '';
    window.setTimeout(function () { el.textContent = msg; }, 30);
  }
  function toast(msg, kind) {
    var box = $('#toasts');
    if (!box) return;
    var t = document.createElement('div');
    t.className = 'toast' + (kind ? ' toast-' + kind : '');
    t.textContent = msg;
    box.appendChild(t);
    window.setTimeout(function () { t.classList.add('out'); }, 3600);
    window.setTimeout(function () { t.remove(); }, 4100);
  }

  /* ---- Modal (native <dialog>) ---- */
  var modalState = { resolve: null, collect: null };
  /**
   * Show a modal. Resolves { value, data } where value is the pressed action's
   * value ('cancel' on Esc / close) and data is what collect() returned.
   */
  function modal(opts) {
    var dlg = $('#modal');
    if (modalState.resolve) { var old = modalState.resolve; modalState.resolve = null; old({ value: 'cancel', data: null }); }
    return new Promise(function (resolve) {
      modalState.resolve = resolve;
      modalState.collect = opts.collect || null;
      dlg.className = 'modal' + (opts.size ? ' modal-' + opts.size : '') + (opts.sheet ? ' modal-sheet' : '');
      dlg.innerHTML =
        '<form method="dialog" class="modal-card">' +
          '<header class="modal-head"><h2 id="modalTitle">' + opts.title + '</h2>' +
            '<button type="button" class="icon-btn" data-modal-close aria-label="Close">' + icon('x') + '</button></header>' +
          '<div class="modal-body">' + opts.body + '</div>' +
          (opts.actions && opts.actions.length ? '<footer class="modal-foot">' + opts.actions.map(function (a) {
            return '<button type="submit" class="btn ' + (a.kind ? 'btn-' + a.kind : 'btn-ghost') + '" value="' + esc(a.value) + '"' +
              (a.autofocus ? ' autofocus' : '') + '>' + a.label + '</button>';
          }).join('') + '</footer>' : '') +
        '</form>';
      dlg.returnValue = '';
      if (!dlg.open) {
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
      }
      var af = $('[autofocus]', dlg);
      if (af) af.focus();
      if (opts.onOpen) opts.onOpen(dlg);
    });
  }
  function closeModal(value) {
    var dlg = $('#modal');
    if (dlg.open) {
      if (typeof dlg.close === 'function') dlg.close(value || 'cancel');
      else { dlg.removeAttribute('open'); finishModal(value || 'cancel'); }
    }
  }
  function finishModal(value) {
    var r = modalState.resolve;
    var v = value || 'cancel';
    var data = null;
    modalState.resolve = null;
    // The dialog content is still in the DOM here, so read form values now.
    if (r && modalState.collect && v !== 'cancel') {
      try { data = modalState.collect($('#modal'), v); } catch (e) { data = null; }
    }
    modalState.collect = null;
    if (r) r({ value: v, data: data });
    var dlg = $('#modal');
    window.setTimeout(function () { if (!dlg.open) dlg.innerHTML = ''; }, 250);
  }
  function confirmBox(title, html, okLabel, kind) {
    return modal({
      title: title, body: html,
      actions: [{ label: 'Cancel', value: 'cancel' }, { label: okLabel || 'OK', value: 'ok', kind: kind || 'primary', autofocus: true }]
    }).then(function (r) { return r.value === 'ok'; });
  }

  /* ---- Shared HTML builders ---- */
  function chapterChip(q) {
    var ch = App.chapterByN.get(q.n);
    return '<span class="chip chip-ch" title="' + esc(ch ? ch.title : '') + '">Ch ' + esc(q.n) + (ch ? ' · ' + esc(ch.title) : '') + '</span>';
  }
  function starBtn(qid, extraCls) {
    var on = App.bookmarks.has(qid);
    return '<button type="button" class="icon-btn star' + (on ? ' on' : '') + (extraCls ? ' ' + extraCls : '') + '" data-act="bm-toggle" data-qid="' + esc(qid) +
      '" aria-pressed="' + on + '" aria-label="' + (on ? 'Remove bookmark' : 'Bookmark this question') + '">' + icon('star') + '</button>';
  }
  function explainHTML(q) {
    var h = '';
    if (q.e) h += '<div class="exp"><h4>Explanation</h4><p>' + esc(q.e) + '</p></div>';
    if (q.t) h += '<div class="trick">' + icon('bulb') + '<p><strong>Memory trick</strong>' + esc(q.t) + '</p></div>';
    return h;
  }
  /** Options with the correct answer and the user's answer marked. */
  function optionsReviewHTML(q, userAns) {
    return '<ol class="r-opts">' + q.o.map(function (o, k) {
      var cls = 'r-opt', tags = '';
      if (k === q.a) { cls += ' is-correct'; tags += '<span class="tag tag-ok">' + icon('check') + 'Correct answer</span>'; }
      if (k === userAns) {
        if (k !== q.a) cls += ' is-wrong';
        tags += '<span class="tag ' + (k === q.a ? 'tag-ok' : 'tag-bad') + '">Your answer</span>';
      }
      return '<li class="' + cls + '"><span class="opt-key" aria-hidden="true">' + LETTERS[k] + '</span>' +
        '<span class="opt-text"><span class="sr-only">Option ' + LETTERS[k] + ': </span>' + esc(o) + '</span>' +
        (tags ? '<span class="tags">' + tags + '</span>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function emptyState(iconName, title, text, actionHTML) {
    return '<div class="empty">' + '<div class="empty-ico">' + icon(iconName) + '</div><h2>' + title + '</h2><p>' + text + '</p>' + (actionHTML || '') + '</div>';
  }
  function pageHead(eyebrow, title, sub, right) {
    return '<header class="page-head"><div class="page-head-text">' +
      (eyebrow ? '<p class="eyebrow">' + eyebrow + '</p>' : '') +
      '<h1>' + title + '</h1>' + (sub ? '<p class="lead">' + sub + '</p>' : '') + '</div>' +
      (right ? '<div class="page-head-actions">' + right + '</div>' : '') + '</header>';
  }
  function bar3(c, w, s) {
    var t = c + w + s || 1;
    return '<div class="bar3" role="img" aria-label="' + c + ' correct, ' + w + ' wrong, ' + s + ' skipped">' +
      '<span class="seg-ok" style="width:' + (c / t * 100) + '%"></span>' +
      '<span class="seg-bad" style="width:' + (w / t * 100) + '%"></span>' +
      '<span class="seg-skip" style="width:' + (s / t * 100) + '%"></span></div>';
  }
  function scoreClass(p) { return p >= 60 ? 'good' : p >= 35 ? 'mid' : 'low'; }

  /* ==================================================================
   * 5. Router
   * ================================================================== */
  var ROUTES = ['home', 'chapters', 'builder', 'test', 'result', 'bookmarks', 'mistakes', 'history', 'settings', 'about'];
  var TITLES = {
    home: 'Home', chapters: 'Chapters', builder: 'Custom test', test: 'Test', result: 'Result',
    bookmarks: 'Bookmarks', mistakes: 'Mistakes', history: 'History', settings: 'Settings', about: 'About'
  };
  var leaving = false;     // true while a confirmed navigation away from a test is in flight
  var firstRender = true;

  function parseHash() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var parts = h.split('/');
    var name = ROUTES.indexOf(parts[0]) >= 0 ? parts[0] : 'home';
    var param = '';
    try { param = decodeURIComponent(parts.slice(1).join('/')); } catch (e) { param = ''; }
    return { name: name, param: param };
  }
  function go(hash) { if (location.hash === hash) render(parseHash()); else location.hash = hash; }

  function onHashChange() {
    var r = parseHash();
    // Guard: leaving a running test asks first (answers are kept either way).
    if (App.route.name === 'test' && r.name !== 'test' && App.active && !leaving) {
      var target = location.hash || '#/home';
      history.replaceState(null, '', '#/test');
      askLeaveTest().then(function (choice) {
        if (choice === 'leave') { leaving = true; location.hash = target; }
        else if (choice === 'submit') submitTest(false);
      });
      return;
    }
    leaving = false;
    render(r);
  }

  function updateNav(name) {
    var navName = name === 'result' ? 'history' : name;
    $$('[data-nav]').forEach(function (a) {
      var nv = a.getAttribute('data-nav');
      if (nv === 'more') { a.classList.toggle('is-active', ['bookmarks', 'mistakes', 'settings', 'about'].indexOf(navName) >= 0); return; }
      if (nv === navName) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  var VIEWS = {};
  function render(r) {
    if (App.cleanup) { try { App.cleanup(); } catch (e) { /* ignore */ } App.cleanup = null; }
    var main = $('#main');
    if ($('#modal').open) closeModal('cancel');
    if (!App.loaded) { renderLoadingOrError(main); return; }
    if (r.name === 'test' && !App.active) { history.replaceState(null, '', '#/home'); r = { name: 'home', param: '' }; }
    App.route = r;
    document.body.classList.toggle('in-test', r.name === 'test');
    document.body.setAttribute('data-route', r.name);
    updateNav(r.name);
    (VIEWS[r.name] || VIEWS.home)(main, r.param);
    document.title = (r.name === 'home' ? '' : TITLES[r.name] + ' · ') + BOOK_META.short + ' · ' + SITE_NAME;
    window.scrollTo(0, 0);
    if (!firstRender && r.name !== 'test') main.focus({ preventScroll: true });
    firstRender = false;
  }

  function renderLoadingOrError(main) {
    if (!App.loadError) return; // the loading markup from index.html stays
    var fileProto = location.protocol === 'file:';
    main.innerHTML = '<div class="wrap">' + emptyState('info', 'The question bank did not load',
      fileProto
        ? 'This page was opened straight from a file, and browsers block loading data that way. Run a small local server in the site folder (for example <code>python3 -m http.server</code>) and open <code>http://localhost:8000</code>, or use the GitHub Pages link.'
        : 'Please check your connection and try again. ' + esc(App.loadError.message || ''),
      '<button type="button" class="btn btn-primary" data-act="reload">' + icon('retry') + 'Try again</button>') + '</div>';
  }

  /* ==================================================================
   * 6. Views
   * ================================================================== */

  /* ---------- Home ---------- */
  VIEWS.home = function (main) {
    var t = App.progress.totals;
    var acc = t.attempted ? t.correct / t.attempted * 100 : 0;
    var avg = t.tests ? t.pctSum / t.tests : 0;
    var seen = Object.keys(App.progress.q).filter(function (id) { return App.q.has(id); }).length;
    var unitCount = App.units.filter(function (u) { return new RegExp('^' + UW(), 'i').test(u.key); }).length || App.units.length;
    var html = '<div class="wrap">';

    // Hero
    html += '<section class="hero" aria-labelledby="heroTitle">' +
      '<div class="hero-text">' +
        '<p class="eyebrow eyebrow-light">' + esc(BOOK_META.exam) + '</p>' +
        '<h1 id="heroTitle">' + esc(BOOK_META.title) + ', <span class="hl">one sharp question</span> at a time.</h1>' +
        '<p class="hero-lead">Chapter-wise UPSC-standard MCQs with explanations and memory tricks. Practise with instant feedback, or sit a timed CBT-style mock with real marking.</p>' +
        '<div class="hero-cta">' +
          '<button type="button" class="btn btn-accent btn-lg" data-act="start-preset" data-kind="mini">' + icon('play') + 'Start a Mini Mock</button>' +
          '<a class="btn btn-glass btn-lg" href="#/chapters">' + icon('book') + 'Browse chapters</a>' +
        '</div>' +
      '</div>' +
      '<dl class="hero-stats">' +
        '<div><dt>Chapters</dt><dd>' + App.chapters.length + '</dd></div>' +
        '<div><dt>Questions</dt><dd>' + App.totalQ + '</dd></div>' +
        '<div><dt>' + esc(UW()) + 's</dt><dd>' + unitCount + '</dd></div>' +
        '<div><dt>Marking</dt><dd class="dd-sm">+2 / −0.66</dd></div>' +
      '</dl>' +
    '</section>';

    // Continue card
    if (App.active) {
      var a = App.active, c = countStatuses(a), answered = c.ans + c.amr;
      var left = a.timed ? fmtClock(a.limit - a.elapsed) + ' left' : fmtDuration(a.elapsed) + ' spent';
      html += '<section class="card resume" aria-label="Test in progress">' +
        '<div class="resume-ico">' + icon('clock') + '</div>' +
        '<div class="resume-main"><p class="eyebrow">Test in progress</p><h2>' + esc(a.name) + '</h2>' +
          '<p class="muted">' + (a.mode === 'exam' ? 'Exam mode' : 'Practice mode') + ' · ' + answered + ' of ' + a.qids.length + ' answered · ' + left + '</p>' +
          '<div class="progress"><span style="width:' + (answered / a.qids.length * 100) + '%"></span></div></div>' +
        '<div class="resume-actions"><a class="btn btn-primary" href="#/test">' + icon('play') + 'Resume</a>' +
          '<button type="button" class="btn btn-ghost" data-act="discard-active">Discard</button></div>' +
      '</section>';
    }

    // Stats
    html += '<section class="section" aria-labelledby="statsTitle"><div class="section-head"><h2 id="statsTitle">Your progress</h2>' +
      (t.tests ? '<a class="link" href="#/history">View history ' + icon('arrow') + '</a>' : '') + '</div>' +
      '<div class="stats">' +
        statTile('Tests taken', t.tests, 'chart') +
        statTile('Questions attempted', t.attempted, 'check') +
        statTile('Accuracy', t.attempted ? fmtPct(acc) : '—', 'target') +
        statTile('Average score', t.tests ? fmtPct(avg) : '—', 'layers') +
      '</div>' +
      '<div class="card coverage"><div class="coverage-text"><strong>' + seen + '</strong> of ' + App.totalQ + ' questions seen at least once</div>' +
        '<div class="progress progress-lg" role="progressbar" aria-label="Question bank covered" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(seen / (App.totalQ || 1) * 100) + '"><span style="width:' + (seen / (App.totalQ || 1) * 100) + '%"></span></div></div>' +
    '</section>';

    // Quick actions
    var bmCount = bookmarkIds().length, mkCount = mistakeIds().length;
    html += '<section class="section" aria-labelledby="qaTitle"><div class="section-head"><h2 id="qaTitle">Quick start</h2></div><div class="actions-grid">';
    ['full', 'mini', 'quick'].forEach(function (k) {
      var p = PRESETS[k];
      html += actionCard('start-preset', 'data-kind="' + k + '"', p.icon, p.name, p.n + ' questions · ' + p.min + ' min', p.blurb, k === 'full' ? 'accent' : '');
    });
    html += actionCard('start-bookmarks', '', 'star', 'Bookmarks', bmCount + ' saved', 'Practise the questions you starred', '', !bmCount);
    html += actionCard('start-mistakes', '', 'mistake', 'Mistakes', mkCount + ' to fix', 'Questions you got wrong, until you get them right', '', !mkCount);
    html += '<a class="action-card" href="#/builder"><span class="ac-ico">' + icon('build') + '</span><span class="ac-text"><span class="ac-title">Custom test</span><span class="ac-meta">Pick chapters</span><span class="ac-blurb">Your chapters, count, timer and mode</span></span>' + icon('arrow', 'ac-arrow') + '</a>';
    html += '</div></section>';

    // Focus areas: weakest chapters with enough attempts
    var cov = chapterCoverage();
    var weak = App.chapters.map(function (ch) { var m = cov[ch.n]; return m && m.att >= 5 ? { ch: ch, acc: m.cor / m.att * 100 } : null; })
      .filter(Boolean).sort(function (x, y) { return x.acc - y.acc; }).slice(0, 3);
    if (weak.length) {
      html += '<section class="section" aria-labelledby="weakTitle"><div class="section-head"><h2 id="weakTitle">Focus areas</h2><p class="muted small">Your lowest accuracy so far</p></div><div class="weak-list">' +
        weak.map(function (w) {
          return '<div class="card weak"><div class="weak-main"><span class="ch-no">' + esc(w.ch.n) + '</span><div><h3>' + esc(w.ch.title) + '</h3><p class="muted small">Accuracy ' + fmtPct(w.acc) + '</p></div></div>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-act="start-chapter" data-n="' + esc(w.ch.n) + '">Practise</button></div>';
        }).join('') + '</div></section>';
    }

    // Recent
    if (App.history.length) {
      html += '<section class="section" aria-labelledby="recentTitle"><div class="section-head"><h2 id="recentTitle">Recent attempts</h2><a class="link" href="#/history">All ' + icon('arrow') + '</a></div>' +
        '<div class="h-list">' + App.history.slice(0, 3).map(historyRow).join('') + '</div></section>';
    }
    html += '</div>';
    main.innerHTML = html;
  };
  function statTile(label, value, ic) {
    return '<div class="stat card"><span class="stat-ico">' + icon(ic) + '</span><span class="stat-val">' + value + '</span><span class="stat-label">' + label + '</span></div>';
  }
  function actionCard(act, attrs, ic, title, meta, blurb, variant, disabled) {
    return '<button type="button" class="action-card' + (variant ? ' action-' + variant : '') + '" data-act="' + act + '" ' + attrs + (disabled ? ' aria-disabled="true"' : '') + '>' +
      '<span class="ac-ico">' + icon(ic) + '</span><span class="ac-text"><span class="ac-title">' + title + '</span><span class="ac-meta">' + meta + '</span>' +
      '<span class="ac-blurb">' + blurb + '</span></span>' + icon('arrow', 'ac-arrow') + '</button>';
  }
  function historyRow(r) {
    var p = r.sum.pct;
    return '<a class="h-row card" href="#/result/' + encodeURIComponent(r.id) + '">' +
      '<span class="h-score score-' + scoreClass(p) + '">' + fmtPct(Math.max(0, p)) + '</span>' +
      '<span class="h-main"><span class="h-name">' + esc(r.name) + '</span>' +
        '<span class="h-meta">' + esc(fmtDate(r.date)) + ' · ' + (r.mode === 'exam' ? 'Exam' : 'Practice') + ' · ' + r.sum.total + ' Qs</span></span>' +
      '<span class="h-nums"><span><strong>' + fmtNum(r.sum.net) + '</strong>/' + r.sum.max + '</span><span class="muted small">Accuracy ' + fmtPct(r.sum.accuracy) + '</span></span>' +
      icon('right', 'h-go') + '</a>';
  }

  /* ---------- Chapters ---------- */
  VIEWS.chapters = function (main) {
    var cov = chapterCoverage();
    var html = '<div class="wrap">' + pageHead('Question bank', 'Chapters',
      App.chapters.length + ' chapters · ' + App.totalQ + ' questions. Tap a chapter to start its test.',
      '<label class="search">' + icon('search') + '<span class="sr-only">Search chapters</span><input type="search" id="chSearch" placeholder="Search chapters" autocomplete="off"></label>');
    App.units.forEach(function (u, ui) {
      html += '<section class="unit" data-unit="' + ui + '" aria-labelledby="unitH' + ui + '">' +
        '<div class="unit-head"><div><p class="eyebrow">' + esc(unitLabel(u)) + '</p><h2 id="unitH' + ui + '">' + esc(u.name || u.key) + '</h2>' +
        '<p class="muted small">' + u.chapters.length + ' chapter' + (u.chapters.length === 1 ? '' : 's') + ' · ' + u.qids.length + ' questions</p></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-act="start-unit" data-u="' + ui + '"' + (u.qids.length ? '' : ' disabled') + '>' + icon('layers') + esc(UW()) + ' test</button></div>' +
        '<div class="ch-grid">' + u.chapters.map(function (ch) { return chapterCard(ch, cov[ch.n]); }).join('') + '</div></section>';
    });
    html += '<div id="chEmpty" hidden>' + emptyState('search', 'No chapters match', 'Try another word from the chapter title.') + '</div></div>';
    main.innerHTML = html;

    var input = $('#chSearch');
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      var any = false;
      $$('.unit', main).forEach(function (sec) {
        var vis = 0;
        $$('.ch-card', sec).forEach(function (card) {
          var show = !q || card.getAttribute('data-title').indexOf(q) >= 0 || card.getAttribute('data-n') === q;
          card.hidden = !show;
          if (show) vis++;
        });
        sec.hidden = !vis;
        if (vis) any = true;
      });
      $('#chEmpty').hidden = any;
    });
  };
  function chapterCard(ch, cov) {
    var p = App.progress.ch[ch.n] || { best: null, attempts: 0 };
    var seen = cov ? cov.seen : 0;
    var covPct = ch.qids.length ? seen / ch.qids.length * 100 : 0;
    var badge = p.best == null ? '<span class="badge badge-new">New</span>'
      : '<span class="badge score-' + scoreClass(p.best) + '">Best ' + fmtPct(Math.max(0, p.best)) + '</span>';
    var label = 'Chapter ' + ch.n + ': ' + ch.title + '. ' + ch.qids.length + ' questions. ' +
      (p.best == null ? 'Not attempted yet.' : 'Best score ' + Math.round(p.best) + ' percent, ' + p.attempts + ' attempts.');
    return '<button type="button" class="ch-card" data-act="start-chapter" data-n="' + esc(ch.n) + '" data-title="' + esc(ch.title.toLowerCase()) + '" aria-label="' + esc(label) + '"' + (ch.qids.length ? '' : ' disabled') + '>' +
      '<span class="ch-top"><span class="ch-no">' + esc(ch.n) + '</span>' + badge + '</span>' +
      '<span class="ch-title">' + esc(ch.title) + '</span>' +
      '<span class="ch-meta">' + ch.qids.length + ' questions · ' + p.attempts + ' attempt' + (p.attempts === 1 ? '' : 's') + '</span>' +
      '<span class="ch-cov"><span class="progress"><span style="width:' + covPct + '%"></span></span><span class="ch-cov-t">' + Math.round(covPct) + '% seen</span></span>' +
    '</button>';
  }

  /* ---------- Custom test builder ---------- */
  VIEWS.builder = function (main) {
    var b = App.builder || (App.builder = {
      chs: new Set(App.chapters.map(function (c) { return c.n; })), pool: 'all', count: 20,
      mode: 'exam', timer: true, minutes: null
    });
    var html = '<div class="wrap">' + pageHead('Build your own', 'Custom test', 'Pick chapters, choose how many questions, set the timer and the mode.');
    html += '<form class="builder" id="builder" novalidate>' +
      '<section class="card b-chapters" aria-labelledby="bChTitle"><div class="card-head"><h2 id="bChTitle"><span class="step">1</span>Chapters</h2>' +
        '<div class="btn-row"><button type="button" class="btn btn-ghost btn-sm" data-act="b-all">Select all</button><button type="button" class="btn btn-ghost btn-sm" data-act="b-none">Clear</button></div></div>';
    App.units.forEach(function (u, ui) {
      html += '<fieldset class="b-unit"><legend class="sr-only">' + esc(unitFull(u)) + '</legend>' +
        '<label class="b-unit-head"><input type="checkbox" class="b-unit-cb" data-u="' + ui + '"><span class="b-unit-name"><span class="eyebrow">' + esc(u.key) + '</span>' + esc(u.name || '') + '</span><span class="b-count">' + u.qids.length + '</span></label>' +
        '<div class="b-ch-list">' + u.chapters.map(function (ch) {
          return '<label class="b-ch"><input type="checkbox" name="ch" value="' + esc(ch.n) + '" data-u="' + ui + '"' + (b.chs.has(ch.n) ? ' checked' : '') + (ch.qids.length ? '' : ' disabled') + '>' +
            '<span class="b-ch-n">' + esc(ch.n) + '</span><span class="b-ch-t">' + esc(ch.title) + '</span><span class="b-count">' + ch.qids.length + '</span></label>';
        }).join('') + '</div></fieldset>';
    });
    html += '</section>';
    html += '<aside class="card b-side" aria-labelledby="bCfgTitle"><h2 id="bCfgTitle"><span class="step">2</span>Settings</h2>' +
      '<fieldset class="field"><legend>Questions from</legend><div class="seg seg-3">' +
        segRadio('bPool', 'all', 'All', b.pool) + segRadio('bPool', 'new', 'Unseen', b.pool) + segRadio('bPool', 'wrong', 'Mistakes', b.pool) +
      '</div><p class="hint" id="bAvail"></p></fieldset>' +
      '<div class="field"><label for="bCount">Number of questions</label><div class="range-row">' +
        '<input type="range" id="bCount" min="1" max="1" value="1" aria-describedby="bAvail"><input type="number" id="bCountNum" min="1" max="1" value="1" inputmode="numeric" aria-label="Number of questions"></div></div>' +
      '<fieldset class="field"><legend>Mode</legend><div class="mode-cards">' +
        modeCard('bMode', 'exam', b.mode) + modeCard('bMode', 'practice', b.mode) + '</div></fieldset>' +
      '<div class="field"><div class="switch-row"><label for="bTimer">Timer</label><input type="checkbox" class="switch" id="bTimer"' + (b.timer ? ' checked' : '') + '></div>' +
        '<div class="min-row" id="bMinRow"><input type="number" id="bMin" min="1" max="600" inputmode="numeric" aria-label="Minutes"><span>minutes</span><button type="button" class="btn btn-ghost btn-sm" data-act="b-auto-min">Auto</button></div></div>' +
      '<div class="b-summary" id="bSummary" aria-live="polite"></div>' +
      '<button type="button" class="btn btn-primary btn-block btn-lg" data-act="b-start" id="bStart">' + icon('play') + 'Start test</button>' +
    '</aside></form></div>';
    main.innerHTML = html;

    var form = $('#builder');
    form.addEventListener('change', function (e) {
      var el = e.target;
      if (el.classList.contains('b-unit-cb')) {
        $$('input[name="ch"][data-u="' + el.getAttribute('data-u') + '"]', form).forEach(function (cb) { if (!cb.disabled) cb.checked = el.checked; });
      }
      if (el.name === 'bMode' && b.timerAuto !== false) {
        $('#bTimer').checked = el.value === 'exam';
      }
      if (el.id === 'bTimer') b.timerAuto = false;
      builderUpdate();
    });
    $('#bCount').addEventListener('input', function () { b.count = Number(this.value); $('#bCountNum').value = this.value; builderUpdate(); });
    $('#bCountNum').addEventListener('input', function () {
      var v = parseInt(this.value, 10);
      if (isFinite(v)) { b.count = v; builderUpdate(true); }
    });
    $('#bCountNum').addEventListener('blur', function () { builderUpdate(); });
    $('#bMin').addEventListener('input', function () {
      var v = parseInt(this.value, 10);
      b.minutes = isFinite(v) && v > 0 ? Math.min(600, v) : null;
      builderUpdate(true);
    });
    form.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    builderUpdate();
  };
  function segRadio(name, value, label, cur) {
    return '<label class="seg-opt"><input type="radio" name="' + name + '" value="' + value + '"' + (value === cur ? ' checked' : '') + '><span>' + label + '</span></label>';
  }
  function modeCard(name, value, cur) {
    var t = value === 'exam'
      ? ['Exam', 'CBT style: timer, palette, review at the end']
      : ['Practice', 'See the answer, explanation and trick instantly'];
    return '<label class="mode-card"><input type="radio" name="' + name + '" value="' + value + '"' + (value === cur ? ' checked' : '') + '>' +
      '<span class="mc-body"><span class="mc-title">' + icon(value === 'exam' ? 'clock' : 'bulb') + t[0] + '</span><span class="mc-text">' + t[1] + '</span></span></label>';
  }
  function builderPool() {
    var b = App.builder, ids = [];
    App.chapters.forEach(function (ch) { if (b.chs.has(ch.n)) ids = ids.concat(ch.qids); });
    if (b.pool === 'new') ids = ids.filter(function (id) { return !App.progress.q[id]; });
    else if (b.pool === 'wrong') ids = ids.filter(function (id) { return App.mistakes[id] != null; });
    return ids;
  }
  /** Read the form, keep counts in range and refresh the summary. typing=true leaves the number box alone. */
  function builderUpdate(typing) {
    var b = App.builder, form = $('#builder');
    if (!form) return;
    b.chs = new Set($$('input[name="ch"]:checked', form).map(function (cb) { return Number(cb.value); }));
    var pr = $('input[name="bPool"]:checked', form); b.pool = pr ? pr.value : 'all';
    var mr = $('input[name="bMode"]:checked', form); b.mode = mr ? mr.value : 'exam';
    b.timer = $('#bTimer').checked;
    $$('.b-unit-cb', form).forEach(function (ucb) {
      var cbs = $$('input[name="ch"][data-u="' + ucb.getAttribute('data-u') + '"]:not(:disabled)', form);
      var on = cbs.filter(function (c) { return c.checked; }).length;
      ucb.checked = !!cbs.length && on === cbs.length;
      ucb.indeterminate = on > 0 && on < cbs.length;
    });
    var avail = builderPool().length;
    var range = $('#bCount'), num = $('#bCountNum');
    var max = Math.max(1, avail);
    range.max = num.max = max;
    var count = avail ? clamp(Math.round(b.count) || 1, 1, avail) : 0;
    if (avail) b.count = count;
    range.value = count || 1;
    range.disabled = num.disabled = !avail;
    if (!typing) num.value = count || 0;
    var mins = b.minutes || minutesFor(count || 1);
    var minEl = $('#bMin');
    if (document.activeElement !== minEl) minEl.value = mins;
    $('#bMinRow').hidden = !b.timer;
    var poolName = b.pool === 'new' ? 'unseen ' : b.pool === 'wrong' ? 'mistake ' : '';
    $('#bAvail').textContent = avail + ' ' + poolName + 'question' + (avail === 1 ? '' : 's') + ' available from ' + b.chs.size + ' chapter' + (b.chs.size === 1 ? '' : 's') + '.';
    $('#bSummary').innerHTML = avail
      ? '<strong>' + count + '</strong> questions · ' + (b.timer ? '<strong>' + mins + '</strong> min' : 'no timer') + ' · max <strong>' + count * MARK_RIGHT + '</strong> marks · ' + (b.mode === 'exam' ? 'Exam' : 'Practice') + ' mode'
      : (b.chs.size ? 'No questions match these settings.' : 'Select at least one chapter.');
    $('#bStart').disabled = !avail;
  }
  function builderStart() {
    builderUpdate();
    var b = App.builder, pool = builderPool();
    if (!pool.length) return;
    var count = clamp(b.count, 1, pool.length);
    var qids = count < pool.length ? sample(pool, count) : pool.slice();
    qids = App.settings.shuffle ? shuffle(qids) : naturalOrder(qids);
    var name = b.chs.size === 1 ? 'Custom · Chapter ' + Array.from(b.chs)[0] : 'Custom test · ' + b.chs.size + ' chapters';
    if (b.pool === 'wrong') name = 'Custom · Mistakes';
    ensureNoActive().then(function (ok) {
      if (ok) startTest({ name: name, kind: 'custom', ref: null, qids: qids }, b.mode, b.timer, b.minutes || minutesFor(qids.length));
    });
  }

  /* ---------- Bookmarks & Mistakes ---------- */
  VIEWS.bookmarks = function (main) { questionListView(main, 'bookmarks'); };
  VIEWS.mistakes = function (main) { questionListView(main, 'mistakes'); };
  function questionListView(main, which) {
    var isBm = which === 'bookmarks';
    var ids = isBm ? bookmarkIds() : mistakeIds();
    var right = ids.length
      ? '<button type="button" class="btn btn-primary" data-act="' + (isBm ? 'start-bookmarks' : 'start-mistakes') + '">' + icon('play') + 'Practise ' + ids.length + '</button>' +
        (isBm ? '' : '<button type="button" class="btn btn-ghost" data-act="mistakes-clear">' + icon('trash') + 'Clear all</button>')
      : '';
    var html = '<div class="wrap">' + pageHead(isBm ? 'Saved for revision' : 'Learn from errors', isBm ? 'Bookmarks' : 'Mistakes',
      isBm ? 'Questions you starred. Star any question during or after a test.'
        : 'Every question you answered wrong lands here, and leaves once you answer it right.', right);
    if (!ids.length) {
      html += isBm
        ? emptyState('star', 'No bookmarks yet', 'Tap the star on any question in a test or result to save it here.', '<a class="btn btn-primary" href="#/chapters">Browse chapters</a>')
        : emptyState('check', 'No mistakes to fix', 'Questions you answer wrong will appear here so you can practise them again.', '<button type="button" class="btn btn-primary" data-act="start-preset" data-kind="quick">Take a Quick Drill</button>');
      main.innerHTML = html + '</div>';
      return;
    }
    var chs = [];
    ids.forEach(function (id) { var n = App.q.get(id).n; if (chs.indexOf(n) < 0) chs.push(n); });
    chs.sort(function (a, b) { return a - b; });
    html += '<div class="list-tools"><label class="select"><span class="sr-only">Filter by chapter</span><select id="qlFilter"><option value="">All chapters (' + ids.length + ')</option>' +
      chs.map(function (n) {
        var ch = App.chapterByN.get(n), k = ids.filter(function (id) { return App.q.get(id).n === n; }).length;
        return '<option value="' + esc(n) + '">Ch ' + esc(n) + ' · ' + esc(ch ? ch.title : '') + ' (' + k + ')</option>';
      }).join('') + '</select></label></div>';
    html += '<div class="q-list" id="qList">' + ids.map(function (id) { return listCard(id, which); }).join('') + '</div></div>';
    main.innerHTML = html;
    $('#qlFilter').addEventListener('change', function () {
      var v = this.value;
      $$('.qcard', main).forEach(function (c) { c.hidden = !!v && c.getAttribute('data-n') !== v; });
    });
  }
  function listCard(id, which) {
    var q = App.q.get(id), st = App.progress.q[id];
    var stats = st ? 'Attempted ' + st[0] + '× · ' + st[1] + ' correct' : 'Not attempted yet';
    return '<article class="qcard card" data-n="' + esc(q.n) + '" data-qid="' + esc(id) + '">' +
      '<div class="qcard-meta">' + chapterChip(q) + '<span class="muted small">' + stats + '</span><span class="spacer"></span>' +
        (which === 'mistakes' ? '<button type="button" class="icon-btn" data-act="mistake-remove" data-qid="' + esc(id) + '" aria-label="Remove from mistakes">' + icon('x') + '</button>' : '') +
        starBtn(id) + '</div>' +
      '<div class="q-text">' + qTextHTML(q.q) + '</div>' +
      '<details class="reveal"><summary>Show answer & explanation</summary>' + optionsReviewHTML(q, -1) + explainHTML(q) + '</details>' +
    '</article>';
  }

  /* ---------- History ---------- */
  VIEWS.history = function (main) {
    var html = '<div class="wrap">' + pageHead('Your attempts', 'History', 'Your last ' + HISTORY_LIMIT + ' tests are kept on this device. Open one to review every question.',
      App.history.length ? '<button type="button" class="btn btn-ghost" data-act="history-clear">' + icon('trash') + 'Clear history</button>' : '');
    html += App.history.length
      ? '<div class="h-list">' + App.history.map(historyRow).join('') + '</div>'
      : emptyState('history', 'No attempts yet', 'Finished tests appear here with their score and a full review.', '<button type="button" class="btn btn-primary" data-act="start-preset" data-kind="quick">Take a Quick Drill</button>');
    main.innerHTML = html + '</div>';
  };

  /* ---------- Result ---------- */
  VIEWS.result = function (main, id) {
    var rec = App.history.filter(function (r) { return r.id === id; })[0];
    if (!rec) {
      main.innerHTML = '<div class="wrap">' + emptyState('info', 'Result not found', 'This result is no longer stored on this device. Only the last ' + HISTORY_LIMIT + ' attempts are kept.', '<a class="btn btn-primary" href="#/history">Go to history</a>') + '</div>';
      return;
    }
    var s = rec.sum;
    var items = rec.qids.map(function (qid, i) {
      var q = App.q.get(qid), a = rec.answers[i];
      var status = !q ? 'gone' : a < 0 ? 'skipped' : a === q.a ? 'correct' : 'wrong';
      return { i: i, qid: qid, q: q, a: a, marked: !!rec.marked[i], status: status };
    });
    var wrongIds = items.filter(function (x) { return x.status === 'wrong'; }).map(function (x) { return x.qid; });
    var ringPct = clamp(s.pct, 0, 100);
    var C = 2 * Math.PI * 52;
    var html = '<div class="wrap">' + pageHead(esc(fmtDate(rec.date)) + ' · ' + (rec.mode === 'exam' ? 'Exam mode' : 'Practice mode'), esc(rec.name),
      rec.timedOut ? 'Time ran out, so the test was submitted automatically.' : '', '');

    html += '<section class="card result-hero">' +
      '<div class="ring score-' + scoreClass(s.pct) + '">' +
        '<svg viewBox="0 0 120 120" role="img" aria-label="Score ' + fmtNum(s.net) + ' out of ' + s.max + ', ' + Math.round(s.pct) + ' percent">' +
          '<circle class="ring-track" cx="60" cy="60" r="52"/>' +
          '<circle class="ring-val" cx="60" cy="60" r="52" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + C.toFixed(2) + '" data-offset="' + (C * (1 - ringPct / 100)).toFixed(2) + '"/>' +
        '</svg>' +
        '<div class="ring-center"><span class="ring-score">' + fmtNum(s.net) + '</span><span class="ring-max">of ' + s.max + '</span><span class="ring-pct">' + fmtNum(s.pct) + '%</span></div>' +
      '</div>' +
      '<div class="result-stats">' +
        '<div class="rs rs-ok"><span class="rs-val">' + s.correct + '</span><span class="rs-label">Correct <em>+' + fmtNum(s.correct * MARK_RIGHT) + '</em></span></div>' +
        '<div class="rs rs-bad"><span class="rs-val">' + s.wrong + '</span><span class="rs-label">Wrong <em>−' + fmtNum(s.wrong * MARK_WRONG) + '</em></span></div>' +
        '<div class="rs rs-skip"><span class="rs-val">' + s.skipped + '</span><span class="rs-label">Skipped <em>0</em></span></div>' +
        '<div class="rs"><span class="rs-val">' + fmtPct(s.accuracy) + '</span><span class="rs-label">Accuracy</span></div>' +
        '<div class="rs"><span class="rs-val">' + fmtDuration(rec.timeTaken) + '</span><span class="rs-label">Time taken' + (rec.limit ? ' <em>of ' + fmtDuration(rec.limit) + '</em>' : '') + '</span></div>' +
        '<div class="rs"><span class="rs-val">' + s.total + '</span><span class="rs-label">Questions</span></div>' +
        '<div class="rs-bar">' + bar3(s.correct, s.wrong, s.skipped) + '<p class="muted small">Marking: +' + MARK_RIGHT + ' correct, −' + MARK_WRONG + ' wrong, 0 skipped. Net score ' + fmtNum(s.net) + ' of ' + s.max + '.</p></div>' +
      '</div>' +
      '<div class="result-actions">' +
        '<button type="button" class="btn btn-primary" data-act="retry-wrong" data-id="' + esc(rec.id) + '"' + (wrongIds.length ? '' : ' disabled') + '>' + icon('retry') + 'Retry wrong questions' + (wrongIds.length ? ' (' + wrongIds.length + ')' : '') + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="retake" data-id="' + esc(rec.id) + '">' + icon('play') + 'Retake test</button>' +
        '<a class="btn btn-ghost" href="#/home">' + icon('home') + 'Home</a>' +
      '</div>' +
    '</section>';

    // Breakdown when the test spans more than one chapter
    var byCh = {}, byUnit = {}, chOrder = [], unitOrder = [];
    items.forEach(function (it) {
      if (!it.q) return;
      var ch = App.chapterByN.get(it.q.n);
      var uk = ch ? ch.unitKey : 'Other';
      if (!byCh[it.q.n]) { byCh[it.q.n] = { label: 'Ch ' + it.q.n + ' · ' + (ch ? ch.title : ''), c: 0, w: 0, s: 0 }; chOrder.push(it.q.n); }
      if (!byUnit[uk]) {
        var u = App.units.filter(function (x) { return x.key === uk; })[0];
        byUnit[uk] = { label: u ? unitFull(u) : uk, c: 0, w: 0, s: 0 }; unitOrder.push(uk);
      }
      var k = it.status === 'correct' ? 'c' : it.status === 'wrong' ? 'w' : 's';
      byCh[it.q.n][k]++; byUnit[uk][k]++;
    });
    if (chOrder.length > 1) {
      chOrder.sort(function (a, b) { return a - b; });
      var unitsSorted = App.units.map(function (u) { return u.key; }).filter(function (k) { return byUnit[k]; });
      html += '<section class="section" aria-labelledby="bdTitle"><div class="section-head"><h2 id="bdTitle">Section-wise analysis</h2></div><div class="card breakdown">' +
        (unitsSorted.length > 1 ? '<h3 class="bd-h">By ' + esc(UW().toLowerCase()) + '</h3>' + unitsSorted.map(function (k) { return bdRow(byUnit[k]); }).join('') : '') +
        '<details class="bd-more"' + (unitsSorted.length > 1 ? '' : ' open') + '><summary>By chapter (' + chOrder.length + ')</summary>' + chOrder.map(function (n) { return bdRow(byCh[n]); }).join('') + '</details>' +
      '</div></section>';
    }

    // Review list
    var counts = { all: items.length, correct: 0, wrong: 0, skipped: 0, marked: 0 };
    items.forEach(function (it) { if (counts[it.status] != null) counts[it.status]++; if (it.marked) counts.marked++; });
    html += '<section class="section" aria-labelledby="rvTitle"><div class="section-head"><h2 id="rvTitle">Review answers</h2></div>' +
      '<div class="filters" role="group" aria-label="Filter questions">' +
        [['all', 'All'], ['correct', 'Correct'], ['wrong', 'Wrong'], ['skipped', 'Skipped'], ['marked', 'Marked']].map(function (f, i) {
          return '<button type="button" class="filter f-' + f[0] + '" data-act="r-filter" data-f="' + f[0] + '" aria-pressed="' + (i === 0) + '">' + f[1] + ' <span class="f-count">' + counts[f[0]] + '</span></button>';
        }).join('') + '</div>' +
      '<div class="q-list" id="rvList"></div></section></div>';
    main.innerHTML = html;

    var list = $('#rvList');
    function show(f) {
      var subset = items.filter(function (it) { return f === 'all' || (f === 'marked' ? it.marked : it.status === f); });
      list.innerHTML = subset.length ? subset.map(reviewCard).join('')
        : '<p class="muted center pad">No questions in this group.</p>';
    }
    show('all');
    App.resultFilter = function (f, btn) {
      $$('.filter', main).forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
      show(f);
    };
    // Animate the ring after paint
    var rv = $('.ring-val', main);
    var off = rv.getAttribute('data-offset');
    if (reduceMotion.matches) rv.setAttribute('stroke-dashoffset', off);
    else requestAnimationFrame(function () { requestAnimationFrame(function () { rv.style.strokeDashoffset = off; }); });
  };
  function bdRow(r) {
    var att = r.c + r.w, net = r.c * MARK_RIGHT - r.w * MARK_WRONG;
    return '<div class="bd-row"><div class="bd-label">' + esc(r.label) + '</div>' + bar3(r.c, r.w, r.s) +
      '<div class="bd-nums"><span title="Correct / total">' + r.c + '/' + (att + r.s) + '</span><span>' + (att ? fmtPct(r.c / att * 100) : '—') + ' acc.</span><span class="bd-net' + (net < 0 ? ' neg' : '') + '">' + fmtNum(net) + '</span></div></div>';
  }
  function reviewCard(it) {
    if (!it.q) return '<article class="qcard card"><p class="muted">Question ' + (it.i + 1) + ' is no longer in the question bank.</p></article>';
    var badge = { correct: ['ok', 'Correct · +' + MARK_RIGHT], wrong: ['bad', 'Wrong · −' + MARK_WRONG], skipped: ['skip', 'Skipped · 0'] }[it.status];
    return '<article class="qcard card rv-' + it.status + '">' +
      '<div class="qcard-meta"><span class="q-no">Q' + (it.i + 1) + '</span><span class="badge badge-' + badge[0] + '">' + badge[1] + '</span>' +
        (it.marked ? '<span class="badge badge-mark">' + icon('flag') + 'Marked</span>' : '') + chapterChip(it.q) + '<span class="spacer"></span>' + starBtn(it.qid) + '</div>' +
      '<div class="q-text">' + qTextHTML(it.q.q) + '</div>' +
      optionsReviewHTML(it.q, it.a) + explainHTML(it.q) +
    '</article>';
  }

  /* ---------- Settings ---------- */
  VIEWS.settings = function (main) {
    var s = App.settings;
    var html = '<div class="wrap narrow" id="settingsView">' + pageHead('Preferences', 'Settings', 'Everything is stored only in this browser.');
    html += '<section class="card set-card"><h2>Appearance</h2>' +
      '<fieldset class="set-row"><legend>Theme</legend><div class="seg seg-3">' + segRadio('sTheme', 'auto', 'Auto', s.theme) + segRadio('sTheme', 'light', 'Light', s.theme) + segRadio('sTheme', 'dark', 'Dark', s.theme) + '</div></fieldset>' +
      '<fieldset class="set-row"><legend>Text size</legend><div class="seg seg-3">' + segRadio('sFont', 's', 'Small', s.fontSize) + segRadio('sFont', 'm', 'Medium', s.fontSize) + segRadio('sFont', 'l', 'Large', s.fontSize) + '</div></fieldset>' +
    '</section>' +
    '<section class="card set-card"><h2>Tests</h2>' +
      '<div class="set-row switch-row"><label for="sShuffle">Shuffle question order<span class="hint">Applies to chapter, unit, custom, bookmark and mistake tests. Mocks are always mixed.</span></label><input type="checkbox" class="switch" id="sShuffle"' + (s.shuffle ? ' checked' : '') + '></div>' +
    '</section>' +
    '<section class="card set-card"><h2>Your data</h2>' +
      '<p class="muted small">Move progress, bookmarks, mistakes and history to another device with a JSON file.</p>' +
      '<div class="btn-row wrap-row">' +
        '<button type="button" class="btn btn-ghost" data-act="export">' + icon('download') + 'Export progress</button>' +
        '<label class="btn btn-ghost file-btn">' + icon('upload') + 'Import progress<input type="file" id="importFile" accept="application/json,.json" class="sr-only"></label>' +
        '<button type="button" class="btn btn-danger" data-act="reset">' + icon('trash') + 'Reset progress</button>' +
      '</div>' + (App.store.persistent ? '' : '<p class="warn-note">Storage is blocked in this browser, so progress lasts only until you close the tab.</p>') +
    '</section>' +
    '<section class="card set-card"><h2>Keyboard shortcuts</h2>' + shortcutsHTML() + '</section></div>';
    main.innerHTML = html;

    $('#settingsView').addEventListener('change', function (e) {
      var el = e.target;
      if (el.name === 'sTheme') { App.settings.theme = el.value; applyTheme(); save('settings'); }
      else if (el.name === 'sFont') { App.settings.fontSize = el.value; applyFont(); save('settings'); }
      else if (el.id === 'sShuffle') { App.settings.shuffle = el.checked; save('settings'); toast(el.checked ? 'Question order will be shuffled.' : 'Questions will follow book order.'); }
      else if (el.id === 'importFile' && el.files && el.files[0]) { importFile(el.files[0]); el.value = ''; }
    });
  };
  function shortcutsHTML() {
    var rows = [
      ['1 – 4  or  A – D', 'Choose an option'],
      ['N  or  →', 'Next question'],
      ['P  or  ←', 'Previous question'],
      ['M', 'Mark / unmark for review'],
      ['Shift + B  or  S', 'Bookmark the question'],
      ['?', 'Show these shortcuts'],
      ['Esc', 'Close the palette or a dialog']
    ];
    return '<dl class="kbd-list">' + rows.map(function (r) {
      return '<div><dt>' + r[0].split(/\s{2}/).map(function (p) { return /^(or)$/.test(p.trim()) ? '<span class="muted">or</span>' : '<kbd>' + esc(p.trim()) + '</kbd>'; }).join(' ') + '</dt><dd>' + r[1] + '</dd></div>';
    }).join('') + '</dl>';
  }

  /* ---------- About ---------- */
  VIEWS.about = function (main) {
    main.innerHTML = '<div class="wrap narrow">' + pageHead('About', BOOK_META.short + ' · ' + SITE_NAME, '') +
      '<section class="card prose">' +
        '<p>' + esc(BOOK_META.note || 'Original UPSC-style practice questions, organised chapter-wise.') + '</p>' +
        '<p><a href="./">See all books on ' + SITE_NAME + '</a></p>' +
        '<h2>What you get</h2><ul>' +
          '<li>' + App.chapters.length + ' chapters and ' + App.totalQ + ' questions in the style of the UPSC Civil Services Preliminary Examination: multi-statement, pairs, chronology, Statement-I / Statement-II and direct questions.</li>' +
          '<li>An explanation for every question, and a memory trick for most.</li>' +
          '<li>Chapter tests, ' + esc(UW().toLowerCase()) + ' tests, a 100-question Full Mock, a 50-question Mini Mock, a 20-question Quick Drill and a custom test builder.</li></ul>' +
        '<h2>Two ways to take a test</h2><ul>' +
          '<li><strong>Exam mode</strong> works like the computer-based test: a countdown, a question palette, mark for review, clear response and a final submit. It submits by itself when the time runs out.</li>' +
          '<li><strong>Practice mode</strong> shows the answer, explanation and trick the moment you choose an option. It is still scored.</li></ul>' +
        '<h2>Marking</h2><p>+2 for a correct answer, −0.66 for a wrong one (one third of the marks), 0 for a question left blank. Guess only when you can rule out at least two options.</p>' +
        '<h2>Your data</h2><p>Progress, bookmarks, mistakes and the last ' + HISTORY_LIMIT + ' results stay in this browser only. Use Settings to export them to a file or move them to another device.</p>' +
      '</section></div>';
  };

  /* ---------- Starting tests ---------- */
  function orderIds(qids) { return App.settings.shuffle ? shuffle(qids) : naturalOrder(qids); }

  function specChapter(n) {
    var ch = App.chapterByN.get(Number(n));
    if (!ch) return null;
    return { name: 'Chapter ' + ch.n + ' · ' + ch.title, kind: 'chapter', ref: ch.n, qids: orderIds(ch.qids), minutes: minutesFor(ch.qids.length), mode: 'exam' };
  }
  function specUnit(ui) {
    var u = App.units[Number(ui)];
    if (!u) return null;
    var ids = u.qids.length > UNIT_TEST_MAX ? sample(u.qids, UNIT_TEST_MAX) : u.qids.slice();
    return { name: UW() + ' test · ' + unitFull(u), kind: 'unit', ref: u.key, qids: orderIds(ids), minutes: minutesFor(ids.length), mode: 'exam' };
  }
  function specPreset(kind) {
    var p = PRESETS[kind];
    if (!p) return null;
    var groups = App.chapters.map(function (c) { return c.qids; });
    var ids = sampleProportional(groups, p.n);
    var minutes = ids.length < p.n ? minutesFor(ids.length) : p.min;
    return { name: p.name, kind: kind, ref: null, qids: ids, minutes: minutes, mode: 'exam' };
  }
  function specList(which) {
    var ids = which === 'bookmarks' ? bookmarkIds() : mistakeIds();
    return { name: which === 'bookmarks' ? 'Bookmarks practice' : 'Mistakes practice', kind: which, ref: null, qids: orderIds(ids), minutes: minutesFor(ids.length), mode: 'practice' };
  }

  /** If a test is running, ask whether to resume it or discard it. Resolves true when it is safe to start a new one. */
  function ensureNoActive() {
    if (!App.active) return Promise.resolve(true);
    return modal({
      title: 'You have an unfinished test',
      body: '<p><strong>' + esc(App.active.name) + '</strong> is still in progress. Starting a new test will discard it.</p>',
      actions: [{ label: 'Discard and continue', value: 'discard', kind: 'danger' }, { label: 'Resume it', value: 'resume', kind: 'primary', autofocus: true }]
    }).then(function (r) {
      if (r.value === 'resume') { go('#/test'); return false; }
      if (r.value === 'discard') { App.active = null; save('active'); return true; }
      return false;
    });
  }

  /** The pre-test sheet: instructions, mode and timer. */
  function openStartSheet(spec) {
    if (!spec || !spec.qids.length) { toast('There are no questions for this test yet.'); return; }
    ensureNoActive().then(function (ok) {
      if (!ok) return;
      var n = spec.qids.length;
      var body = '<p class="sheet-name">' + esc(spec.name) + '</p>' +
        '<ul class="sheet-facts"><li>' + icon('file') + '<span><strong>' + n + '</strong> questions</span></li>' +
          '<li>' + icon('clock') + '<span><strong>' + spec.minutes + '</strong> minutes</span></li>' +
          '<li>' + icon('target') + '<span>Max <strong>' + n * MARK_RIGHT + '</strong> marks · +2 / −0.66</span></li></ul>' +
        '<fieldset class="field"><legend>Mode</legend><div class="mode-cards">' + modeCard('sMode', 'exam', spec.mode) + modeCard('sMode', 'practice', spec.mode) + '</div></fieldset>' +
        '<div class="field switch-row"><label for="sTimer">Timer<span class="hint" id="sTimerHint"></span></label><input type="checkbox" class="switch" id="sTimer"' + (spec.mode === 'exam' ? ' checked' : '') + '></div>';
      modal({
        title: 'Ready to start?', body: body, size: 'md',
        actions: [{ label: 'Cancel', value: 'cancel' }, { label: icon('play') + 'Start test', value: 'start', kind: 'primary', autofocus: true }],
        collect: function (dlg) {
          var m = $('input[name="sMode"]:checked', dlg);
          return { mode: m ? m.value : 'exam', timed: $('#sTimer', dlg).checked };
        },
        onOpen: function (dlg) {
          var hint = function () {
            $('#sTimerHint', dlg).textContent = $('#sTimer', dlg).checked
              ? 'Counts down from ' + spec.minutes + ' min and submits at zero.' : 'Off: a stopwatch shows the time you take.';
          };
          var touched = false;
          dlg.querySelector('.modal-body').addEventListener('change', function (e) {
            if (e.target.id === 'sTimer') touched = true;
            if (e.target.name === 'sMode' && !touched) $('#sTimer', dlg).checked = e.target.value === 'exam';
            hint();
          });
          hint();
        }
      }).then(function (r) {
        if (r.value === 'start' && r.data) startTest(spec, r.data.mode, r.data.timed, spec.minutes);
      });
    });
  }

  function startTest(spec, mode, timed, minutes) {
    App.active = newTest(spec, mode, timed, minutes);
    save('active');
    go('#/test');
  }

  /* ==================================================================
   * 7. Test engine view
   * ================================================================== */
  var TV = { running: false, base: 0, segStart: 0, timer: 0, lastSave: 0, lastShown: '', warned5: false, warned1: false, paletteOpen: false, submitting: false };

  function elapsedNow() {
    var t = App.active;
    if (!t) return 0;
    return TV.running ? TV.base + (performance.now() - TV.segStart) / 1000 : t.elapsed;
  }
  function saveActive() {
    if (!App.active) return;
    App.active.elapsed = elapsedNow();
    save('active');
  }

  VIEWS.test = function (main) {
    var t = App.active;
    var practice = t.mode === 'practice';
    main.innerHTML =
      '<div class="test-shell' + (practice ? ' is-practice' : ' is-exam') + '" id="testShell">' +
        '<header class="test-bar"><div class="test-bar-inner">' +
          '<button type="button" class="icon-btn" data-act="t-exit" aria-label="Leave test">' + icon('exit') + '</button>' +
          '<div class="tb-title"><span class="tb-name">' + esc(t.name) + '</span><span class="tb-sub">' + (practice ? 'Practice mode' : 'Exam mode') + ' · <span id="tbPos"></span></span></div>' +
          '<div class="timer" id="timer" role="timer" aria-label="' + (t.timed ? 'Time remaining' : 'Time elapsed') + '">' + icon('clock') + '<span id="timerText">--:--</span></div>' +
          '<button type="button" class="icon-btn hide-sm" data-act="t-help" aria-label="Keyboard shortcuts">' + icon('keyboard') + '</button>' +
          '<button type="button" class="btn btn-ghost btn-sm pal-toggle" data-act="t-palette" aria-controls="palette" aria-expanded="false" aria-label="Question palette">' + icon('grid') + '<span id="palToggleTxt"></span></button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-act="t-submit">Submit</button>' +
        '</div><div class="test-progress"><span id="testProg"></span></div></header>' +
        '<div class="test-body">' +
          '<section class="q-pane" id="qPane" aria-label="Question"></section>' +
          '<div class="pal-backdrop" data-act="t-palette-close"></div>' +
          '<aside class="palette" id="palette" aria-label="Question palette">' +
            '<div class="pal-head"><h2>Question palette</h2><button type="button" class="icon-btn pal-close" data-act="t-palette-close" aria-label="Close palette">' + icon('x') + '</button></div>' +
            '<div class="pal-legend" id="palLegend"></div>' +
            '<div class="pal-grid" id="palGrid" role="group" aria-label="Jump to question"></div>' +
            '<button type="button" class="btn btn-primary btn-block" data-act="t-submit">Submit test</button>' +
          '</aside>' +
        '</div>' +
        '<nav class="test-actions" aria-label="Question actions"><div class="ta-inner" id="taInner"></div></nav>' +
      '</div>';

    TV.running = true;
    TV.base = t.elapsed;
    TV.segStart = performance.now();
    TV.lastSave = Date.now();
    TV.lastShown = '';
    TV.submitting = false;
    TV.warned5 = t.timed && t.limit - t.elapsed < 300;
    TV.warned1 = t.timed && t.limit - t.elapsed < 60;
    TV.paletteOpen = false;
    t.visited[t.cur] = 1;

    renderActions();
    renderPalette();
    renderQuestion(false);
    tick();
    if (!App.active) return; // the time ran out while away and tick() submitted it
    TV.timer = window.setInterval(tick, 500);
    document.addEventListener('keydown', onTestKey);
    if (!App.seenShortcutHint && deskMQ.matches) {
      App.seenShortcutHint = true;
      toast('Tip: press ? for keyboard shortcuts.');
    }

    App.cleanup = function () {
      window.clearInterval(TV.timer);
      if (App.active) { App.active.elapsed = elapsedNow(); save('active'); }
      TV.running = false;
      document.removeEventListener('keydown', onTestKey);
      document.body.classList.remove('pal-open');
    };
  };

  function tick() {
    var t = App.active;
    if (!t || !TV.running) return;
    var el = elapsedNow();
    var txt, timerEl = $('#timer');
    if (!timerEl) return;
    if (t.timed) {
      var rem = t.limit - el;
      if (rem <= 0) { $('#timerText').textContent = '00:00'; submitTest(true); return; }
      txt = fmtClock(rem);
      timerEl.classList.toggle('warn', rem < 300 && rem >= 60);
      timerEl.classList.toggle('danger', rem < 60);
      if (rem < 300 && !TV.warned5) { TV.warned5 = true; announce('5 minutes left'); toast('5 minutes left.', 'warn'); }
      if (rem < 60 && !TV.warned1) { TV.warned1 = true; announce('1 minute left'); toast('1 minute left.', 'danger'); }
    } else {
      txt = fmtClock(el);
    }
    if (txt !== TV.lastShown) { $('#timerText').textContent = txt; TV.lastShown = txt; }
    if (Date.now() - TV.lastSave > 5000) { TV.lastSave = Date.now(); saveActive(); }
  }

  /** Bottom action bar. Exam: Prev, Mark & Next, Clear, Save & Next. Practice: Prev, Mark, Next. */
  function renderActions() {
    var t = App.active, practice = t.mode === 'practice';
    $('#taInner').innerHTML =
      '<button type="button" class="btn btn-ghost ta-prev" data-act="t-prev" aria-label="Previous question">' + icon('left') + '<span class="lbl">Previous</span></button>' +
      '<button type="button" class="btn btn-ghost ta-mark" data-act="t-mark" id="taMark">' + icon('flag') + '<span class="lbl" id="taMarkLbl"></span></button>' +
      (practice ? '' : '<button type="button" class="btn btn-ghost ta-clear" data-act="t-clear" id="taClear">' + icon('eraser') + '<span class="lbl">Clear</span></button>') +
      '<button type="button" class="btn btn-primary ta-next" data-act="t-next" id="taNext"><span id="taNextLbl"></span>' + icon('right') + '</button>';
  }

  function renderQuestion(moveFocus) {
    var t = App.active, i = t.cur, n = t.qids.length;
    var q = App.q.get(t.qids[i]);
    var practice = t.mode === 'practice';
    var chosen = t.answers[i];
    var revealed = practice && chosen >= 0;
    var pane = $('#qPane');
    var opts = q.o.map(function (o, k) {
      var cls = 'opt';
      var tag = '';
      if (chosen === k) cls += ' is-chosen';
      if (revealed) {
        if (k === q.a) { cls += ' is-correct'; tag = '<span class="opt-mark ok">' + icon('check') + '</span>'; }
        else if (chosen === k) { cls += ' is-wrong'; tag = '<span class="opt-mark bad">' + icon('x') + '</span>'; }
        else cls += ' is-dim';
      }
      return '<button type="button" class="' + cls + '" data-act="t-choose" data-k="' + k + '" aria-pressed="' + (chosen === k) + '"' + (revealed ? ' aria-disabled="true"' : '') + '>' +
        '<span class="opt-key" aria-hidden="true">' + LETTERS[k] + '</span><span class="opt-text"><span class="sr-only">Option ' + LETTERS[k] + ': </span>' + esc(o) + '</span>' + tag + '</button>';
    }).join('');
    var fb = '';
    if (revealed) {
      var right = chosen === q.a;
      fb = '<div class="feedback ' + (right ? 'fb-ok' : 'fb-bad') + '" id="feedback">' +
        '<p class="fb-head">' + icon(right ? 'check' : 'x') + (right ? 'Correct · +' + MARK_RIGHT + ' marks' : 'Not quite · −' + MARK_WRONG + ' · Answer: ' + LETTERS[q.a]) + '</p>' +
        explainHTML(q) + '</div>';
    }
    pane.innerHTML =
      '<div class="q-meta"><h2 class="q-num" id="qHeading" tabindex="-1">Question ' + (i + 1) + '<span> of ' + n + '</span></h2>' + chapterChip(q) +
        (t.marked[i] ? '<span class="badge badge-mark">' + icon('flag') + 'Marked</span>' : '') + '<span class="spacer"></span>' + starBtn(q.id, 't-star') + '</div>' +
      '<div class="q-text" id="qText">' + qTextHTML(q.q) + '</div>' +
      '<div class="opts" role="group" aria-labelledby="qHeading">' + opts + '</div>' + fb +
      (practice && !revealed ? '<p class="hint center">Choose an option to see the answer and explanation.</p>' : '');

    // Header, progress and action bar state
    var c = countStatuses(t), answered = c.ans + c.amr;
    $('#tbPos').textContent = 'Q ' + (i + 1) + '/' + n;
    $('#palToggleTxt').textContent = (i + 1) + '/' + n;
    $('#testProg').style.width = (answered / n * 100) + '%';
    var prev = $('.ta-prev'); prev.disabled = i === 0;
    var markLbl = $('#taMarkLbl'), markBtn = $('#taMark');
    markBtn.setAttribute('aria-pressed', String(!!t.marked[i]));
    markLbl.textContent = t.marked[i] ? 'Unmark' : (practice ? 'Mark' : 'Mark & Next');
    var clr = $('#taClear'); if (clr) clr.disabled = chosen < 0;
    var last = i === n - 1;
    $('#taNextLbl').textContent = practice ? (last ? 'Finish' : 'Next') : (last ? 'Save & Finish' : 'Save & Next');
    if (moveFocus) {
      var ae = document.activeElement;
      var inBar = ae && ae.closest && ae.closest('.test-actions') && !ae.disabled;
      if (!inBar) $('#qHeading').focus({ preventScroll: true });
    }
    announce('Question ' + (i + 1) + ' of ' + n);
  }

  function renderPalette() {
    var t = App.active;
    $('#palGrid').innerHTML = t.qids.map(function (id, i) { return palCell(i); }).join('');
    renderLegend();
  }
  function palCell(i) {
    var t = App.active, st = testCellStatus(t, i, correctOf(t.qids[i]));
    var markDot = t.mode === 'practice' && t.marked[i] && (st === 'ok' || st === 'bad');
    return '<button type="button" class="pal-cell st-' + st + (markDot ? ' has-mark' : '') + (i === t.cur ? ' is-current' : '') + '" data-act="t-goto" data-i="' + i + '"' +
      (i === t.cur ? ' aria-current="step"' : '') + ' aria-label="Question ' + (i + 1) + ', ' + STATUS_LABEL[st] + (markDot ? ', marked' : '') + '">' + (i + 1) + '</button>';
  }
  function updateCell(i) {
    var grid = $('#palGrid');
    if (!grid || !grid.children[i]) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = palCell(i);
    grid.replaceChild(tmp.firstChild, grid.children[i]);
  }
  function renderLegend() {
    var t = App.active, el = $('#palLegend');
    if (!el) return;
    var items;
    if (t.mode === 'practice') {
      var ok = 0, bad = 0, mr = 0, na = 0, nv = 0;
      t.qids.forEach(function (id, i) {
        var st = testCellStatus(t, i, correctOf(id));
        if (st === 'ok') ok++; else if (st === 'bad') bad++; else if (st === 'mr') mr++; else if (st === 'na') na++; else nv++;
      });
      items = [['ok', ok], ['bad', bad], ['na', na], ['nv', nv], ['mr', mr]];
      var net = ok * MARK_RIGHT - bad * MARK_WRONG;
      el.innerHTML = '<p class="pal-score">Score so far <strong>' + fmtNum(net) + '</strong></p>';
    } else {
      var c = countStatuses(t);
      items = [['ans', c.ans], ['na', c.na], ['nv', c.nv], ['mr', c.mr], ['amr', c.amr]];
      el.innerHTML = '';
    }
    el.innerHTML += '<ul class="legend">' + items.map(function (it) {
      return '<li><span class="pal-cell mini st-' + it[0] + '" aria-hidden="true">' + it[1] + '</span><span>' + STATUS_LABEL[it[0]] + '</span></li>';
    }).join('') + '</ul>' + (t.mode === 'exam' ? '<p class="hint">Answered & marked questions are evaluated.</p>' : '');
  }

  function goToQ(i) {
    var t = App.active;
    i = clamp(i, 0, t.qids.length - 1);
    var prev = t.cur;
    t.cur = i;
    t.visited[i] = 1;
    renderQuestion(true);
    updateCell(prev); updateCell(i); renderLegend();
    saveActive();
    if (!deskMQ.matches && TV.paletteOpen) closePalette(false);
    var pane = $('#qPane');
    if (pane && pane.getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }
  function chooseOption(k) {
    var t = App.active, i = t.cur, q = App.q.get(t.qids[i]);
    if (k < 0 || k >= q.o.length) return;
    if (t.mode === 'practice') {
      if (t.answers[i] >= 0) return;          // locked once revealed
      t.answers[i] = k;
      renderQuestion(false);
      var btn = $('.opt[data-k="' + k + '"]');
      if (btn) btn.focus({ preventScroll: true });
      var fb = $('#feedback');
      if (fb && fb.scrollIntoView && !deskMQ.matches) fb.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      announce(k === q.a ? 'Correct.' : 'Wrong. The answer is option ' + LETTERS[q.a] + '.');
    } else {
      t.answers[i] = k;
      $$('#qPane .opt').forEach(function (b) {
        var on = Number(b.getAttribute('data-k')) === k;
        b.classList.toggle('is-chosen', on);
        b.setAttribute('aria-pressed', String(on));
      });
      var clr = $('#taClear'); if (clr) clr.disabled = false;
      var c = countStatuses(t);
      $('#testProg').style.width = ((c.ans + c.amr) / t.qids.length * 100) + '%';
    }
    updateCell(i); renderLegend();
    saveActive();
  }
  function clearResponse() {
    var t = App.active;
    if (t.mode === 'practice' || t.answers[t.cur] < 0) return;
    t.answers[t.cur] = -1;
    renderQuestion(false); updateCell(t.cur); renderLegend(); saveActive();
  }
  function toggleMark(advance) {
    var t = App.active, i = t.cur;
    t.marked[i] = t.marked[i] ? 0 : 1;
    if (t.marked[i] && advance && i < t.qids.length - 1) { updateCell(i); goToQ(i + 1); return; }
    renderQuestion(false); updateCell(i); renderLegend(); saveActive();
    announce(t.marked[i] ? 'Marked for review' : 'Unmarked');
  }
  function nextQ() {
    var t = App.active;
    if (t.cur < t.qids.length - 1) goToQ(t.cur + 1);
    else confirmSubmit();
  }
  function toggleBookmark(qid, btn) {
    var on = !App.bookmarks.has(qid);
    if (on) App.bookmarks.add(qid); else App.bookmarks.delete(qid);
    save('bookmarks');
    $$('.star[data-qid="' + qid + '"]').forEach(function (b) {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Remove bookmark' : 'Bookmark this question');
    });
    toast(on ? 'Bookmarked.' : 'Bookmark removed.');
    if (App.route.name === 'bookmarks' && !on && btn) {
      var card = btn.closest('.qcard');
      if (card) card.remove();
      if (!bookmarkIds().length) render(App.route);
    }
  }

  function openPalette() {
    TV.paletteOpen = true;
    var shell = $('#testShell');
    shell.classList.add('pal-open');
    document.body.classList.add('pal-open');
    $('.pal-toggle').setAttribute('aria-expanded', 'true');
    var cur = $('.pal-cell.is-current');
    window.setTimeout(function () { (cur || $('.pal-close')).focus({ preventScroll: true }); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' }); }, 60);
  }
  function closePalette(returnFocus) {
    TV.paletteOpen = false;
    var shell = $('#testShell');
    if (!shell) return;
    shell.classList.remove('pal-open');
    document.body.classList.remove('pal-open');
    var tg = $('.pal-toggle');
    tg.setAttribute('aria-expanded', 'false');
    if (returnFocus !== false) tg.focus({ preventScroll: true });
  }

  function confirmSubmit() {
    var t = App.active;
    if (!t) return;
    var c = countStatuses(t), answered = c.ans + c.amr, n = t.qids.length;
    var rows = [['ans', c.ans], ['amr', c.amr], ['mr', c.mr], ['na', c.na], ['nv', c.nv]];
    var left = t.timed ? fmtClock(t.limit - elapsedNow()) + ' left' : fmtDuration(elapsedNow()) + ' spent';
    var body = '<p>You have answered <strong>' + answered + '</strong> of <strong>' + n + '</strong> questions · ' + left + '.</p>' +
      '<ul class="legend legend-table">' + rows.map(function (r) {
        return '<li><span class="pal-cell mini st-' + r[0] + '" aria-hidden="true">' + r[1] + '</span><span>' + STATUS_LABEL[r[0]] + '</span></li>';
      }).join('') + '</ul>' +
      (n - answered ? '<p class="warn-note">' + (n - answered) + ' question' + (n - answered === 1 ? '' : 's') + ' will be counted as skipped (0 marks).</p>' : '');
    modal({
      title: 'Submit the test?', body: body,
      actions: [{ label: 'Keep working', value: 'cancel' }, { label: 'Submit test', value: 'ok', kind: 'primary', autofocus: true }]
    }).then(function (r) { if (r.value === 'ok') submitTest(false); });
  }

  function askLeaveTest() {
    return modal({
      title: 'Leave this test?',
      body: '<p>Your answers are saved and the timer pauses. You can resume from the Home page.</p>',
      actions: [{ label: 'Submit now', value: 'submit' }, { label: 'Leave', value: 'leave' }, { label: 'Stay', value: 'stay', kind: 'primary', autofocus: true }]
    }).then(function (r) { return r.value; });
  }

  /** Score the running test, store the result and open the result page. */
  function submitTest(timedOut) {
    var t = App.active;
    if (!t || TV.submitting) return;
    TV.submitting = true;
    t.elapsed = elapsedNow();
    window.clearInterval(TV.timer);
    TV.running = false;
    var correct = t.qids.map(correctOf);
    var rec = buildRecord(t, correct, Date.now(), timedOut);
    applyRecord(App.progress, App.mistakes, rec, correctOf);
    App.history.unshift(rec);
    if (App.history.length > HISTORY_LIMIT) App.history.length = HISTORY_LIMIT;
    App.active = null;
    save('progress', 'mistakes', 'history', 'active');
    if ($('#modal').open) closeModal('cancel');
    leaving = true;
    location.replace('#/result/' + encodeURIComponent(rec.id));
    toast(timedOut ? 'Time is up. Your test was submitted.' : 'Test submitted.', timedOut ? 'warn' : '');
  }

  function showShortcuts() {
    modal({ title: 'Keyboard shortcuts', body: shortcutsHTML(), actions: [{ label: 'Got it', value: 'ok', kind: 'primary', autofocus: true }] });
  }

  function onTestKey(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if ($('#modal').open || !App.active) return;
    var tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;
    var k = e.key;
    if (k === 'Escape' && TV.paletteOpen) closePalette();
    else if ((k === 'B' || k === 'b') && e.shiftKey) toggleBookmark(App.active.qids[App.active.cur]);
    else if (k === 's' || k === 'S') toggleBookmark(App.active.qids[App.active.cur]);
    else if (/^[1-6]$/.test(k)) chooseOption(Number(k) - 1);
    else if (/^[a-fA-F]$/.test(k)) chooseOption(k.toLowerCase().charCodeAt(0) - 97);
    else if (k === 'n' || k === 'N' || k === 'ArrowRight') { if (App.active.cur < App.active.qids.length - 1) goToQ(App.active.cur + 1); }
    else if (k === 'p' || k === 'P' || k === 'ArrowLeft') { if (App.active.cur > 0) goToQ(App.active.cur - 1); }
    else if (k === 'm' || k === 'M') toggleMark(false);
    else if (k === '?') showShortcuts();
    else return;
    e.preventDefault();
  }

  /* ==================================================================
   * 8. Global events and boot
   * ================================================================== */
  function applyTheme() {
    var s = App.settings.theme;
    var dark = s === 'dark' || (s !== 'light' && darkMQ && darkMQ.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0e1120' : '#f6f4ef');
    var btn = $('#themeBtn');
    if (btn) {
      btn.innerHTML = icon(dark ? 'sun' : 'moon');
      btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }
  function applyFont() { document.documentElement.setAttribute('data-font', App.settings.fontSize); }

  function exportData() {
    var payload = {
      app: 'upscMcq', book: BOOK, version: 1, exportedAt: new Date().toISOString(),
      data: { settings: App.settings, progress: App.progress, bookmarks: Array.from(App.bookmarks), mistakes: App.mistakes, history: App.history }
    };
    var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'modern-india-progress-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('Progress exported.');
  }
  function importFile(file) {
    if (file.size > 20 * 1024 * 1024) { toast('That file is too large to be a progress file.', 'danger'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var clean;
      try { clean = sanitizeImport(JSON.parse(String(reader.result))); }
      catch (err) { toast(err && err.message && !(err instanceof SyntaxError) ? err.message : 'This file could not be read.', 'danger'); return; }
      confirmBox('Import progress?', '<p>This replaces your current progress, bookmarks, mistakes and history with the file\'s ' +
        clean.history.length + ' results and ' + clean.bookmarks.length + ' bookmarks.</p>', 'Import', 'primary').then(function (ok) {
        if (!ok) return;
        App.settings = clean.settings; App.progress = clean.progress; App.bookmarks = new Set(clean.bookmarks);
        App.mistakes = clean.mistakes; App.history = clean.history;
        save('settings', 'progress', 'bookmarks', 'mistakes', 'history');
        applyTheme(); applyFont();
        toast('Progress imported.');
        render(App.route);
      });
    };
    reader.onerror = function () { toast('This file could not be read.', 'danger'); };
    reader.readAsText(file);
  }

  /** Click actions, wired by data-act attributes (event delegation). */
  var ACTIONS = {
    'reload': function () { location.reload(); },
    'toggle-theme': function () {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      App.settings.theme = dark ? 'light' : 'dark';
      applyTheme(); save('settings');
      if (App.route.name === 'settings') { var r = $('input[name="sTheme"][value="' + App.settings.theme + '"]'); if (r) r.checked = true; }
    },
    'more-menu': function () {
      var links = [['books', 'layers', 'All books'], ['bookmarks', 'star', 'Bookmarks'], ['mistakes', 'mistake', 'Mistakes'], ['settings', 'gear', 'Settings'], ['about', 'info', 'About']];
      modal({
        title: 'More', sheet: true,
        body: '<nav class="more-links" aria-label="More pages">' + links.map(function (l) {
          return '<a href="' + (l[0] === 'books' ? './' : '#/' + l[0]) + '" data-modal-close>' + icon(l[1]) + '<span>' + l[2] + '</span>' + icon('right', 'ml-go') + '</a>';
        }).join('') + '</nav>'
      });
    },
    'start-chapter': function (el) { openStartSheet(specChapter(el.getAttribute('data-n'))); },
    'start-unit': function (el) { openStartSheet(specUnit(el.getAttribute('data-u'))); },
    'start-preset': function (el) { openStartSheet(specPreset(el.getAttribute('data-kind'))); },
    'start-bookmarks': function () { openStartSheet(specList('bookmarks')); },
    'start-mistakes': function () { openStartSheet(specList('mistakes')); },
    'discard-active': function () {
      confirmBox('Discard this test?', '<p>Your answers in <strong>' + esc(App.active ? App.active.name : '') + '</strong> will be lost.</p>', 'Discard', 'danger').then(function (ok) {
        if (ok) { App.active = null; save('active'); render(App.route); toast('Test discarded.'); }
      });
    },
    'bm-toggle': function (el) { toggleBookmark(el.getAttribute('data-qid'), el); },
    'mistake-remove': function (el) {
      var id = el.getAttribute('data-qid');
      delete App.mistakes[id]; save('mistakes');
      var card = el.closest('.qcard'); if (card) card.remove();
      if (!mistakeIds().length) render(App.route);
      toast('Removed from mistakes.');
    },
    'mistakes-clear': function () {
      confirmBox('Clear all mistakes?', '<p>The mistakes bank will be emptied. Your history and scores stay.</p>', 'Clear', 'danger').then(function (ok) {
        if (ok) { App.mistakes = {}; save('mistakes'); render(App.route); }
      });
    },
    'history-clear': function () {
      confirmBox('Clear history?', '<p>All stored results will be deleted. Scores, bookmarks and mistakes stay.</p>', 'Clear history', 'danger').then(function (ok) {
        if (ok) { App.history = []; save('history'); render(App.route); }
      });
    },
    'r-filter': function (el) { if (App.resultFilter) App.resultFilter(el.getAttribute('data-f'), el); },
    'retry-wrong': function (el) {
      var rec = App.history.filter(function (r) { return r.id === el.getAttribute('data-id'); })[0];
      if (!rec) return;
      var ids = rec.qids.filter(function (id, i) { var q = App.q.get(id); return q && rec.answers[i] >= 0 && rec.answers[i] !== q.a; });
      openStartSheet({ name: 'Retry wrong · ' + rec.name.replace(/^Retry wrong · /, ''), kind: 'retry', ref: null, qids: ids, minutes: minutesFor(ids.length), mode: 'practice' });
    },
    'retake': function (el) {
      var rec = App.history.filter(function (r) { return r.id === el.getAttribute('data-id'); })[0];
      if (!rec) return;
      var ids = existing(rec.qids);
      openStartSheet({ name: rec.name, kind: rec.kind, ref: rec.ref, qids: ids, minutes: rec.limit ? Math.round(rec.limit / 60) : minutesFor(ids.length), mode: rec.mode });
    },
    'export': exportData,
    'reset': function () {
      confirmBox('Reset all progress?', '<p>This deletes your scores, bookmarks, mistakes, history and any test in progress on this device. Settings stay. This cannot be undone.</p><p class="muted small">Tip: export your progress first if you may want it back.</p>', 'Reset everything', 'danger').then(function (ok) {
        if (!ok) return;
        App.progress = emptyProgress(); App.bookmarks = new Set(); App.mistakes = {}; App.history = []; App.active = null;
        save('progress', 'bookmarks', 'mistakes', 'history', 'active');
        toast('Progress reset.');
        render(App.route);
      });
    },
    // Builder
    'b-all': function () { $$('#builder input[name="ch"]:not(:disabled)').forEach(function (c) { c.checked = true; }); builderUpdate(); },
    'b-none': function () { $$('#builder input[name="ch"]').forEach(function (c) { c.checked = false; }); builderUpdate(); },
    'b-auto-min': function () { App.builder.minutes = null; $('#bMin').value = ''; builderUpdate(); },
    'b-start': builderStart,
    // Test
    't-choose': function (el) { chooseOption(Number(el.getAttribute('data-k'))); },
    't-next': function () { nextQ(); },
    't-prev': function () { goToQ(App.active.cur - 1); },
    't-mark': function () { toggleMark(App.active.mode === 'exam'); },
    't-clear': clearResponse,
    't-goto': function (el) { goToQ(Number(el.getAttribute('data-i'))); },
    't-submit': function () { if (TV.paletteOpen && !deskMQ.matches) closePalette(false); confirmSubmit(); },
    't-exit': function () { go('#/home'); },
    't-help': showShortcuts,
    't-palette': function () { if (TV.paletteOpen) closePalette(); else openPalette(); },
    't-palette-close': function () { closePalette(); }
  };

  function onClick(e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-modal-close]')) { closeModal('cancel'); if (!target.closest('a')) return; }
    var el = target.closest('[data-act]');
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') {
      if (el && el.getAttribute('aria-disabled') === 'true' && el.classList.contains('action-card')) toast('Nothing here yet.');
      return;
    }
    var fn = ACTIONS[el.getAttribute('data-act')];
    if (!fn) return;
    // Test actions only make sense while a test is running
    if (/^t-/.test(el.getAttribute('data-act')) && !App.active) return;
    e.preventDefault();
    fn(el, e);
  }

  function boot() {
    App.store = createStore(safeLocalStorage());
    loadState();
    applyTheme();
    applyFont();
    if (darkMQ) {
      var onScheme = function () { if (App.settings.theme === 'auto') applyTheme(); };
      if (darkMQ.addEventListener) darkMQ.addEventListener('change', onScheme); else if (darkMQ.addListener) darkMQ.addListener(onScheme);
    }
    var onDesk = function () { if (deskMQ.matches && TV.paletteOpen) closePalette(false); };
    if (deskMQ.addEventListener) deskMQ.addEventListener('change', onDesk);

    document.addEventListener('click', onClick);
    var dlg = $('#modal');
    dlg.addEventListener('close', function () { finishModal(dlg.returnValue); });
    dlg.addEventListener('keydown', function (e) {
      // Enter inside a text/number box must not submit the dialog with the wrong button
      if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'radio') e.preventDefault();
    });
    // Click on the backdrop closes the dialog
    dlg.addEventListener('click', function (e) { if (e.target === dlg) closeModal('cancel'); });

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('beforeunload', function (e) {
      if (App.route.name === 'test' && App.active) {
        saveActive();
        if (App.active.mode === 'exam') { e.preventDefault(); e.returnValue = ''; }
      }
    });
    window.addEventListener('pagehide', function () { if (TV.running) saveActive(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden && TV.running) saveActive(); });

    if (!location.hash) history.replaceState(null, '', '#/home');
    loadData().then(function () {
      render(parseHash());
    }).catch(function (err) {
      App.loadError = err || new Error('Unknown error');
      renderLoadingOrError($('#main'));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
