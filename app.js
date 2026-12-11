/*
 * Attendance check-in page — app.js
 * Plain JavaScript (ES5) so it runs on old Android phones, iPhones and in-app browsers.
 *
 * ============================================================================
 *  CONFIG — the only part you need to change
 * ============================================================================
 */
var CONFIG = {
  // Paste your Apps Script Web App URL here (it ends with /exec), keeping the quotes.
  // Example: 'https://script.google.com/macros/s/AKfycbx.../exec'
  WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbw2RCR9xIWPrI9egizxz_zzIcIAAFZDK_G6KGlfjjfy7lfd3ZOZqnrsqwAc2uTMJsVugg/exec',

  // How often (seconds) the page re-checks if registration is open. 30 is a good value.
  STATUS_CHECK_SECONDS: 30,

  // People with no supervisor: no "SUPERVISOR: ..." line is shown under their name.
  // Write each name exactly as it appears in the name list (capitals and spaces don't matter).
  NO_SUPERVISOR: [
    'BURGOS, LOUIE JAYE',
    'DE LUNA, TYRONE AMBROSE',
    'SANTOS, HAROLD',
    'LIM, JOANNE'
  ],

  // People whose supervisor is shown differently from the name list: 'Name in the list': 'Supervisor to show'.
  SUPERVISOR_OVERRIDE: {
    'POLICARPIO ENRIQUEZ': 'CAPAPAS, TRISHA SOLIS',
    'MARWIN EMNAS': 'CAPAPAS, TRISHA SOLIS',
    'BRYAN ALFRED LACUSONG': 'CAPAPAS, TRISHA SOLIS',
    'ROSALIE ILANAN': 'MAGLANA, MARJORIE',
    'ERLINA PARRENO': 'MAGLANA, MARJORIE',
    'JEROME SANDRO': 'MAGLANA, MARJORIE',
    'CEDRICK JAY JAVEL': 'MAGLANA, MARJORIE',
    'ALDRIN SICAT': 'ICALIA, REY FRANCIS MIRANDA',
    'ALVEN GAJISAN': 'ICALIA, REY FRANCIS MIRANDA',
    'MAC JOHN RAPANAN': 'ICALIA, REY FRANCIS MIRANDA',
    'JONEL VICTORIO': 'ICALIA, REY FRANCIS MIRANDA',
    'RAY JEAN GUTIERREZ': 'BASCUGUIN, KRISTINE',
    'JENNILYN CASTRO': 'BASCUGUIN, KRISTINE',
    'BENEDICT MARIN': 'BASCUGUIN, KRISTINE',
    'JEDIDIAH GRACE LAQUIAN': 'LIM, JOANNE',
    'ODESSA TORRES': 'LIM, JOANNE',
    'MARY JOY LANON': 'LIM, JOANNE',
    'CHRISTIAN IVAN ABANTO': 'LIM, JOANNE',
    'TAMARA GERONIMO': 'BURGOS, LOUIE JAYE',
    'DACANAY, SEBASTIAN ANDREI DE GUZMAN': 'BURGOS, LOUIE JAYE',
    'ALMARIO, RYAN': 'DE LUNA, TYRONE AMBROSE',
    'JOHN GOMEZ': 'MAGLANA, MARJORIE',
    'LORAMAY MALACAS': 'LIM, JOANNE',
    'CRISTINA KAREN BURGOS': 'BURGOS, LOUIE JAYE',
    'HELAENA MARIE CABALLERO': 'BURGOS, LOUIE JAYE',
    'ADRIAN MIRANDA': 'SANTOS, HAROLD',
    'ANDRE PAUL MIRANDA': 'BURGOS, LOUIE JAYE',
    'JESUSA VANNESA SUSANA': 'MAGLANA, MARJORIE',
    'ASHRIN MANGILINAN': 'SANTOS, HAROLD',
    'JIRECA JAYNE ELIAB': 'BURGOS, LOUIE JAYE',
    'DANNIEL MENDOZA': 'BURGOS, LOUIE JAYE',
    'JOSEPHINE REY': 'BURGOS, LOUIE JAYE',
    'ESPARES, EJ': 'MARFA, AILEEN',
    'VELASCO, ERIC JOHN': 'MARFA, AILEEN',
    'OGSIMER, ARVIN BRYAN': 'MARFA, AILEEN',
    'CANILANG, CARLOS JAYCE': 'MARFA, AILEEN',
    'AGUSTIN, JERWIN PASCUAL': 'ICALIA, REY FRANCIS MIRANDA',
    'PAYSON, FELIX ANDREW': 'DE LUNA, TYRONE AMBROSE',
    'MANANGAN, LOUIE': 'SANTOS, HAROLD'
  }
};
/* ============================ END OF CONFIG ============================== */

(function () {
  'use strict';

  var VERSION = '3';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MAX_RESULTS = 40;
  var RETRY_DELAYS = [1500, 3000, 5000, 8000]; // 5 tries in total, plus a random wait each time
  var REQUEST_TIMEOUT = 15000;

  // ---------------------------------------------------------------- basics
  if (!window.JSON || !document.querySelector || !window.addEventListener || !Array.prototype.forEach) {
    return; // too old: index.html shows the "open in Chrome" message after a few seconds
  }

  function $(id) { return document.getElementById(id); }
  function show(el, on) { if (on) el.removeAttribute('hidden'); else el.setAttribute('hidden', ''); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function now() { return new Date().getTime(); }

  var ACCENTS = { 'á': 'a', 'à': 'a', 'â': 'a', 'ä': 'a', 'ã': 'a', 'å': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
    'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i', 'ó': 'o', 'ò': 'o', 'ô': 'o', 'ö': 'o', 'õ': 'o', 'ú': 'u', 'ù': 'u',
    'û': 'u', 'ü': 'u', 'ñ': 'n', 'ç': 'c', 'ý': 'y', 'ÿ': 'y' };
  var hasNormalize = typeof ''.normalize === 'function';
  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    if (hasNormalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    else s = s.replace(/[^\u0000-\u007f]/g, function (c) { return ACCENTS[c] || c; });
    return s.replace(/\s+/g, ' ').replace(/^ | $/g, '');
  }

  // Storage that never throws (some in-app browsers block it)
  var memStore = {};
  var store = {
    get: function (k) {
      try { var v = window.localStorage.getItem(k); return v == null ? memStore[k] : v; } catch (e) { return memStore[k]; }
    },
    set: function (k, v) { memStore[k] = v; try { window.localStorage.setItem(k, v); } catch (e) { } },
    del: function (k) { delete memStore[k]; try { window.localStorage.removeItem(k); } catch (e) { } }
  };
  var session = {
    get: function (k) { try { return window.sessionStorage.getItem(k); } catch (e) { return memStore['s_' + k]; } },
    set: function (k, v) { memStore['s_' + k] = v; try { window.sessionStorage.setItem(k, v); } catch (e) { } },
    del: function (k) { delete memStore['s_' + k]; try { window.sessionStorage.removeItem(k); } catch (e) { } }
  };
  function readJSON(k, dflt) { try { var v = store.get(k); return v ? JSON.parse(v) : dflt; } catch (e) { return dflt; } }

  function uid() {
    var a = 'abcdefghijkmnpqrstuvwxyz23456789', s = '', i;
    var c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues && window.Uint8Array) {
      var b = new Uint8Array(14); c.getRandomValues(b);
      for (i = 0; i < b.length; i++) s += a.charAt(b[i] % 32);
    } else {
      for (i = 0; i < 14; i++) s += a.charAt(Math.floor(Math.random() * 32));
    }
    return s + now().toString(36);
  }

  // ---------------------------------------------------------------- server calls
  var urlOk = /^https:\/\/script\.google(usercontent)?\.com\//.test(CONFIG.WEB_APP_URL);

  /** POST JSON as text/plain (no CORS preflight). cb(err, response) */
  function api(payload, timeout, cb) {
    var done = false;
    function finish(err, res) { if (!done) { done = true; cb(err, res); } }
    if (!urlOk) { finish('nourl'); return; }
    var body = JSON.stringify(payload);
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) { } } finish('timeout'); }, timeout || REQUEST_TIMEOUT);
    var ctrl = null;
    function parse(txt) {
      clearTimeout(timer);
      var j = null;
      try { j = JSON.parse(txt); } catch (e) { finish('badresponse'); return; }
      finish(null, j);
    }
    if (window.fetch) {
      try { ctrl = window.AbortController ? new AbortController() : null; } catch (e) { ctrl = null; }
      var opts = { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body, redirect: 'follow', credentials: 'omit' };
      if (ctrl) opts.signal = ctrl.signal;
      window.fetch(CONFIG.WEB_APP_URL, opts).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      }).then(parse)['catch'](function (e) { clearTimeout(timer); finish(String(e && e.message || e)); });
    } else {
      var x = new XMLHttpRequest();
      x.open('POST', CONFIG.WEB_APP_URL, true);
      x.setRequestHeader('Content-Type', 'text/plain;charset=utf-8');
      x.onreadystatechange = function () {
        if (x.readyState !== 4) return;
        if (x.status >= 200 && x.status < 300) parse(x.responseText);
        else { clearTimeout(timer); finish('HTTP ' + x.status); }
      };
      ctrl = { abort: function () { x.abort(); } };
      x.send(body);
    }
  }

  // ---------------------------------------------------------------- state
  var el = {
    page: $('checkin'), today: $('today'), testbar: $('testbar'), closed: $('closed'), closedMsg: $('closedMsg'),
    closedHint: $('closedHint'), notices: $('notices'), q: $('q'), clearQ: $('clearQ'), list: $('list'),
    status: $('status'), picked: $('picked'), pickedName: $('pickedName'), pickedSub: $('pickedSub'),
    change: $('change'), go: $('go'), modeLink: $('modeLink'), formTitle: $('formTitle'),
    pwBox: $('pwBox'), pwForm: $('pwForm'), pw: $('pw'), pwErr: $('pwErr'), pwCancel: $('pwCancel'), pwOk: $('pwOk')
  };

  var S = {
    names: [], norms: [], fms: [], fmsOf: [], v: '',
    known: false, open: false, msg: '', hint: '', test: false, tok: '', tokAt: 0,
    todayLabel: '', picked: -1, mode: 'register', busy: false, currentId: '',
    adminOpen: false, loadError: ''
  };
  var queue = readJSON('aa_queue', []);
  if (!(queue instanceof Array)) queue = [];

  // ---------------------------------------------------------------- names
  function applyNames(data, v) {
    if (!data || !data.n) return;
    S.names = []; S.norms = []; S.fmsOf = []; S.fms = data.fms || [];
    var noSup = {};
    var list = CONFIG.NO_SUPERVISOR || [];
    for (var k = 0; k < list.length; k++) noSup[norm(list[k])] = true;
    var supOver = {};
    var over = CONFIG.SUPERVISOR_OVERRIDE || {};
    for (var o in over) if (Object.prototype.hasOwnProperty.call(over, o)) supOver[norm(o)] = over[o];
    for (var i = 0; i < data.n.length; i++) {
      var key = norm(data.n[i][0]);
      S.names.push(data.n[i][0]);
      var sup = noSup[key] ? '' : (supOver.hasOwnProperty(key) ? supOver[key] : (S.fms[data.n[i][1]] || ''));
      if (/^\s*n\s*\/?\s*a\s*$/i.test(sup)) sup = ''; // "N/A" means no supervisor: show nothing
      S.fmsOf.push(sup);
      S.norms.push(key);
    }
    S.v = v || '';
    if (S.picked >= 0) unpick(false);
  }

  function findIndex(name) {
    var k = norm(name);
    for (var i = 0; i < S.norms.length; i++) if (S.norms[i] === k) return i;
    return -1;
  }

  function search(q) {
    var nq = norm(q);
    if (!nq) return [];
    var terms = nq.split(' ');
    var out = [];
    for (var i = 0; i < S.norms.length; i++) {
      var n = S.norms[i], ok = true;
      for (var t = 0; t < terms.length; t++) { if (n.indexOf(terms[t]) < 0) { ok = false; break; } }
      if (!ok) continue;
      var score = n.indexOf(nq) === 0 ? 0 : (' ' + n).indexOf(' ' + terms[0]) >= 0 ? 1 : 2;
      out.push([score, i]);
    }
    out.sort(function (a, b) { return a[0] - b[0] || (S.norms[a[1]] < S.norms[b[1]] ? -1 : 1); });
    return out;
  }

  // ---------------------------------------------------------------- dropdown
  var renderTimer = null;
  function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(renderList, 40);
  }

  function renderList() {
    renderTimer = null;
    var q = el.q.value;
    show(el.clearQ, q.length > 0);
    if (S.picked >= 0 || !q.replace(/\s/g, '')) { hideList(); return; }
    if (!S.names.length) { hideList(); return; }
    var res = search(q);
    var html = '';
    if (!res.length) {
      html = '<li class="none">No name found. Check the spelling, or try only your last name. If your name is not on the list, please see your FMS.</li>';
    } else {
      for (var i = 0; i < res.length && i < MAX_RESULTS; i++) {
        var ix = res[i][1];
        html += '<li role="option"><button type="button" class="opt" data-i="' + ix + '"><span class="opt-name">' +
          esc(S.names[ix]) + '</span>' + (S.fmsOf[ix] ? '<span class="opt-sub">SUPERVISOR: ' + esc(S.fmsOf[ix]) + '</span>' : '') +
          '</button></li>';
      }
      if (res.length > MAX_RESULTS) html += '<li class="none">' + (res.length - MAX_RESULTS) + ' more. Keep typing to narrow it down.</li>';
    }
    el.list.innerHTML = html;
    el.list.scrollTop = 0;
    show(el.list, true);
    fitList();
  }

  function hideList() { show(el.list, false); el.list.innerHTML = ''; }

  // Keep the list fully visible above the phone keyboard
  function fitList() {
    if (el.list.hasAttribute('hidden')) return;
    var vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    var top = el.list.getBoundingClientRect().top;
    var room = Math.floor(vh - top - 10);
    el.list.style.maxHeight = Math.max(170, Math.min(room, 420)) + 'px';
  }

  function scrollSearchIntoView() {
    if (window.innerWidth > 820) return;
    setTimeout(function () {
      var r = el.q.getBoundingClientRect();
      var lab = el.q.parentNode.previousElementSibling;
      var target = lab ? lab.getBoundingClientRect().top : r.top;
      if (target > 8 || target < 0) window.scrollBy(0, target - 8);
      fitList();
    }, 250);
  }

  function pick(i) {
    S.picked = i;
    el.q.value = S.names[i];
    hideList();
    show(el.clearQ, true);
    el.pickedName.textContent = S.names[i];
    el.pickedSub.textContent = S.fmsOf[i] ? 'SUPERVISOR: ' + S.fmsOf[i] : '';
    show(el.pickedSub, !!S.fmsOf[i]);
    show(el.picked, true);
    document.body.className = document.body.className.replace(/\s*searching/g, '');
    try { el.q.blur(); } catch (e) { }
    updateButton();
    setTimeout(function () {
      var r = el.go.getBoundingClientRect();
      var vh = window.innerHeight;
      if (r.bottom > vh) window.scrollBy(0, r.bottom - vh + 16);
    }, 60);
  }

  function unpick(clearText) {
    S.picked = -1;
    show(el.picked, false);
    if (clearText) { el.q.value = ''; show(el.clearQ, false); }
    hideList();
    updateButton();
  }

  // ---------------------------------------------------------------- status
  function setToday(label) {
    if (!label) {
      var d = new Date(now() + 8 * 3600000); // Philippine time, from the phone until the server answers
      label = WEEKDAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
    }
    el.today.textContent = label;
  }

  function applyStatus(r) {
    S.known = true;
    S.open = !!r.open;
    S.msg = r.msg || '';
    S.hint = r.hint || '';
    S.test = !!r.test;
    if (r.tok) { S.tok = r.tok; S.tokAt = now(); }
    if (r.todayLabel) { S.todayLabel = r.todayLabel; setToday(r.todayLabel); }
    store.set('aa_status', JSON.stringify({ open: S.open, msg: S.msg, hint: S.hint, test: S.test, tok: S.tok, at: now(), todayLabel: S.todayLabel }));
    renderStatus();
  }

  function renderStatus() {
    show(el.testbar, S.test);
    var closed = S.known && !S.open && S.mode === 'register';
    show(el.closed, closed);
    el.closedMsg.textContent = S.msg; show(el.closedMsg, closed && !!S.msg);
    el.closedHint.textContent = S.hint; show(el.closedHint, closed && !!S.hint && !S.msg);
    if (!urlOk) {
      el.status.textContent = 'Setup not finished: the Web App URL is missing in app.js (CONFIG).';
    } else if (!S.names.length) {
      el.status.textContent = S.loadError ? 'Could not load the name list. Check your signal. Trying again…' : 'Loading the name list…';
    } else {
      el.status.textContent = '';
    }
    show(el.status, !!el.status.textContent);
    updateButton();
  }

  function updateButton() {
    if (S.mode === 'check') {
      el.go.textContent = S.busy ? 'Checking…' : 'CHECK';
      el.go.disabled = S.busy || S.picked < 0;
      return;
    }
    el.go.textContent = S.busy ? 'Saving…' : 'REGISTER';
    el.go.disabled = S.busy || S.picked < 0 || !S.known || !S.open;
  }

  var statusTimer = null, inFlight = false;
  function refresh() {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    if (!inFlight && !S.adminOpen) {
      inFlight = true;
      api({ a: 'init', v: S.v }, REQUEST_TIMEOUT, function (err, r) {
        inFlight = false;
        if (!err && r && r.ok) {
          S.loadError = '';
          if (r.names) {
            applyNames(r.names, r.v);
            store.set('aa_names', JSON.stringify({ v: r.v, names: r.names }));
          }
          applyStatus(r);
          if (el.q.value && S.picked < 0) renderList();
          if (queue.length) processQueue();
        } else {
          S.loadError = err || (r && r.message) || 'error';
          renderStatus();
        }
        scheduleRefresh(err ? 8000 + Math.floor(Math.random() * 12000) : 0);
      });
    } else {
      scheduleRefresh(0);
    }
  }
  function scheduleRefresh(soon) {
    if (statusTimer) clearTimeout(statusTimer);
    var wait = soon || (CONFIG.STATUS_CHECK_SECONDS * 1000 + Math.floor(Math.random() * 5000));
    statusTimer = setTimeout(function () {
      if (document.hidden) { scheduleRefresh(0); return; }
      refresh();
    }, wait);
  }

  // ---------------------------------------------------------------- notices
  function addNotice(cls, html, keep) {
    var d = document.createElement('div');
    d.className = cls + ' pop';
    if (keep) d.setAttribute('data-keep', '1');
    d.innerHTML = html;
    el.notices.appendChild(d);
    return d;
  }
  function clearNotices() {
    var kids = el.notices.children;
    for (var i = kids.length - 1; i >= 0; i--) {
      if (!kids[i].getAttribute('data-keep')) el.notices.removeChild(kids[i]);
    }
  }
  function renderPending() {
    var old = $('pendingBox');
    if (old) old.parentNode.removeChild(old);
    var waiting = [];
    for (var i = 0; i < queue.length; i++) if (queue[i].pend) waiting.push(queue[i]);
    if (!waiting.length) return;
    var items = '';
    for (var j = 0; j < waiting.length; j++) {
      var t = new Date(waiting[j].pt + 8 * 3600000);
      var h = t.getUTCHours(), m = t.getUTCMinutes();
      items += '<li>' + esc(waiting[j].name) + ' (pressed ' + ((h % 12) || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' AM' : ' PM') + ')</li>';
    }
    var box = addNotice('n-pending', '<p class="n-title">No connection.</p><p>Your registration is saved on this phone and will be sent automatically. Keep this page open, or open it again when you have signal.</p>' +
      '<p><b>Waiting to be sent:</b></p><ul>' + items + '</ul>', true);
    box.id = 'pendingBox';
    box.className = 'n-pending';
    el.notices.insertBefore(box, el.notices.firstChild);
  }

  // ---------------------------------------------------------------- registration queue
  function saveQueue() { store.set('aa_queue', JSON.stringify(queue)); }

  function register() {
    if (S.busy || S.picked < 0 || !S.open) return;
    var name = S.names[S.picked];
    for (var i = 0; i < queue.length; i++) {
      if (norm(queue[i].name) === norm(name)) {
        clearNotices();
        addNotice('n-info', '<p class="n-title">' + esc(name) + '</p><p>Your registration is already saved on this phone and is waiting to be sent. You do not need to press again.</p>');
        unpick(true);
        return;
      }
    }
    var tokOk = S.tok && (now() - S.tokAt) < 6 * 3600000;
    var item = { id: uid(), name: name, pt: now(), tok: tokOk ? S.tok : '', pend: 0 };
    queue.push(item);
    saveQueue();
    S.busy = true;
    S.currentId = item.id;
    clearNotices();
    updateButton();
    processQueue();
  }

  var sending = false, queueTimer = null;
  function processQueue() {
    if (sending || !queue.length) return;
    if (queueTimer) { clearTimeout(queueTimer); queueTimer = null; }
    sending = true;
    var item = queue[0];
    sendWithRetry(item, function (kind, r) {
      sending = false;
      if (kind === 'fail') {
        for (var i = 0; i < queue.length; i++) queue[i].pend = 1;
        saveQueue();
        finishItem(item, kind, r);
        if (S.currentId && S.currentId !== item.id) finishItem({ id: S.currentId }, 'fail', null);
        renderPending();
        queueTimer = setTimeout(processQueue, 20000 + Math.floor(Math.random() * 20000));
        return;
      }
      queue.shift();
      saveQueue();
      finishItem(item, kind, r);
      renderPending();
      if (queue.length) processQueue();
    });
  }

  function sendWithRetry(item, cb) {
    var tries = 0;
    function attempt() {
      tries++;
      api({ a: 'register', name: item.name, id: item.id, pt: item.pt, tok: item.tok, pend: item.pend ? 1 : 0 }, REQUEST_TIMEOUT, function (err, r) {
        if (!err && r && r.ok) { cb('ok', r); return; }
        if (!err && r && (r.code === 'already' || r.code === 'closed' || r.code === 'unknown')) { cb(r.code, r); return; }
        if (err && err !== 'nourl') { item.pend = 1; saveQueue(); }
        if (tries < 5 && err !== 'nourl') {
          setTimeout(attempt, RETRY_DELAYS[tries - 1] + Math.floor(Math.random() * 2000));
        } else {
          cb('fail', r);
        }
      });
    }
    attempt();
  }

  function finishItem(item, kind, r) {
    var mine = item.id === S.currentId;
    if (mine) { S.busy = false; S.currentId = ''; }
    if (kind === 'ok') {
      addNotice('n-ok', '<p class="n-title">Registered: ' + esc(r.name) + ' — ' + esc(r.dateLabel) + ', ' + esc(r.timeLabel) + '</p>' +
        '<p class="n-ref">Ref: <b>' + esc(r.ref) + '</b></p>');
    } else if (kind === 'already') {
      addNotice('n-info', '<p class="n-title">' + esc(r.name || item.name) + '</p><p>You already registered today at ' + esc(r.timeLabel) + '.</p>');
    } else if (kind === 'closed') {
      addNotice('n-error', '<p class="n-title">Registration is closed.</p><p>' + esc(item.name) + ' was not registered.' + (r.msg ? ' ' + esc(r.msg) : r.hint ? ' ' + esc(r.hint) : '') + '</p>');
      S.known = true; S.open = false; S.msg = r.msg || S.msg; S.hint = r.hint || S.hint; renderStatus();
    } else if (kind === 'unknown') {
      addNotice('n-error', '<p class="n-title">' + esc(item.name) + ' is not on the name list.</p><p>Please see your FMS.</p>');
    } else if (mine && !urlOk) {
      addNotice('n-error', '<p class="n-title">Setup not finished.</p><p>The Web App URL is missing in app.js.</p>');
    }
    if (mine) {
      unpick(true);
      updateButton();
      try { window.scrollTo(0, 0); } catch (e) { }
    }
  }

  // ---------------------------------------------------------------- check my registration
  function setMode(mode) {
    S.mode = mode;
    clearNotices();
    unpick(true);
    show(el.formTitle, mode === 'check');
    el.modeLink.textContent = mode === 'check' ? 'Back to register' : 'Check my registration';
    renderStatus();
  }

  function check() {
    if (S.busy || S.picked < 0) return;
    var name = S.names[S.picked];
    S.busy = true; updateButton(); clearNotices();
    var waiting = false;
    for (var i = 0; i < queue.length; i++) if (norm(queue[i].name) === norm(name)) waiting = true;
    api({ a: 'check', name: name }, REQUEST_TIMEOUT, function (err, r) {
      S.busy = false;
      if (!err && r && r.ok && r.found) {
        addNotice('n-ok', '<p class="n-title">Received: ' + esc(r.name) + ' — ' + esc(r.dateLabel) + ', ' + esc(r.timeLabel) + '</p><p class="n-ref">Ref: <b>' + esc(r.ref) + '</b></p>');
      } else if (!err && r && r.ok) {
        addNotice('n-info', '<p class="n-title">' + esc(r.name) + '</p><p>' + (waiting ?
          'Your registration is saved on this phone and is still waiting to be sent.' :
          'No registration received today (' + esc(r.dateLabel) + ').') + '</p>');
      } else {
        addNotice('n-error', '<p class="n-title">Could not check right now.</p><p>Please check your signal and try again.</p>');
      }
      unpick(true);
      updateButton();
    });
  }

  // ---------------------------------------------------------------- hidden admin access
  var taps = [];
  function isInteractive(t) {
    while (t && t !== document.body && t !== document.documentElement) {
      var tag = t.tagName;
      if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'A' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'LABEL' ||
          t.id === 'list' || t.id === 'picked' || t.id === 'pwBox' || t.id === 'admin-root') return true;
      t = t.parentNode;
    }
    return false;
  }
  function onTap(e) {
    if (S.adminOpen || !el.pwBox.hasAttribute('hidden')) return;
    if (e.type === 'mousedown' && e.button !== 0) return;
    if (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0) return;
    if (isInteractive(e.target)) return;
    var t = now();
    var keep = [];
    for (var i = 0; i < taps.length; i++) if (t - taps[i] <= 5000) keep.push(taps[i]);
    keep.push(t);
    taps = keep;
    if (taps.length >= 10) { taps = []; openPwBox(); }
  }
  var lastTouch = 0;
  if (window.PointerEvent) {
    document.addEventListener('pointerdown', onTap, true);
  } else {
    document.addEventListener('touchstart', function (e) { lastTouch = now(); onTap(e); }, true);
    document.addEventListener('mousedown', function (e) { if (now() - lastTouch > 800) onTap(e); }, true);
  }

  var pwTries = 0;
  function openPwBox() {
    pwTries = 0;
    el.pw.value = '';
    show(el.pwErr, false);
    el.pwOk.disabled = false;
    show(el.pwBox, true);
    setTimeout(function () { try { el.pw.focus(); } catch (e) { } }, 50);
  }
  function closePwBox() {
    show(el.pwBox, false);
    el.pw.value = '';
    if (location.hash === '#admin' && !S.adminOpen) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { }
    }
  }
  el.pwCancel.addEventListener('click', closePwBox);
  el.pwForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var pw = el.pw.value;
    if (!pw) return;
    el.pwOk.disabled = true;
    el.pwOk.textContent = 'Checking…';
    api({ a: 'login', pw: pw }, 20000, function (err, r) {
      el.pwOk.disabled = false;
      el.pwOk.textContent = 'Enter';
      if (!err && r && r.ok) { closePwBox(); openAdmin(pw); return; }
      if (!err && r && r.code === 'auth') {
        pwTries++;
        el.pwErr.textContent = 'Wrong password';
        show(el.pwErr, true);
        el.pw.value = '';
        if (pwTries >= 3) setTimeout(closePwBox, 1200);
        return;
      }
      el.pwErr.textContent = (r && r.message) || 'Could not reach the server. Check your connection and try again.';
      show(el.pwErr, true);
    });
  });

  function loadAdminFiles(cb) {
    if (window.AdminApp) { cb(); return; }
    var css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'admin.css?v=' + VERSION;
    document.head.appendChild(css);
    var s = document.createElement('script');
    s.src = 'admin.js?v=' + VERSION;
    s.onload = function () { cb(); };
    s.onerror = function () { alert('Could not load the admin page. Check your connection and try again.'); };
    document.body.appendChild(s);
  }

  function openAdmin(pw) {
    session.set('aa_pw', pw);
    S.adminOpen = true;
    if (statusTimer) clearTimeout(statusTimer);
    loadAdminFiles(function () {
      document.body.className += ' admin-on';
      window.AdminApp.start({ pw: pw, api: api, norm: norm, logout: logout, esc: esc });
    });
  }

  function logout() {
    session.del('aa_pw');
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { }
    location.reload();
  }

  function checkHash() {
    if (location.hash !== '#admin' || S.adminOpen) return;
    openPwBox();
  }
  window.addEventListener('hashchange', checkHash);

  // ---------------------------------------------------------------- events
  el.q.addEventListener('input', function () {
    if (S.picked >= 0) { S.picked = -1; show(el.picked, false); updateButton(); }
    if (el.notices.children.length) clearNotices();
    scheduleRender();
  });
  el.q.addEventListener('focus', function () {
    if (window.innerWidth <= 820 && S.picked < 0) {
      if (!/searching/.test(document.body.className)) document.body.className += ' searching';
      scrollSearchIntoView();
    }
  });
  el.q.addEventListener('blur', function () {
    setTimeout(function () {
      if (document.activeElement !== el.q && el.list.hasAttribute('hidden')) {
        document.body.className = document.body.className.replace(/\s*searching/g, '');
      }
    }, 300);
  });
  el.q.addEventListener('keydown', function (e) {
    if (e.keyCode === 13) {
      e.preventDefault();
      var first = el.list.querySelector('.opt');
      if (first) pick(+first.getAttribute('data-i'));
    } else if (e.keyCode === 40) {
      var f = el.list.querySelector('.opt'); if (f) { e.preventDefault(); f.focus(); }
    }
  });
  el.list.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== el.list && !(t.getAttribute && t.getAttribute('data-i'))) t = t.parentNode;
    if (t && t !== el.list) pick(+t.getAttribute('data-i'));
  });
  el.list.addEventListener('keydown', function (e) {
    var a = document.activeElement;
    if (!a || !a.getAttribute('data-i')) return;
    var li = a.parentNode;
    if (e.keyCode === 40 && li.nextSibling && li.nextSibling.firstChild && li.nextSibling.firstChild.focus) { e.preventDefault(); li.nextSibling.firstChild.focus(); }
    if (e.keyCode === 38) { e.preventDefault(); if (li.previousSibling) li.previousSibling.firstChild.focus(); else el.q.focus(); }
  });
  el.clearQ.addEventListener('click', function () { unpick(true); el.q.focus(); });
  el.change.addEventListener('click', function () { unpick(true); el.q.focus(); });
  el.go.addEventListener('click', function () { if (S.mode === 'check') check(); else register(); });
  el.modeLink.addEventListener('click', function (e) { e.preventDefault(); setMode(S.mode === 'check' ? 'register' : 'check'); });

  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitList);
  window.addEventListener('resize', fitList);
  window.addEventListener('online', function () { refresh(); processQueue(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refresh(); processQueue(); } });
  window.addEventListener('pageshow', function (e) { if (e.persisted) { refresh(); processQueue(); } });

  // ---------------------------------------------------------------- start
  window.AA_READY = true;
  show($('fail'), false);
  el.page.style.display = '';
  setToday('');

  var cachedNames = readJSON('aa_names', null);
  if (cachedNames && cachedNames.names) applyNames(cachedNames.names, cachedNames.v);
  var last = readJSON('aa_status', null);
  if (last && now() - last.at < 30 * 60000) {
    // Last known status (used only until the server answers, e.g. on weak signal)
    S.known = true; S.open = !!last.open; S.msg = last.msg || ''; S.hint = last.hint || ''; S.test = !!last.test;
    if (last.tok) { S.tok = last.tok; S.tokAt = last.at; }
  }
  renderStatus();
  renderPending();

  var savedPw = session.get('aa_pw');
  if (savedPw) {
    // Still logged in (same tab): go straight back to the admin side.
    api({ a: 'login', pw: savedPw }, 20000, function (err, r) {
      if (!err && r && r.ok) openAdmin(savedPw);
      else {
        if (r && r.code === 'auth') session.del('aa_pw');
        checkHash(); refresh();
      }
    });
  } else {
    checkHash();
  }
  if (!savedPw) refresh();
  if (queue.length) processQueue();
})();
