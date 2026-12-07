/*
 * Attendance admin — admin.js
 * Loaded only after the correct admin password is entered. Nothing to configure in this file:
 * the Web App URL comes from app.js and the password is checked by Apps Script.
 */
(function () {
  'use strict';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const REFRESH_SECONDS = 20;
  const XLSX_URLS = [
    'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
  ];
  const MANUAL_REASONS = ['No phone', 'No signal', 'Phone problem', 'Arrived late', 'Other'];
  const EDIT_REASONS = ['Wrong time recorded', 'Arrived earlier', 'Arrived later', 'Other'];
  const REMOVE_REASONS = ['Tapped the wrong name', 'Registered by mistake', 'Test entry', 'Other'];

  let A = null; // { pw, api, norm, esc, logout }
  let esc, norm;

  const st = {
    names: [], att: [], settings: {}, status: {}, lastReg: '', today: '', offset: 0, loadedAt: 0,
    tab: 'att', date: '', allDates: [],
    f: { am: '', fms: '', source: '', reg: '', q: '' },
    sort: { att: ['name', 1], all: ['name', 1], names: ['name', 1] },
    selected: new Set(),
    byFmsOpen: false,
    audit: null, auditQ: '',
    editing: null,
    modal: null,
    timer: null, loading: false
  };

  // ------------------------------------------------------------------ helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const pad = n => String(n).padStart(2, '0');
  const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });

  // The server reads both the action and the area manager from the key "a", so addName and
  // editName can never send an area manager (it arrives as the action and gives "Unknown action").
  // Import sends rows as [name, FMS, area manager], which works, so names are added through it.
  async function importOne(r, f, a, label) {
    const res = await call('importNames', { mode: 'add', rows: [[r, f, a]], fileName: label });
    if (!res.added) throw new Error(`${r} is already on the list.`);
  }

  function call(action, payload) {
    return new Promise((resolve, reject) => {
      A.api(Object.assign({ a: action, pw: A.pw }, payload || {}), 45000, (err, r) => {
        if (err) { reject(new Error('Could not reach the server (' + err + '). Check your connection and try again.')); return; }
        if (r && r.ok) { resolve(r); return; }
        if (r && r.code === 'auth') { alert('The admin password was not accepted. Please log in again.'); A.logout(); return; }
        const e = new Error((r && r.message) || 'Something went wrong.');
        e.code = r && r.code; e.data = r;
        reject(e);
      });
    });
  }

  function dLabel(d) {
    const p = String(d || '').split('-');
    if (p.length !== 3) return d || '';
    return MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0];
  }
  function dShort(d) {
    const p = String(d || '').split('-');
    return p.length === 3 ? MONTHS[+p[1] - 1] + ' ' + (+p[2]) : d;
  }
  function tLabel(t, secs = true) {
    const m = /(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(t || ''));
    if (!m) return '';
    const h = +m[1];
    return ((h % 12) || 12) + ':' + m[2] + (secs && m[3] ? ':' + m[3] : '') + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function dtLabel(t) {
    if (!t) return '';
    return dLabel(String(t).slice(0, 10)) + ' ' + tLabel(t);
  }
  function hmLabel(hm) { return hm ? tLabel(hm + ':00', false) : ''; }
  function serverNow() {
    const d = new Date(Date.now() + st.offset + 8 * 3600000);
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds())
    };
  }
  function addDays(dateStr, n) {
    const p = dateStr.split('-');
    const d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function slug(s) { return String(s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40); }
  function matchesQ(name, q) {
    const nq = norm(q);
    if (!nq) return true;
    const n = norm(name);
    return nq.split(' ').every(t => n.includes(t));
  }

  function toast(msg, kind) {
    let t = $('#adm-toast');
    if (!t) { t = document.createElement('div'); t.id = 'adm-toast'; document.body.appendChild(t); }
    t.className = 'adm-toast ' + (kind || '');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, kind === 'error' ? 7000 : 4000);
  }

  // ------------------------------------------------------------------ modal
  function openModal({ title, html, actions, wide, onOpen }) {
    closeModal();
    const ov = document.createElement('div');
    ov.className = 'm-ov';
    ov.innerHTML = `<div class="m-box${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2 class="m-title">${esc(title)}</h2>
      <div class="m-body">${html || ''}</div>
      <p class="m-err" hidden></p>
      <div class="m-actions"></div></div>`;
    const m = {
      el: ov,
      body: $('.m-body', ov),
      err(msg) { const e = $('.m-err', ov); e.textContent = msg || ''; e.hidden = !msg; },
      busy(on) { $$('.m-actions button', ov).forEach(b => { b.disabled = on; }); },
      close: closeModal
    };
    const bar = $('.m-actions', ov);
    (actions || [{ label: 'Close' }]).forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ' + (a.cls || '');
      b.textContent = a.label;
      b.addEventListener('click', () => (a.onClick ? a.onClick(m) : closeModal()));
      bar.appendChild(b);
    });
    document.body.appendChild(ov);
    st.modal = m;
    if (onOpen) onOpen(m);
    const first = $('input:not([type=radio]):not([type=checkbox]), select, textarea', ov);
    if (first && window.innerWidth > 700) setTimeout(() => first.focus(), 30);
    return m;
  }
  function closeModal() {
    if (st.modal) { st.modal.el.remove(); st.modal = null; }
  }
  function confirmBox(title, text, okLabel, danger) {
    return new Promise(resolve => {
      openModal({
        title,
        html: text ? `<p>${esc(text)}</p>` : '',
        actions: [
          { label: 'Cancel', onClick: () => { closeModal(); resolve(false); } },
          { label: okLabel || 'OK', cls: danger ? 'btn-danger' : 'btn-primary', onClick: () => { closeModal(); resolve(true); } }
        ]
      });
    });
  }
  function reasonHTML(group, choices) {
    return `<fieldset class="reason"><legend>Reason (required)</legend><div class="chips">${choices.map(c =>
      `<label class="chip"><input type="radio" name="${group}" value="${esc(c)}"><span>${esc(c)}</span></label>`).join('')}</div>
      <input type="text" class="inp reason-other" data-group="${group}" placeholder="Type the reason" maxlength="200" hidden></fieldset>`;
  }
  function wireReason(root) {
    $$('.reason input[type=radio]', root).forEach(r => r.addEventListener('change', () => {
      const other = $('.reason-other', r.closest('.reason'));
      other.hidden = r.value !== 'Other' || !r.checked;
      if (!other.hidden) other.focus();
    }));
  }
  function readReason(root, group) {
    const r = $(`input[name="${group}"]:checked`, root);
    if (!r) return '';
    if (r.value !== 'Other') return r.value;
    const t = $(`.reason-other[data-group="${group}"]`, root).value.trim();
    return t ? 'Other: ' + t : '';
  }

  // ------------------------------------------------------------------ data
  async function loadData(quiet) {
    if (st.loading) return;
    st.loading = true;
    const btn = $('#refreshNow');
    if (btn && !quiet) btn.disabled = true;
    try {
      const r = await call('adminData');
      st.offset = r.ms ? r.ms - Date.now() : 0;
      st.names = r.names;
      st.att = r.att.map(a => ({
        id: a[0], ref: a[1], date: a[2], name: a[3], fms: a[4], am: a[5], time: a[6], phone: a[7],
        late: !!a[8], source: a[9], note: a[10], key: norm(a[3])
      }));
      st.settings = r.settings;
      st.status = r.status;
      st.lastReg = r.lastReg;
      st.today = r.today;
      if (!st.date) st.date = r.today;
      st.loadedAt = Date.now();
      st.allDates = Array.from(new Set(st.att.map(a => a.date))).sort();
      renderHeader();
      renderStatus();
      renderFilterOptions();
      if (st.tab === 'att') renderAttBody();
      else if (st.tab === 'all') renderAllBody();
      else if (st.tab === 'names' && !st.editing) renderNamesBody();
    } catch (e) {
      if (!quiet) toast(e.message, 'error');
      const u = $('#updated'); if (u) u.textContent = 'Could not refresh. Retrying…';
    } finally {
      st.loading = false;
      if (btn) btn.disabled = false;
    }
  }

  function startTimer() {
    clearInterval(st.timer);
    st.timer = setInterval(() => {
      if (document.hidden || st.modal || st.editing) return;
      loadData(true);
    }, REFRESH_SECONDS * 1000);
  }

  // Lists for filters
  function allPeople() {
    // Everyone on the name list, plus anyone with attendance whose name was later removed from the list
    const map = new Map();
    st.names.forEach(n => map.set(norm(n[0]), { name: n[0], fms: n[1], am: n[2], key: norm(n[0]), off: false }));
    st.att.forEach(a => { if (!map.has(a.key)) map.set(a.key, { name: a.name, fms: a.fms, am: a.am, key: a.key, off: true }); });
    return Array.from(map.values());
  }
  function amList() { return Array.from(new Set(st.names.map(n => n[2]).filter(Boolean))).sort(cmp); }
  function fmsList(am) {
    return Array.from(new Set(st.names.filter(n => !am || n[2] === am).map(n => n[1]).filter(Boolean))).sort(cmp);
  }
  const isManual = r => r && (r.source === 'Manual' || /^Manual:/.test(r.note || ''));
  const isEdited = r => r && r.source === 'Edited';
  function sourceOk(r) {
    const s = st.f.source;
    if (!s) return true;
    if (!r) return false;
    if (s === 'self') return !isManual(r);
    if (s === 'manual') return isManual(r);
    if (s === 'edited') return isEdited(r);
    return true;
  }
  function personOk(p) {
    if (st.f.am && p.am !== st.f.am) return false;
    if (st.f.fms && p.fms !== st.f.fms) return false;
    return matchesQ(p.name, st.f.q);
  }
  function saveFilters() { try { sessionStorage.setItem('aa_filters', JSON.stringify(st.f)); } catch (e) { } }

  // ------------------------------------------------------------------ shell
  function renderShell() {
    const root = document.getElementById('admin-root');
    root.innerHTML = `
    <div class="adm">
      <header class="adm-top">
        <div class="adm-brand"><img src="logo.png" alt="" width="58" height="43"><span>Attendance admin</span></div>
        <div class="adm-last" id="lastReg"></div>
        <button type="button" class="btn btn-quiet" id="logout">Log out</button>
      </header>
      <section class="adm-status" id="statusBox"></section>
      <nav class="adm-tabs" id="tabs">
        <button type="button" data-tab="att">Attendance</button>
        <button type="button" data-tab="all">All dates</button>
        <button type="button" data-tab="names">Name list</button>
        <button type="button" data-tab="manual">Manual register</button>
        <button type="button" data-tab="audit">Audit log</button>
        <button type="button" data-tab="settings">Settings</button>
      </nav>
      <section class="adm-filters" id="filters">
        <label class="fl">Area Manager<select id="fAm" class="inp"></select></label>
        <label class="fl">FMS<select id="fFms" class="inp"></select></label>
        <label class="fl" id="fSourceWrap">Source<select id="fSource" class="inp">
          <option value="">All</option><option value="self">Self-registered</option><option value="manual">Manual</option><option value="edited">Edited</option></select></label>
        <label class="fl" id="fRegWrap">Registered<select id="fReg" class="inp">
          <option value="">All</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        <label class="fl fl-grow">Search refiller<input id="fQ" class="inp" type="search" placeholder="Type a name" autocomplete="off"></label>
        <button type="button" class="btn" id="fClear">Clear filters</button>
      </section>
      <main id="view" class="adm-view"></main>
    </div>`;

    $('#logout').addEventListener('click', () => { clearInterval(st.timer); A.logout(); });
    $('#tabs').addEventListener('click', e => {
      const b = e.target.closest('button[data-tab]');
      if (b) setTab(b.dataset.tab);
    });
    $('#fAm').addEventListener('change', e => {
      st.f.am = e.target.value;
      if (st.f.fms && !fmsList(st.f.am).includes(st.f.fms)) st.f.fms = '';
      filtersChanged();
    });
    $('#fFms').addEventListener('change', e => { st.f.fms = e.target.value; filtersChanged(); });
    $('#fSource').addEventListener('change', e => { st.f.source = e.target.value; filtersChanged(); });
    $('#fReg').addEventListener('change', e => { st.f.reg = e.target.value; filtersChanged(); });
    let qt = null;
    $('#fQ').addEventListener('input', e => {
      clearTimeout(qt);
      qt = setTimeout(() => { st.f.q = e.target.value; filtersChanged(true); }, 120);
    });
    $('#fClear').addEventListener('click', () => {
      st.f = { am: '', fms: '', source: '', reg: '', q: '' };
      $('#fQ').value = '';
      filtersChanged();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && st.modal) closeModal(); });
  }

  function filtersChanged(fromSearch) {
    saveFilters();
    renderFilterOptions(fromSearch);
    if (st.tab === 'att') renderAttBody();
    else if (st.tab === 'all') renderAllBody();
    else if (st.tab === 'names') renderNamesBody();
  }

  function renderFilterOptions(skipSearch) {
    const am = $('#fAm'), fms = $('#fFms');
    am.innerHTML = '<option value="">All Area Managers</option>' + amList().map(a => `<option${a === st.f.am ? ' selected' : ''}>${esc(a)}</option>`).join('');
    fms.innerHTML = '<option value="">All FMS</option>' + fmsList(st.f.am).map(f => `<option${f === st.f.fms ? ' selected' : ''}>${esc(f)}</option>`).join('');
    $('#fSource').value = st.f.source;
    $('#fReg').value = st.f.reg;
    if (!skipSearch && $('#fQ').value !== st.f.q) $('#fQ').value = st.f.q;
    const showFilters = ['att', 'all', 'names'].includes(st.tab);
    $('#filters').hidden = !showFilters;
    $('#fSourceWrap').hidden = !(st.tab === 'att' || st.tab === 'all');
    $('#fRegWrap').hidden = st.tab !== 'att';
    const active = st.f.am || st.f.fms || st.f.source || st.f.reg || st.f.q;
    $('#fClear').classList.toggle('btn-on', !!active);
  }

  function renderHeader() {
    const el = $('#lastReg');
    if (!st.lastReg) { el.innerHTML = 'Last registration received: <b>none yet</b>'; return; }
    const sameDay = st.lastReg.slice(0, 10) === st.today;
    el.innerHTML = `Last registration received: <b>${esc(tLabel(st.lastReg))}</b>${sameDay ? '' : ' <span class="muted">(' + esc(dLabel(st.lastReg.slice(0, 10))) + ')</span>'}`;
  }

  function setTab(tab) {
    if (st.editing) st.editing = null;
    st.tab = tab;
    $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    renderFilterOptions();
    const v = $('#view');
    if (tab === 'att') viewAtt(v);
    else if (tab === 'all') viewAll(v);
    else if (tab === 'names') viewNames(v);
    else if (tab === 'manual') viewManual(v);
    else if (tab === 'audit') viewAudit(v);
    else if (tab === 'settings') viewSettings(v);
    try { sessionStorage.setItem('aa_tab', tab); } catch (e) { }
  }

  // ------------------------------------------------------------------ status / open-close
  function renderStatus() {
    const s = st.settings, o = st.status;
    const box = $('#statusBox');
    const outside = !s.testMode && (st.today < s.startDate || st.today > s.endDate);
    const hours = s.openTime || s.closeTime ? `${hmLabel(s.openTime) || 'any time'} to ${hmLabel(s.closeTime) || 'end of day'}` : 'no daily limit';
    box.innerHTML = `
      <div class="st-main">
        <div class="st-pill ${o.open ? 'is-open' : 'is-closed'}">Registration is ${o.open ? 'OPEN' : 'CLOSED'}</div>
        <div class="st-info">
          <div><b>${esc(o.reason || '')}</b>${o.hint ? ' · ' + esc(o.hint) : ''}</div>
          <div class="muted">Mode: ${esc(s.mode)} · last changed ${esc(dtLabel(s.lastModeChange)) || '—'}</div>
          <div class="muted">Active period: ${esc(dLabel(s.startDate))} to ${esc(dLabel(s.endDate))} · Daily hours: ${esc(hours)}</div>
        </div>
        <button type="button" class="btn btn-big ${o.open ? 'btn-danger' : 'btn-go'}" id="quickToggle">${o.open ? 'Close registration' : 'Open registration'}</button>
      </div>
      <div class="st-row">
        <div class="seg" role="group" aria-label="Registration mode">
          ${['Open', 'Closed', 'Automatic'].map(m => `<button type="button" data-mode="${m}" class="${s.mode === m ? 'on' : ''}">${m}</button>`).join('')}
        </div>
        <label class="st-msg">Message when closed
          <input id="closedMsgInp" class="inp" type="text" maxlength="300" value="${esc(s.closedMessage || '')}" placeholder="e.g. Registration opens at 7:00 AM">
        </label>
        <button type="button" class="btn" id="saveMsg">Save message</button>
      </div>
      ${s.testMode ? '<div class="st-test">Test mode is ON: registration works on any date, and phones show “TEST MODE”. Turn it off in Settings before going live.</div>' : ''}
      ${outside && s.mode !== 'Closed' ? '<div class="st-warn">Today is outside the active period, so registration stays closed until the start date (or turn on Test mode).</div>' : ''}`;

    $('#quickToggle').addEventListener('click', async () => {
      if (o.open) {
        if (await confirmBox('Close registration now?', 'People will no longer be able to register.', 'Close registration', true)) setMode('Closed');
      } else {
        const note = outside ? ' Note: today is outside the active period, so it stays closed unless Test mode is on.' : '';
        if (await confirmBox('Open registration now?', 'People will be able to register right away.' + note, 'Open registration')) setMode('Open');
      }
    });
    $$('.seg button', box).forEach(b => b.addEventListener('click', async () => {
      const m = b.dataset.mode;
      if (m === s.mode) return;
      const texts = {
        Open: 'Registration opens now, regardless of the daily hours (still only within the active period, unless Test mode is on).',
        Closed: 'People will no longer be able to register.',
        Automatic: 'Registration will open and close by itself, using the active period and daily hours.'
      };
      if (await confirmBox(`Switch to ${m}?`, texts[m], `Switch to ${m}`, m === 'Closed')) setMode(m);
    }));
    $('#saveMsg').addEventListener('click', async () => {
      const msg = $('#closedMsgInp').value.trim();
      try {
        await call('saveSettings', { settings: Object.assign({}, s, { closedMessage: msg, mode: s.mode }) });
        toast('Closed message saved.');
        loadData(true);
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function setMode(mode) {
    try {
      await call('setMode', { mode });
      toast(`Mode changed to ${mode}. Phones update within about 30 seconds.`);
      await loadData(true);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ------------------------------------------------------------------ attendance view
  function viewAtt(v) {
    v.innerHTML = `
      <div class="toolbar">
        <label class="fl">Date<input type="date" id="attDate" class="inp" value="${esc(st.date)}"></label>
        <button type="button" class="btn" id="attToday">Today</button>
        <span class="tb-gap"></span>
        <span class="muted" id="updated"></span>
        <button type="button" class="btn" id="refreshNow">Refresh now</button>
        <button type="button" class="btn" id="attExport">Export to Excel</button>
      </div>
      <div class="toolbar">
        <button type="button" class="btn btn-primary" id="bulkBtn" disabled>Mark selected present</button>
        <button type="button" class="btn" id="manualBtn">Manual register</button>
        <span class="tb-gap"></span>
        <button type="button" class="btn btn-quiet" id="clearBtn">Clear attendance…</button>
      </div>
      <div id="attBody"></div>`;
    $('#attDate').addEventListener('change', e => { st.date = e.target.value || st.today; st.selected.clear(); renderAttBody(); });
    $('#attToday').addEventListener('click', () => { st.date = st.today; $('#attDate').value = st.date; st.selected.clear(); renderAttBody(); });
    $('#refreshNow').addEventListener('click', () => loadData(false));
    $('#attExport').addEventListener('click', exportAtt);
    $('#bulkBtn').addEventListener('click', openBulk);
    $('#manualBtn').addEventListener('click', () => openManual('', st.date));
    $('#clearBtn').addEventListener('click', openClear);
    renderAttBody();
  }

  function attRows() {
    const reg = new Map();
    st.att.forEach(a => { if (a.date === st.date) reg.set(a.key, a); });
    const people = allPeople().filter(p => !p.off || reg.has(p.key));
    return people.map(p => Object.assign({}, p, { reg: reg.get(p.key) || null }));
  }

  function renderAttBody() {
    const body = $('#attBody');
    if (!body) return;
    const base = attRows().filter(personOk);
    const scoped = base.filter(r => !st.f.source || sourceOk(r.reg));
    const total = scoped.length;
    const yes = scoped.filter(r => r.reg).length;
    let rows = scoped.filter(r => st.f.reg === 'yes' ? r.reg : st.f.reg === 'no' ? !r.reg : true);
    const [col, dir] = st.sort.att;
    const key = {
      name: r => r.name, fms: r => r.fms, am: r => r.am,
      reg: r => (r.reg ? '1' : '0'), time: r => (r.reg ? r.reg.time : (dir > 0 ? '~' : ''))
    }[col];
    rows.sort((a, b) => dir * cmp(key(a), key(b)) || cmp(a.name, b.name));

    // By FMS breakdown (uses Area Manager filter only)
    const byFms = new Map();
    attRows().filter(p => !st.f.am || p.am === st.f.am).forEach(r => {
      const k = r.fms || '(no FMS)';
      const o = byFms.get(k) || { yes: 0, total: 0 };
      o.total++; if (r.reg) o.yes++;
      byFms.set(k, o);
    });
    const fmsRows = Array.from(byFms.entries()).sort((a, b) => cmp(a[0], b[0]));

    st.selected.forEach(k => { if (!rows.some(r => r.key === k && !r.reg)) st.selected.delete(k); });

    const th = (c, label, cls) => `<th class="${cls || ''} sortable${col === c ? ' sorted' : ''}" data-sort="${c}" aria-sort="${col === c ? (dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}<span class="arr">${col === c ? (dir > 0 ? '▲' : '▼') : ''}</span></th>`;
    body.innerHTML = `
      <div class="summary">
        <b>${esc(dLabel(st.date))}</b>
        <span>Total names: <b>${total}</b></span>
        <span class="c-yes">Registered: <b>${yes}</b></span>
        <span class="c-no">Not registered: <b>${total - yes}</b></span>
        ${rows.length !== total ? `<span class="muted">Showing ${rows.length}</span>` : ''}
      </div>
      <details class="byfms" id="byFms"${st.byFmsOpen ? ' open' : ''}>
        <summary>By FMS (${fmsRows.length})</summary>
        <table class="grid grid-mini"><thead><tr><th>FMS</th><th class="num">Registered / total</th><th class="num">%</th></tr></thead><tbody>
        ${fmsRows.map(([f, o]) => `<tr class="${st.f.fms === f ? 'row-on' : ''}"><td><button type="button" class="lnk" data-fms="${esc(f)}">${esc(f)}</button></td><td class="num">${o.yes} / ${o.total}</td><td class="num">${o.total ? Math.round(o.yes * 100 / o.total) : 0}%</td></tr>`).join('')}
        </tbody></table>
      </details>
      <div class="table-wrap">
      <table class="grid grid-att">
        <thead><tr>
          <th class="chk"><input type="checkbox" id="chkAll" aria-label="Select all not registered"></th>
          ${th('name', 'Refiller Name')}${th('fms', 'FMS Name')}${th('am', 'Area Manager Name')}${th('reg', 'Registered?')}${th('time', 'Date &amp; Time Registered', 'num')}
          <th class="act">Actions</th>
        </tr></thead>
        <tbody>${rows.length ? rows.map(attRowHTML).join('') : '<tr><td colspan="7" class="empty">No names match the filters.</td></tr>'}</tbody>
      </table></div>`;

    $('#byFms').addEventListener('toggle', e => { st.byFmsOpen = e.target.open; });
    $$('#byFms [data-fms]').forEach(b => b.addEventListener('click', () => {
      const f = b.dataset.fms;
      st.f.fms = st.f.fms === f ? '' : f;
      if (st.f.fms && st.f.am && !fmsList(st.f.am).includes(st.f.fms)) st.f.am = '';
      filtersChanged();
    }));
    $$('.grid-att th.sortable', body).forEach(h => h.addEventListener('click', () => {
      const c = h.dataset.sort;
      st.sort.att = [c, st.sort.att[0] === c ? -st.sort.att[1] : 1];
      renderAttBody();
    }));
    const chkAll = $('#chkAll');
    const noRows = rows.filter(r => !r.reg);
    chkAll.checked = noRows.length > 0 && noRows.every(r => st.selected.has(r.key));
    chkAll.disabled = !noRows.length;
    chkAll.addEventListener('change', () => {
      noRows.forEach(r => (chkAll.checked ? st.selected.add(r.key) : st.selected.delete(r.key)));
      $$('.grid-att input[data-key]', body).forEach(c => { c.checked = st.selected.has(c.dataset.key); });
      updateBulkBtn();
    });
    body.querySelector('.grid-att tbody').addEventListener('change', e => {
      const c = e.target.closest('input[data-key]');
      if (!c) return;
      if (c.checked) st.selected.add(c.dataset.key); else st.selected.delete(c.dataset.key);
      updateBulkBtn();
    });
    body.querySelector('.grid-att tbody').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const row = rows.find(r => r.key === b.dataset.key);
      if (!row) return;
      if (b.dataset.act === 'mark') openManual(row.name, st.date);
      if (b.dataset.act === 'edit') openEditTime(row.reg);
      if (b.dataset.act === 'remove') openRemove(row.reg);
    });
    updateBulkBtn();
    const u = $('#updated');
    if (u && st.loadedAt) u.textContent = 'Updated ' + tLabel(serverNow().time) + ' · auto every ' + REFRESH_SECONDS + ' s';
  }

  function tagsHTML(r) {
    if (!r) return '';
    let t = '';
    if (isManual(r)) t += '<span class="tag tag-m">Manual</span>';
    if (isEdited(r)) t += '<span class="tag tag-e">Edited</span>';
    if (r.late) t += '<span class="tag tag-l">Sent late</span>';
    return t;
  }

  function attRowHTML(r) {
    const k = esc(r.key);
    const reg = r.reg;
    const note = reg && reg.note ? ` title="${esc(reg.note)}"` : '';
    return `<tr class="${reg ? 'is-yes' : 'is-no'}">
      <td class="chk">${reg ? '' : `<input type="checkbox" data-key="${k}"${st.selected.has(r.key) ? ' checked' : ''} aria-label="Select ${esc(r.name)}">`}</td>
      <td data-label="Refiller" class="nm">${esc(r.name)}${r.off ? ' <span class="muted">(not on list)</span>' : ''}</td>
      <td data-label="FMS">${esc(r.fms)}</td>
      <td data-label="Area Manager">${esc(r.am)}</td>
      <td data-label="Registered?"><span class="yn ${reg ? 'yn-yes' : 'yn-no'}">${reg ? 'Yes' : 'No'}</span></td>
      <td data-label="Time" class="num"${note}>${reg ? esc(dtLabel(reg.time)) + tagsHTML(reg) : ''}</td>
      <td class="act">${reg
        ? `<button type="button" class="btn btn-sm" data-act="edit" data-key="${k}">Edit time</button><button type="button" class="btn btn-sm btn-quiet" data-act="remove" data-key="${k}">Remove</button>`
        : `<button type="button" class="btn btn-sm" data-act="mark" data-key="${k}">Mark present</button>`}</td>
    </tr>`;
  }

  function updateBulkBtn() {
    const b = $('#bulkBtn');
    if (!b) return;
    const n = st.selected.size;
    b.disabled = !n;
    b.textContent = n ? `Mark ${n} selected present` : 'Mark selected present';
  }

  function sourceLabel(r) {
    if (!r) return '';
    if (isEdited(r)) return 'Edited';
    return isManual(r) ? 'Manual' : 'Self';
  }

  function exportAtt() {
    const rows = attRows().filter(personOk).filter(r => !st.f.source || sourceOk(r.reg))
      .filter(r => st.f.reg === 'yes' ? r.reg : st.f.reg === 'no' ? !r.reg : true);
    const [col, dir] = st.sort.att;
    const key = { name: r => r.name, fms: r => r.fms, am: r => r.am, reg: r => (r.reg ? '1' : '0'), time: r => (r.reg ? r.reg.time : '~') }[col];
    rows.sort((a, b) => dir * cmp(key(a), key(b)) || cmp(a.name, b.name));
    const aoa = [['Refiller Name', 'FMS Name', 'Area Manager Name', 'Registered?', 'Date & Time Registered', 'Source', 'Admin Note', 'Sent Late', 'Reference Code']];
    rows.forEach(r => aoa.push([r.name, r.fms, r.am, r.reg ? 'Yes' : 'No', r.reg ? dtLabel(r.reg.time) : '',
      sourceLabel(r.reg), r.reg ? r.reg.note : '', r.reg ? (r.reg.late ? 'Yes' : 'No') : '', r.reg ? r.reg.ref : '']));
    exportFile(aoa, `Attendance_${st.date}${filterSuffix()}`, 'Attendance', [28, 22, 22, 12, 24, 10, 40, 10, 14]);
  }
  function filterSuffix() {
    let s = '';
    if (st.f.am) s += '_' + slug(st.f.am);
    if (st.f.fms) s += '_' + slug(st.f.fms);
    if (st.f.source) s += '_' + st.f.source;
    if (st.f.reg) s += '_registered-' + st.f.reg;
    if (st.f.q) s += '_search';
    return s;
  }

  // ------------------------------------------------------------------ all dates view
  function viewAll(v) {
    v.innerHTML = `
      <div class="toolbar">
        <span class="muted" id="allInfo"></span>
        <span class="tb-gap"></span>
        <span class="muted" id="updated"></span>
        <button type="button" class="btn" id="refreshNow">Refresh now</button>
        <button type="button" class="btn" id="allExport">Export to Excel</button>
      </div>
      <div id="allBody"></div>`;
    $('#refreshNow').addEventListener('click', () => loadData(false));
    $('#allExport').addEventListener('click', exportAll);
    renderAllBody();
  }

  function allRows() {
    const dates = st.allDates;
    const byKey = new Map();
    st.att.forEach(a => {
      if (!byKey.has(a.key)) byKey.set(a.key, {});
      byKey.get(a.key)[a.date] = a;
    });
    let rows = allPeople().map(p => {
      const regs = byKey.get(p.key) || {};
      return Object.assign({}, p, { regs, days: dates.filter(d => regs[d]).length });
    }).filter(personOk);
    if (st.f.source) rows = rows.filter(r => dates.some(d => r.regs[d] && sourceOk(r.regs[d])));
    const [col, dir] = st.sort.all;
    let key;
    if (col.startsWith('d:')) { const d = col.slice(2); key = r => (r.regs[d] ? r.regs[d].time : (dir > 0 ? '~' : '')); }
    else key = { name: r => r.name, fms: r => r.fms, am: r => r.am, days: r => pad(r.days) }[col] || (r => r.name);
    rows.sort((a, b) => dir * cmp(key(a), key(b)) || cmp(a.name, b.name));
    return { dates, rows };
  }

  function renderAllBody() {
    const body = $('#allBody');
    if (!body) return;
    const { dates, rows } = allRows();
    const [col, dir] = st.sort.all;
    const th = (c, label, cls) => `<th class="${cls || ''} sortable${col === c ? ' sorted' : ''}" data-sort="${c}">${label}<span class="arr">${col === c ? (dir > 0 ? '▲' : '▼') : ''}</span></th>`;
    $('#allInfo').textContent = dates.length ? `${rows.length} people · ${dates.length} date${dates.length > 1 ? 's' : ''} with registrations` : 'No registrations yet.';
    body.innerHTML = `
      <div class="table-wrap table-wide">
      <table class="grid grid-all">
        <thead><tr>${th('name', 'Refiller Name', 'sticky')}${th('fms', 'FMS Name')}${th('am', 'Area Manager Name')}
          ${dates.map(d => th('d:' + d, esc(dShort(d)), 'num')).join('')}${th('days', 'Days Registered', 'num')}</tr></thead>
        <tbody>${rows.length ? rows.map(r => `<tr>
          <td class="sticky nm">${esc(r.name)}</td><td>${esc(r.fms)}</td><td>${esc(r.am)}</td>
          ${dates.map(d => {
            const a = r.regs[d];
            if (!a) return '<td class="num absent">Absent</td>';
            const marks = (isManual(a) ? ' <span class="tag tag-m" title="Manual">M</span>' : '') + (isEdited(a) ? ' <span class="tag tag-e" title="Edited">E</span>' : '') + (a.late ? ' <span class="tag tag-l" title="Sent late">L</span>' : '');
            return `<td class="num">${esc(tLabel(a.time, false))}${marks}</td>`;
          }).join('')}
          <td class="num"><b>${r.days}</b></td></tr>`).join('') : `<tr><td colspan="${4 + dates.length}" class="empty">No names match the filters.</td></tr>`}
        </tbody>
      </table></div>
      <p class="muted small">M = manual, E = edited, L = sent late.</p>`;
    $$('.grid-all th.sortable', body).forEach(h => h.addEventListener('click', () => {
      const c = h.dataset.sort;
      st.sort.all = [c, st.sort.all[0] === c ? -st.sort.all[1] : 1];
      renderAllBody();
    }));
    const u = $('#updated');
    if (u && st.loadedAt) u.textContent = 'Updated ' + tLabel(serverNow().time);
  }

  function exportAll() {
    const { dates, rows } = allRows();
    const aoa = [['Refiller Name', 'FMS Name', 'Area Manager Name'].concat(dates.map(dLabel), ['Days Registered'])];
    rows.forEach(r => aoa.push([r.name, r.fms, r.am].concat(dates.map(d => {
      const a = r.regs[d];
      if (!a) return 'Absent';
      const tags = [isManual(a) ? 'Manual' : '', isEdited(a) ? 'Edited' : '', a.late ? 'Sent late' : ''].filter(Boolean);
      return tLabel(a.time) + (tags.length ? ' (' + tags.join(', ') + ')' : '');
    }), [r.days])));
    exportFile(aoa, `Attendance_all_dates${filterSuffix()}`, 'All dates', [28, 22, 22].concat(dates.map(() => 16), [14]));
  }

  // ------------------------------------------------------------------ name list view
  function viewNames(v) {
    v.innerHTML = `
      <div class="panel">
        <h3>Add a name</h3>
        <form id="addForm" class="addform" autocomplete="off">
          <label class="fl fl-grow">Refiller name<input class="inp" name="r" required maxlength="120"></label>
          <label class="fl fl-grow">FMS name<input class="inp" name="f" list="dlFms" maxlength="120"></label>
          <label class="fl fl-grow">Area manager name<input class="inp" name="a" list="dlAm" maxlength="120"></label>
          <button class="btn btn-primary" type="submit">Add</button>
        </form>
        <datalist id="dlFms"></datalist><datalist id="dlAm"></datalist>
      </div>
      <div class="toolbar">
        <span id="namesCount"></span>
        <span class="tb-gap"></span>
        <label class="btn" for="importFile">Import from Excel or CSV</label>
        <input type="file" id="importFile" accept=".xlsx,.xls,.csv" hidden>
        <button type="button" class="btn" id="namesExport">Export to Excel</button>
      </div>
      <div id="namesBody"></div>`;
    $('#addForm').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const r = f.r.value.trim(), fm = f.f.value.trim(), a = f.a.value.trim();
      if (!r) return;
      if (st.names.some(n => norm(n[0]) === norm(r))) { toast(`${r} is already on the list.`, 'error'); return; }
      const b = $('button[type=submit]', f); b.disabled = true;
      try {
        await importOne(r, fm, a, 'Added by hand');
        toast(`${r} added.`);
        f.r.value = ''; f.r.focus();
        await loadData(true);
        renderNamesBody();
      } catch (err) { toast(err.message, 'error'); }
      b.disabled = false;
    });
    $('#importFile').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) startImport(file);
    });
    $('#namesExport').addEventListener('click', () => {
      const aoa = [['Refiller Name', 'FMS Name', 'Area Manager Name']].concat(namesRows().map(r => [r.name, r.fms, r.am]));
      exportFile(aoa, 'Name_list' + filterSuffix(), 'Names', [28, 22, 22]);
    });
    renderNamesBody();
  }

  function namesRows() {
    const rows = st.names.map(n => ({ name: n[0], fms: n[1], am: n[2], key: norm(n[0]) })).filter(personOk);
    const [col, dir] = st.sort.names;
    rows.sort((a, b) => dir * cmp(a[col], b[col]) || cmp(a.name, b.name));
    return rows;
  }

  function renderNamesBody() {
    const body = $('#namesBody');
    if (!body) return;
    $('#dlFms').innerHTML = fmsList('').map(f => `<option value="${esc(f)}">`).join('');
    $('#dlAm').innerHTML = amList().map(a => `<option value="${esc(a)}">`).join('');
    const rows = namesRows();
    const filtered = rows.length !== st.names.length;
    $('#namesCount').innerHTML = `<b>${st.names.length}</b> names on the list${filtered ? ` · <b>${rows.length}</b> match the filters` : ''}`;
    const [col, dir] = st.sort.names;
    const th = (c, label) => `<th class="sortable${col === c ? ' sorted' : ''}" data-sort="${c}">${label}<span class="arr">${col === c ? (dir > 0 ? '▲' : '▼') : ''}</span></th>`;
    body.innerHTML = `<div class="table-wrap"><table class="grid grid-names">
      <thead><tr>${th('name', 'Refiller Name')}${th('fms', 'FMS Name')}${th('am', 'Area Manager Name')}<th class="act">Actions</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => st.editing === r.key ? `<tr class="editing">
          <td data-label="Refiller"><input class="inp" id="eR" value="${esc(r.name)}"></td>
          <td data-label="FMS"><input class="inp" id="eF" list="dlFms" value="${esc(r.fms)}"></td>
          <td data-label="Area Manager"><input class="inp" id="eA" list="dlAm" value="${esc(r.am)}"></td>
          <td class="act"><button type="button" class="btn btn-sm btn-primary" data-act="save" data-key="${esc(r.key)}">Save</button><button type="button" class="btn btn-sm" data-act="cancel">Cancel</button></td></tr>`
        : `<tr><td data-label="Refiller" class="nm">${esc(r.name)}</td><td data-label="FMS">${esc(r.fms)}</td><td data-label="Area Manager">${esc(r.am)}</td>
          <td class="act"><button type="button" class="btn btn-sm" data-act="edit" data-key="${esc(r.key)}">Edit</button><button type="button" class="btn btn-sm btn-quiet" data-act="del" data-key="${esc(r.key)}">Delete</button></td></tr>`).join('')
        : '<tr><td colspan="4" class="empty">No names match the filters.</td></tr>'}</tbody></table></div>`;
    $$('.grid-names th.sortable', body).forEach(h => h.addEventListener('click', () => {
      const c = h.dataset.sort;
      st.sort.names = [c, st.sort.names[0] === c ? -st.sort.names[1] : 1];
      renderNamesBody();
    }));
    body.querySelector('tbody').addEventListener('click', async e => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const row = rows.find(r => r.key === b.dataset.key);
      if (b.dataset.act === 'edit') { st.editing = row.key; renderNamesBody(); $('#eR').focus(); }
      if (b.dataset.act === 'cancel') { st.editing = null; renderNamesBody(); }
      if (b.dataset.act === 'save') {
        const nr = $('#eR').value.trim(), nf = $('#eF').value.trim(), na = $('#eA').value.trim();
        if (!nr) { toast('Refiller name is required.', 'error'); return; }
        if (norm(nr) !== row.key && st.names.some(n => norm(n[0]) === norm(nr))) { toast(`${nr} is already on the list.`, 'error'); return; }
        b.disabled = true;
        try {
          // Not editName: see importOne. Delete the old row, then import the new one;
          // if the import fails, put the old row back.
          await call('deleteName', { r: row.name });
          try {
            await importOne(nr, nf, na, 'Edited by hand: ' + row.name);
          } catch (err) {
            try { await importOne(row.name, row.fms, row.am, 'Edit undone: ' + row.name); } catch (e2) { /* reported below */ }
            throw err;
          }
          st.editing = null;
          toast('Saved. Attendance already recorded is not changed.');
          await loadData(true);
          renderNamesBody();
        } catch (err) { toast(err.message, 'error'); b.disabled = false; }
      }
      if (b.dataset.act === 'del') {
        if (!(await confirmBox(`Delete ${row.name}?`, 'This removes the name from the list. Attendance already recorded is kept.', 'Delete', true))) return;
        try {
          await call('deleteName', { r: row.name });
          toast(`${row.name} deleted from the name list.`);
          await loadData(true);
          renderNamesBody();
        } catch (err) { toast(err.message, 'error'); }
      }
    });
  }

  // ------------------------------------------------------------------ import
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  let xlsxPromise = null;
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!xlsxPromise) {
      xlsxPromise = XLSX_URLS.reduce((p, url) => p.catch(() => loadScript(url)), Promise.reject())
        .then(() => window.XLSX)
        .catch(e => { xlsxPromise = null; throw e; });
    }
    return xlsxPromise;
  }

  function headerKey(s) { return String(s == null ? '' : s).toLowerCase().replace(/[_\s]+/g, ' ').trim(); }

  async function startImport(file) {
    let XLSX;
    try { XLSX = await loadXLSX(); } catch (e) {
      toast('Could not load the Excel reader. Check your internet connection and try again.', 'error');
      return;
    }
    let grid = null;
    try {
      const buf = await file.arrayBuffer();
      const isCsv = /\.csv$/i.test(file.name);
      const wb = isCsv ? XLSX.read(new TextDecoder('utf-8').decode(buf), { type: 'string' }) : XLSX.read(buf, { type: 'array' });
      for (const sn of wb.SheetNames) {
        const g = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: false, blankrows: false });
        if (findHeader(g)) { grid = g; break; }
      }
    } catch (e) {
      toast('Could not read that file. Save it as .xlsx or .csv and try again.', 'error');
      return;
    }
    const h = grid && findHeader(grid);
    if (!h) {
      openModal({
        title: 'Header row not found',
        html: '<p>The file needs a header row with these columns: <b>REFILLER NAME</b>, <b>SUPERVISOR NAME</b> (or <b>FMS NAME</b>) and <b>AREA MANAGER NAME</b>. They can be in any column.</p>'
      });
      return;
    }
    const parsed = [];
    for (let i = h.row + 1; i < grid.length; i++) {
      const line = grid[i] || [];
      const c = j => (j < 0 ? '' : String(line[j] == null ? '' : line[j]).replace(/\s+/g, ' ').trim());
      const r = c(h.r), f = c(h.f), a = c(h.a);
      if (!r && !f && !a) continue; // empty row
      parsed.push({ line: i + 1, r, f, a });
    }
    showImportPreview(file.name, parsed, h);
  }

  function findHeader(grid) {
    for (let i = 0; i < Math.min(grid.length, 30); i++) {
      const row = (grid[i] || []).map(headerKey);
      const r = row.findIndex(x => x === 'refiller name' || x === 'refiller' || x === 'refillers name' || x === "refiller's name");
      if (r < 0) continue;
      const f = row.findIndex(x => ['supervisor name', 'fms name', 'fms', 'supervisor'].includes(x));
      const a = row.findIndex(x => ['area manager name', 'area manager', 'am name'].includes(x));
      return { row: i, r, f, a };
    }
    return null;
  }

  function showImportPreview(fileName, parsed, h) {
    let mode = 'add';
    const existing = new Set(st.names.map(n => norm(n[0])));
    function analyse() {
      const seen = new Set(mode === 'add' ? existing : []);
      const add = [], dupList = [], dupFile = [], problems = [], warnings = [];
      const inFile = new Set();
      parsed.forEach(p => {
        if (!p.r) { problems.push(`Row ${p.line}: missing refiller name${p.f || p.a ? ` (${[p.f, p.a].filter(Boolean).join(' / ')})` : ''}`); return; }
        const k = norm(p.r);
        if (inFile.has(k)) { dupFile.push(`Row ${p.line}: ${p.r} appears more than once in the file`); return; }
        inFile.add(k);
        if (seen.has(k)) { dupList.push(p.r); return; }
        if (!p.f || !p.a) warnings.push(`Row ${p.line}: ${p.r} has no ${!p.f ? 'FMS' : 'area manager'} name`);
        add.push([p.r, p.f, p.a]);
      });
      return { add, dupList, dupFile, problems, warnings };
    }
    const render = m => {
      const x = analyse();
      const list = (arr, max = 8) => arr.length ? `<ul class="plist">${arr.slice(0, max).map(s => `<li>${esc(s)}</li>`).join('')}${arr.length > max ? `<li>…and ${arr.length - max} more</li>` : ''}</ul>` : '';
      m.body.innerHTML = `
        <p class="muted">File: ${esc(fileName)} · header found on row ${h.row + 1}${h.f < 0 ? ' · <b>no FMS/SUPERVISOR column found</b>' : ''}${h.a < 0 ? ' · <b>no AREA MANAGER column found</b>' : ''}</p>
        <div class="seg seg-wide">
          <button type="button" data-m="add" class="${mode === 'add' ? 'on' : ''}">Add to the current list</button>
          <button type="button" data-m="replace" class="${mode === 'replace' ? 'on' : ''}">Replace the whole list</button>
        </div>
        <table class="grid grid-mini"><tbody>
          <tr><td>Rows read</td><td class="num"><b>${parsed.length}</b></td></tr>
          <tr><td>Names that will be ${mode === 'add' ? 'added' : 'on the new list'}</td><td class="num"><b class="c-yes">${x.add.length}</b></td></tr>
          ${mode === 'add' ? `<tr><td>Duplicates (already on the list, skipped)</td><td class="num"><b>${x.dupList.length}</b></td></tr>` : ''}
          <tr><td>Repeated inside the file (skipped)</td><td class="num"><b>${x.dupFile.length}</b></td></tr>
          <tr><td>Rows with problems (skipped)</td><td class="num"><b class="${x.problems.length ? 'c-no' : ''}">${x.problems.length}</b></td></tr>
        </tbody></table>
        ${mode === 'replace' ? `<p class="st-warn">The current list of ${st.names.length} names will be replaced. Attendance already recorded is not changed.</p>` : ''}
        ${x.problems.length ? '<p><b>Problems</b></p>' + list(x.problems) : ''}
        ${x.dupFile.length ? '<p><b>Repeated in the file</b></p>' + list(x.dupFile, 5) : ''}
        ${x.warnings.length ? '<p><b>Will be added, but check these</b></p>' + list(x.warnings, 5) : ''}
        ${x.add.length ? `<p><b>First names to ${mode === 'add' ? 'add' : 'save'}</b></p>` + list(x.add.map(a => a.join(' · ')), 5) : ''}`;
      $$('[data-m]', m.body).forEach(b => b.addEventListener('click', () => { mode = b.dataset.m; render(m); }));
      return x;
    };
    openModal({
      title: 'Import preview',
      wide: true,
      actions: [
        { label: 'Cancel' },
        {
          label: 'Confirm import', cls: 'btn-primary', onClick: async m => {
            const x = analyse();
            if (!x.add.length) { m.err('There are no new names to import.'); return; }
            if (mode === 'replace' && !(window.confirm(`Replace the whole list (${st.names.length} names) with ${x.add.length} names from the file?`))) return;
            m.busy(true); m.err('');
            try {
              const r = await call('importNames', { mode, rows: x.add, fileName });
              closeModal();
              openModal({
                title: 'Import finished',
                html: `<table class="grid grid-mini"><tbody>
                  <tr><td>Added</td><td class="num"><b class="c-yes">${r.added}</b></td></tr>
                  <tr><td>Skipped (duplicates)</td><td class="num"><b>${r.skipped + x.dupList.length + x.dupFile.length}</b></td></tr>
                  <tr><td>Errors (rows with problems)</td><td class="num"><b>${r.errors + x.problems.length}</b></td></tr></tbody></table>`
              });
              await loadData(true);
              renderNamesBody();
            } catch (e) { m.busy(false); m.err(e.message); }
          }
        }
      ],
      onOpen: render
    });
  }

  // ------------------------------------------------------------------ manual register
  function viewManual(v) {
    v.innerHTML = `<div class="panel panel-narrow"><h3>Manual register</h3>
      <p class="muted">For people who could not register themselves. Works even while registration is closed.</p>
      <div id="manualForm"></div></div>`;
    manualForm($('#manualForm'), '', st.date || st.today, false);
  }

  function manualForm(root, name, date, inModal) {
    const now = serverNow();
    root.innerHTML = `
      <div class="fl">Refiller name
        <div class="pick"><input class="inp" id="mName" type="search" autocomplete="off" placeholder="Type to search" value="${esc(name)}">
        <ul class="pick-list" id="mList" hidden></ul></div></div>
      <div class="row2">
        <label class="fl">Date<input class="inp" id="mDate" type="date" value="${esc(date)}"></label>
        <label class="fl">Time<input class="inp" id="mTime" type="time" step="1" value="${esc(now.time)}"></label>
      </div>
      <p class="muted small">The time starts at the current server time (Philippine time). Change it to the time they actually arrived.</p>
      ${reasonHTML('mReason', MANUAL_REASONS)}
      ${inModal ? '' : '<p class="m-err" id="mErr" hidden></p><button type="button" class="btn btn-primary btn-wide" id="mSave">Mark present</button>'}`;
    wireReason(root);
    const inp = $('#mName', root), list = $('#mList', root);
    let chosen = name || '';
    inp.addEventListener('input', () => {
      chosen = '';
      const q = inp.value;
      if (!norm(q)) { list.hidden = true; return; }
      const found = st.names.filter(n => matchesQ(n[0], q)).sort((a, b) => cmp(a[0], b[0])).slice(0, 30);
      list.innerHTML = found.length ? found.map(n => `<li><button type="button" data-n="${esc(n[0])}">${esc(n[0])}<span class="muted"> · ${esc(n[1])}</span></button></li>`).join('') : '<li class="muted pad">No match</li>';
      list.hidden = false;
    });
    list.addEventListener('click', e => {
      const b = e.target.closest('button[data-n]');
      if (!b) return;
      chosen = b.dataset.n; inp.value = chosen; list.hidden = true;
    });
    const read = () => {
      const exact = st.names.find(n => norm(n[0]) === norm(inp.value));
      const nm = chosen || (exact ? exact[0] : '');
      return { name: nm, date: $('#mDate', root).value, time: $('#mTime', root).value, reason: readReason(root, 'mReason') };
    };
    const submit = async errFn => {
      const d = read();
      if (!d.name) return errFn('Pick a refiller from the list.');
      if (!d.date) return errFn('Choose a date.');
      if (!d.time) return errFn('Enter a time.');
      if (!d.reason) return errFn('Choose a reason (and type it if you picked Other).');
      const time = d.time.length === 5 ? d.time + ':00' : d.time;
      const ok = await confirmBox('Confirm', `Mark ${d.name} present on ${dLabel(d.date)} at ${tLabel(time)}?`, 'Mark present');
      if (!ok) return false;
      try {
        const r = await call('manual', { name: d.name, date: d.date, time, reason: d.reason });
        toast(`${d.name} marked present on ${r.dateLabel} at ${r.timeLabel} (Ref ${r.ref}).`);
        await loadData(true);
        return true;
      } catch (e) {
        if (e.code === 'already') {
          const rec = st.att.find(a => a.id === e.data.id) || { id: e.data.id, name: d.name, date: d.date, time: e.data.time };
          openModal({
            title: 'Already registered',
            html: `<p>${esc(d.name)} is already registered on ${esc(dLabel(d.date))} at ${esc(e.data.timeLabel)}.</p>`,
            actions: [{ label: 'Close' }, { label: 'Edit time', cls: 'btn-primary', onClick: () => openEditTime(rec) }]
          });
          return false;
        }
        openModal({ title: 'Could not save', html: `<p>${esc(e.message)}</p>` });
        return false;
      }
    };
    root._submit = submit;
    const saveBtn = $('#mSave', root);
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const errEl = $('#mErr', root);
        errEl.hidden = true;
        const done = await submit(msg => { errEl.textContent = msg; errEl.hidden = false; return false; });
        if (done) manualForm(root, '', $('#mDate', root) ? read().date : date, false);
      });
    }
  }

  function openManual(name, date) {
    openModal({
      title: name ? `Mark ${name} present` : 'Manual register',
      html: '<div id="mHolder"></div>',
      actions: [
        { label: 'Cancel' },
        {
          label: 'Mark present', cls: 'btn-primary', onClick: async m => {
            const root = $('#mHolder', m.el);
            const values = {
              name: $('#mName', root).value, date: $('#mDate', root).value, time: $('#mTime', root).value,
              reason: readReason(root, 'mReason')
            };
            m.err('');
            const ok = await root._submit(msg => { m.err(msg); return false; });
            // The confirm step replaces this window; if it was cancelled, bring the form back as it was.
            if (!ok && !st.modal) reopenManual(values);
          }
        }
      ],
      onOpen: m => manualForm($('#mHolder', m.el), name, date, true)
    });
  }
  function reopenManual(values) {
    openManual(values.name, values.date);
    const root = $('#mHolder');
    if (!root) return;
    $('#mTime', root).value = values.time;
    const r = values.reason.startsWith('Other: ') ? 'Other' : values.reason;
    const radio = $(`input[name="mReason"][value="${r}"]`, root);
    if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change')); }
    if (r === 'Other') $('.reason-other', root).value = values.reason.slice(7);
  }

  // ------------------------------------------------------------------ bulk
  function openBulk() {
    const keys = Array.from(st.selected);
    const people = allPeople().filter(p => keys.includes(p.key));
    if (!people.length) return;
    const now = serverNow();
    const defTime = st.date === now.date ? now.time : '08:00:00';
    const html = `<p>${people.length} people on <b>${esc(dLabel(st.date))}</b>:</p>
      <ul class="plist">${people.slice(0, 12).map(p => `<li>${esc(p.name)}</li>`).join('')}${people.length > 12 ? `<li>…and ${people.length - 12} more</li>` : ''}</ul>
      <label class="fl">Time (same for everyone)<input class="inp" id="bTime" type="time" step="1" value="${defTime}"></label>
      ${reasonHTML('bReason', MANUAL_REASONS)}`;
    openModal({
      title: 'Mark selected present',
      html,
      onOpen: m => wireReason(m.el),
      actions: [
        { label: 'Cancel' },
        {
          label: `Mark ${people.length} present`, cls: 'btn-primary', onClick: async m => {
            let time = $('#bTime', m.el).value;
            const reason = readReason(m.el, 'bReason');
            if (!time) { m.err('Enter a time.'); return; }
            if (!reason) { m.err('Choose a reason (and type it if you picked Other).'); return; }
            if (time.length === 5) time += ':00';
            if (!window.confirm(`Mark ${people.length} people present on ${dLabel(st.date)} at ${tLabel(time)}?`)) return;
            m.busy(true); m.err('');
            try {
              const r = await call('bulk', { names: people.map(p => p.name), date: st.date, time, reason });
              st.selected.clear();
              closeModal();
              openModal({
                title: 'Done',
                html: `<p><b class="c-yes">${r.added.length}</b> marked present.</p>` +
                  (r.skipped.length ? `<p>${r.skipped.length} skipped (already registered):</p><ul class="plist">${r.skipped.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : '') +
                  (r.unknown.length ? `<p>${r.unknown.length} not on the name list.</p>` : '')
              });
              await loadData(true);
            } catch (e) { m.busy(false); m.err(e.message); }
          }
        }
      ]
    });
  }

  // ------------------------------------------------------------------ edit time / remove
  function openEditTime(reg) {
    if (!reg) return;
    const cur = String(reg.time || '').slice(11) || '08:00:00';
    openModal({
      title: `Edit time: ${reg.name}`,
      html: `<p>Date: <b>${esc(dLabel(reg.date))}</b> · Current time: <b>${esc(tLabel(reg.time))}</b></p>
        <label class="fl">New time<input class="inp" id="eTime" type="time" step="1" value="${esc(cur)}"></label>
        ${reasonHTML('eReason', EDIT_REASONS)}`,
      onOpen: m => wireReason(m.el),
      actions: [
        { label: 'Cancel' },
        {
          label: 'Save new time', cls: 'btn-primary', onClick: async m => {
            let time = $('#eTime', m.el).value;
            const reason = readReason(m.el, 'eReason');
            if (!time) { m.err('Enter a time.'); return; }
            if (!reason) { m.err('Choose a reason (and type it if you picked Other).'); return; }
            if (time.length === 5) time += ':00';
            m.busy(true); m.err('');
            try {
              await call('editTime', { id: reg.id, time, reason });
              closeModal();
              toast(`Time changed for ${reg.name}.`);
              await loadData(true);
            } catch (e) { m.busy(false); m.err(e.message); }
          }
        }
      ]
    });
  }

  function openRemove(reg) {
    if (!reg) return;
    openModal({
      title: `Remove ${reg.name}'s registration?`,
      html: `<p>${esc(dLabel(reg.date))} at ${esc(tLabel(reg.time))} (Ref ${esc(reg.ref)}). The row goes back to “No”. The removal is kept in the audit log.</p>
        ${reasonHTML('rReason', REMOVE_REASONS)}`,
      onOpen: m => wireReason(m.el),
      actions: [
        { label: 'Cancel' },
        {
          label: 'Remove registration', cls: 'btn-danger', onClick: async m => {
            const reason = readReason(m.el, 'rReason');
            if (!reason) { m.err('Choose a reason (and type it if you picked Other).'); return; }
            m.busy(true); m.err('');
            try {
              await call('remove', { id: reg.id, reason });
              closeModal();
              toast(`Registration removed for ${reg.name}.`);
              await loadData(true);
            } catch (e) { m.busy(false); m.err(e.message); }
          }
        }
      ]
    });
  }

  // ------------------------------------------------------------------ clear attendance
  function openClear() {
    openModal({
      title: 'Clear attendance',
      html: `<p>This deletes attendance records. The name list is never touched. A copy is saved to the Backup tab first, and the action is recorded in the audit log.</p>
        <fieldset class="reason"><legend>What to clear</legend>
          <label class="chip"><input type="radio" name="cScope" value="date" checked><span>One date:</span></label>
          <input class="inp inp-inline" type="date" id="cDate" value="${esc(st.date || st.today)}">
          <label class="chip"><input type="radio" name="cScope" value="all"><span>All dates</span></label>
        </fieldset>
        <label class="fl">Type <b>CLEAR</b> to confirm<input class="inp" id="cConfirm" autocomplete="off" autocapitalize="characters"></label>`,
      actions: [
        { label: 'Cancel' },
        {
          label: 'Clear attendance', cls: 'btn-danger', onClick: async m => {
            const scope = $('input[name=cScope]:checked', m.el).value;
            const date = $('#cDate', m.el).value;
            if ($('#cConfirm', m.el).value.trim() !== 'CLEAR') { m.err('Type CLEAR (in capital letters) to confirm.'); return; }
            if (scope === 'date' && !date) { m.err('Choose a date.'); return; }
            m.busy(true); m.err('');
            try {
              const r = await call('clear', { scope, date, confirm: 'CLEAR' });
              closeModal();
              toast(`Cleared ${r.removed} attendance record${r.removed === 1 ? '' : 's'}.`);
              st.selected.clear();
              await loadData(true);
            } catch (e) { m.busy(false); m.err(e.message); }
          }
        }
      ]
    });
  }

  // ------------------------------------------------------------------ audit log
  function viewAudit(v) {
    v.innerHTML = `
      <div class="toolbar">
        <label class="fl fl-grow">Search the audit log<input class="inp" id="auQ" type="search" placeholder="Name, action, reason…" value="${esc(st.auditQ)}"></label>
        <span class="tb-gap"></span>
        <button type="button" class="btn" id="auRefresh">Refresh</button>
        <button type="button" class="btn" id="auExport">Export to Excel</button>
      </div>
      <div id="auBody"><p class="muted">Loading…</p></div>`;
    $('#auQ').addEventListener('input', e => { st.auditQ = e.target.value; renderAudit(); });
    $('#auRefresh').addEventListener('click', loadAudit);
    $('#auExport').addEventListener('click', () => {
      const aoa = [['Action Date & Time', 'Action Type', 'Refiller Name', 'Attendance Date', 'Old Value', 'New Value', 'Reason']].concat(auditRows());
      exportFile(aoa, 'Audit_log', 'Audit Log', [22, 24, 26, 14, 30, 30, 36]);
    });
    loadAudit();
  }
  async function loadAudit() {
    try {
      const r = await call('audit');
      st.audit = r.rows;
      renderAudit();
    } catch (e) { const b = $('#auBody'); if (b) b.innerHTML = `<p class="c-no">${esc(e.message)}</p>`; }
  }
  function auditRows() {
    const q = norm(st.auditQ);
    return (st.audit || []).filter(r => !q || q.split(' ').every(t => norm(r.join(' ')).includes(t)));
  }
  function renderAudit() {
    const b = $('#auBody');
    if (!b || !st.audit) return;
    const rows = auditRows();
    b.innerHTML = `<p class="muted">${rows.length} of ${st.audit.length} entries, newest first</p>
      <div class="table-wrap"><table class="grid grid-audit"><thead><tr>
      <th class="num">Date &amp; Time</th><th>Action</th><th>Refiller</th><th>Attendance Date</th><th>Old Value</th><th>New Value</th><th>Reason</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr><td class="num" data-label="When">${esc(dtLabel(r[0]))}</td><td data-label="Action"><b>${esc(r[1])}</b></td><td data-label="Refiller">${esc(r[2])}</td>
        <td data-label="Date">${esc(dLabel(r[3]) || r[3])}</td><td data-label="Old">${esc(r[4])}</td><td data-label="New">${esc(r[5])}</td><td data-label="Reason">${esc(r[6])}</td></tr>`).join('')
        : '<tr><td colspan="7" class="empty">No entries.</td></tr>'}</tbody></table></div>`;
  }

  // ------------------------------------------------------------------ settings
  function viewSettings(v) {
    const s = st.settings;
    v.innerHTML = `
      <div class="panel panel-narrow">
        <h3>Active period</h3>
        <p class="muted">Registration only works between these dates (unless Test mode is on).</p>
        <div class="row2">
          <label class="fl">Start date<input class="inp" type="date" id="sStart" value="${esc(s.startDate)}"></label>
          <label class="fl">End date<input class="inp" type="date" id="sEnd" value="${esc(s.endDate)}"></label>
        </div>
        <button type="button" class="btn btn-sm" id="sFive">Set end date to 5 days from the start</button>

        <h3>Daily opening hours</h3>
        <p class="muted">Used only in Automatic mode. Leave both empty for no daily limit.</p>
        <div class="row2">
          <label class="fl">Opening time<input class="inp" type="time" id="sOpen" value="${esc(s.openTime)}"></label>
          <label class="fl">Closing time<input class="inp" type="time" id="sClose" value="${esc(s.closeTime)}"></label>
        </div>
        <button type="button" class="btn btn-sm" id="sNoHours">No daily limit</button>

        <h3>Test mode</h3>
        <label class="switch"><input type="checkbox" id="sTest"${s.testMode ? ' checked' : ''}><span>Test mode: registration works on any date, and phones show “TEST MODE”.</span></label>

        <h3>Message when closed</h3>
        <input class="inp" id="sMsg" maxlength="300" value="${esc(s.closedMessage || '')}" placeholder="e.g. Registration has ended. Please see your FMS.">

        <p class="m-err" id="sErr" hidden></p>
        <button type="button" class="btn btn-primary btn-wide" id="sSave">Save settings</button>
      </div>
      <div class="panel panel-narrow">
        <h3>Backup</h3>
        <p class="muted">A copy of the Attendance tab is made every hour while the site is active (Backup tab, plus a separate “Attendance Backups” file in your Google Drive).</p>
        <button type="button" class="btn" id="sBackup">Make a backup copy now</button>
      </div>
      <div class="panel panel-narrow panel-danger">
        <h3>Clear test data</h3>
        <p class="muted">Deletes attendance for one date or all dates. The name list is not touched.</p>
        <button type="button" class="btn btn-danger" id="sClear">Clear attendance…</button>
      </div>`;
    $('#sFive').addEventListener('click', () => { const a = $('#sStart').value; if (a) $('#sEnd').value = addDays(a, 4); });
    $('#sNoHours').addEventListener('click', () => { $('#sOpen').value = ''; $('#sClose').value = ''; });
    $('#sClear').addEventListener('click', openClear);
    $('#sBackup').addEventListener('click', async e => {
      e.target.disabled = true;
      try { await call('backupNow'); toast('Backup copy made.'); } catch (err) { toast(err.message, 'error'); }
      e.target.disabled = false;
    });
    $('#sSave').addEventListener('click', async e => {
      const err = $('#sErr');
      err.hidden = true;
      const ns = {
        startDate: $('#sStart').value, endDate: $('#sEnd').value,
        openTime: $('#sOpen').value.slice(0, 5), closeTime: $('#sClose').value.slice(0, 5),
        testMode: $('#sTest').checked, closedMessage: $('#sMsg').value.trim(), mode: st.settings.mode
      };
      e.target.disabled = true;
      try {
        await call('saveSettings', { settings: ns });
        toast('Settings saved. Phones update within about 30 seconds.');
        await loadData(true);
      } catch (x) { err.textContent = x.message; err.hidden = false; }
      e.target.disabled = false;
    });
  }

  // ------------------------------------------------------------------ export
  async function exportFile(aoa, base, sheetName, widths) {
    try {
      const XLSX = await loadXLSX();
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
      ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, aoa.length - 1), c: aoa[0].length - 1 } }) };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
      XLSX.writeFile(wb, base + '.xlsx');
    } catch (e) {
      // Fallback: CSV (opens in Excel)
      const csv = '﻿' + aoa.map(r => r.map(c => {
        const s = String(c == null ? '' : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = base + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      toast('Excel library could not load, so a CSV file was downloaded instead (it opens in Excel).');
    }
  }

  // ------------------------------------------------------------------ start
  async function start(opts) {
    A = opts;
    esc = opts.esc;
    norm = opts.norm;
    try { const f = JSON.parse(sessionStorage.getItem('aa_filters') || 'null'); if (f) st.f = Object.assign(st.f, f); } catch (e) { }
    let tab = 'att';
    try { tab = sessionStorage.getItem('aa_tab') || 'att'; } catch (e) { }
    renderShell();
    $('#view').innerHTML = '<p class="muted">Loading…</p>';
    await loadData(false);
    if (!st.today) { $('#view').innerHTML = '<p class="c-no">Could not load data. Check your connection, then press F5 / reload.</p>'; }
    setTab(tab);
    startTimer();
    loadXLSX().catch(() => { });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !st.modal) loadData(true); });
  }

  window.AdminApp = { start };
})();
