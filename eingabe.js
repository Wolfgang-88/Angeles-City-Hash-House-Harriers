// Add Run form
// - Members: add, change and delete upcoming runs (today or later) directly in run.js on GitHub, like a
//   moderator (member password, set up by the webmaster on github-setup.html; "memberPassword" in Clerk
//   unlocks automatically). With MEMBER_CAN_EDIT = false only new runs are saved directly. Without member access on GitHub everything is sent to the db as before.
// - Webmaster ("role": "webmaster" in Clerk): saves directly to run.js and can
//   import the entries sent by members ("Einträge übernehmen")
// - Moderator ("role": "moderator" in Clerk): like the webmaster, saves and imports
//   directly into run.js on GitHub (moderator password, set up by the webmaster
//   on github-setup.html; if "moderatorPassword" (webmaster: "webmasterPassword") is set in Clerk it unlocks
//   automatically) – but without "Set up GitHub" / "Set up db"
// - Only upcoming runs can be added, changed or deleted – past runs are locked
// - Hasher list (Webmaster only): a new ACH3_Webpage.js is uploaded to GitHub with the same access code.
// - Events (Webmaster / Moderator): saved to Upcoming_Events.js on GitHub with the same access code.
//   An event with the same date as an existing one is loaded and can be edited or deleted.
(function () {
  var form = document.getElementById('runForm');
  var err = document.getElementById('err');
  var $ = function (id) { return document.getElementById(id); };

  // Logged-in user from Clerk (clerk-auth.js), set in eingabe.html before this file is loaded
  var who = MEMBER.name;
  if (who) $('hello').textContent = 'Logged in as ' + who;

  var isWebmaster = MEMBER.role === 'webmaster';
  var isModerator = MEMBER.role === 'moderator';
  var canPublish = isWebmaster || isModerator;   // saves everything directly, imports, hare list, events
  // false: members save only NEW runs directly; changes and deletions go to the webmaster for approval.
  // true:  members may also change and delete upcoming runs directly.
  var MEMBER_CAN_EDIT = true;
  var ghRole = isWebmaster ? 'webmaster' : isModerator ? 'moderator' : 'member';
  var roleName = isWebmaster ? 'Webmaster' : isModerator ? 'Moderator' : 'Member';
  var onlyNew = !canPublish && !MEMBER_CAN_EDIT; // existing runs: only with approval
  // GitHub access for this role is set up (github-setup.html): save run.js directly on GitHub
  function useGitHub() { return typeof GITHUB !== 'undefined' && GITHUB.configured(ghRole); }

  // ---------- Popup (same look as the Log In window) ----------
  function popup(title, text, buttons) {
    return new Promise(function (resolve) {
      var d = document.createElement('dialog');
      d.className = 'modal';
      var h = document.createElement('h2'); h.textContent = title;
      var box = document.createElement('div'); box.className = 'panel';
      String(text).split('\n').forEach(function (line, i) {
        var p = document.createElement('p'); p.textContent = line;
        if (i) p.style.marginTop = '8px';
        box.appendChild(p);
      });
      var bar = document.createElement('div'); bar.className = 'buttons';
      buttons.forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn ' + (b.cls || ''); btn.textContent = b.label;
        btn.addEventListener('click', function () { d.close(); d.remove(); resolve(b.value); });
        bar.appendChild(btn);
      });
      box.appendChild(bar);
      d.appendChild(h); d.appendChild(box);
      d.addEventListener('cancel', function (e) { e.preventDefault(); }); // no closing with Esc
      document.body.appendChild(d);
      d.showModal();
    });
  }
  var OK = [{ label: 'OK', value: 1 }];

  // Asks for the webmaster password and unlocks GitHub for this browser tab.
  // Returns true when unlocked, false when cancelled.
  // "memberPassword" / "moderatorPassword" / "webmasterPassword" from Clerk – unlocks automatically, no dialog
  var autoPw = MEMBER.githubPassword;
  var autoTried = null; // Promise of the automatic unlock (only tried once per page)
  function autoUnlock() {
    if (!autoPw || !useGitHub()) return Promise.resolve(false);
    if (GITHUB.unlocked()) return Promise.resolve(true);
    if (!autoTried) autoTried = GITHUB.unlock(autoPw, ghRole).then(function () { return true; }, function (x) {
      if (isOffline(x)) autoTried = null; // try again next time
      else console.warn(ghRole + 'Password in Clerk does not match:', msgOf(x));
      return false;
    });
    return autoTried;
  }
  async function ensureUnlocked() {
    if (GITHUB.unlocked()) return true;
    if (await autoUnlock()) return true;
    return askPassword();
  }
  function askPassword() {
    return new Promise(function (resolve) {
      var d = document.createElement('dialog');
      d.className = 'modal';
      d.innerHTML = '<h2>' + roleName + ' password</h2><form class="panel form" autocomplete="off">' +
        '<p>To save on GitHub, please enter the ' + roleName + ' password (once per session).</p>' +
        '<input type="password" aria-label="' + roleName + ' password" style="margin-top:10px" autocomplete="current-password">' +
        '<p class="err" role="alert"></p>' +
        '<div class="buttons"><button class="btn" type="submit">Unlock</button>' +
        '<button class="btn ghost" type="button">Cancel</button></div></form>';
      var f = d.querySelector('form'), inp = d.querySelector('input'), e = d.querySelector('.err');
      var btns = d.querySelectorAll('button');
      function done(v) { d.close(); d.remove(); resolve(v); }
      btns[1].addEventListener('click', function () { done(false); });
      f.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        if (!inp.value) return;
        btns[0].disabled = true; e.textContent = 'Checking …';
        try { await GITHUB.unlock(inp.value, ghRole); done(true); }
        catch (x) { e.textContent = msgOf(x); inp.select(); }
        finally { btns[0].disabled = false; }
      });
      d.addEventListener('cancel', function (ev) { ev.preventDefault(); });
      document.body.appendChild(d);
      d.showModal();
      inp.focus();
    });
  }
  // No internet: the browsers report this as TypeError "Failed to fetch" (Chrome/Edge),
  // "NetworkError when attempting to fetch resource" (Firefox) or "Load failed" (Safari)
  function isOffline(e) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    var m = e && e.message ? String(e.message) : '';
    return e instanceof TypeError && /failed to fetch|networkerror|load failed|network request failed/i.test(m);
  }
  var OFFLINE_MSG = 'No internet connection – please try again later.';
  function msgOf(e) { return isOffline(e) ? OFFLINE_MSG : e && e.message ? e.message : String(e); }

  // ---------- Date helpers ----------
  function validDate(s) { // exactly DD/MM/YYYY and a real calendar day
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (!m) return false;
    var d = +m[1], mo = +m[2], y = +m[3];
    var dt = new Date(y, mo - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
  }
  // Date of a stored run -> 20261024; tolerant like runs-view.js (spaces/tabs, MM/DD/YYYY)
  function key(s) {
    var m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(String(s || '').trim());
    if (!m) return 0;
    var d = +m[1], mo = +m[2], y = +m[3];
    if (mo > 12 && d <= 12) { var t = d; d = mo; mo = t; }
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return 0;
    return y * 10000 + mo * 100 + d;
  }
  function todayKey() { var n = new Date(); return n.getFullYear() * 10000 + (n.getMonth() + 1) * 100 + n.getDate(); }
  function isPastRun(r) { var k = key(r && r.date); return k > 0 && k < todayKey(); }
  var MAX_YEARS_AHEAD = 2;
  // Returns an error text, or '' if the date is fine (valid, today or later, not too far ahead)
  function dateError(s) {
    if (!s) return 'Please enter the date (DD/MM/YYYY).';
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return 'Please enter the date as DD/MM/YYYY, e.g. 01/11/2026.';
    if (!validDate(s)) {
      var mo = +s.slice(3, 5);
      if (mo < 1 || mo > 12) return s + ' is not a valid date (month ' + s.slice(3, 5) + ' does not exist). Format: DD/MM/YYYY.';
      return s + ' is not a valid date (day ' + s.slice(0, 2) + ' does not exist in month ' + s.slice(3, 5) + ').';
    }
    var k = key(s);
    if (k < todayKey()) return s + ' is in the past. Only upcoming runs can be added or edited.';
    if (Math.floor(k / 10000) > new Date().getFullYear() + MAX_YEARS_AHEAD) return s + ' is too far in the future – please check the year.';
    return '';
  }
  function pastMsg(r) {
    return r.hash + ' #' + r.number + ' (' + (String(r.date || '').trim()) + ') is a past run. Past runs cannot be edited or deleted.';
  }

  // Auto-insert the slashes while typing (24102026 -> 24/10/2026)
  $('date').addEventListener('input', function (e) {
    if (e.inputType && e.inputType.indexOf('delete') === 0) return;
    var v = this.value.replace(/[^\d]/g, '').slice(0, 8);
    if (v.length > 4) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
    else if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
    this.value = v;
  });

  // Check the date as soon as the field is left
  $('date').addEventListener('blur', function () {
    var v = this.value.trim();
    var msg = v ? dateError(v) : '';
    this.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) err.textContent = msg;
    else if (/date|DD\/MM\/YYYY/.test(err.textContent)) err.textContent = '';
  });

  // ---------- Picture of a run (only with GitHub access) ----------
  // The picture is made smaller in the browser and uploaded as its own file to
  // Bilder/Runs/ on GitHub; run.js only stores its path in "image".
  var PIC_DIR = 'Bilder/Runs/', PIC_MAX = 1000, PIC_QUALITY = 0.8;
  var pic = { existing: null, blob: null, url: null, remove: false };

  function picShow() {
    var img = $('picPreview'), has = false;
    // Size set here as well, so the preview stays small even if the browser still has an old style.css
    img.style.maxWidth = '220px'; img.style.maxHeight = '180px'; img.style.width = 'auto'; img.style.height = 'auto';
    img.style.borderRadius = '10px';
    img.onerror = null;
    if (pic.blob) { img.src = pic.url; has = true; }
    else if (pic.existing && !pic.remove) {
      has = true;
      img.onerror = function () { // not on this website yet (GitHub Pages is still updating): show it from GitHub
        img.onerror = function () { img.hidden = true; };
        img.src = 'https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + pic.existing.split('/').map(encodeURIComponent).join('/');
      };
      img.src = pic.existing;
    }
    img.hidden = !has;
    $('picRemove').hidden = !has;
    $('picChoose').textContent = has ? 'Replace picture' : 'Choose picture';
  }
  function picClearNew() {
    if (pic.url) URL.revokeObjectURL(pic.url);
    pic.blob = null; pic.url = null; $('picFile').value = '';
  }
  function picReset() { picClearNew(); pic.existing = null; pic.remove = false; picShow(); }
  function picSetExisting(path) { picClearNew(); pic.existing = path || null; pic.remove = false; picShow(); }

  function loadImage(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { res(im); setTimeout(function () { URL.revokeObjectURL(u); }, 0); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('bad image')); };
      im.src = u;
    });
  }
  // Any photo -> JPEG, longest side at most PIC_MAX px (rotation of phone photos is respected)
  async function shrink(file) {
    var src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { src = await loadImage(file); }
    var w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    var s = Math.min(1, PIC_MAX / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // transparent PNGs get a white background
    ctx.drawImage(src, 0, 0, c.width, c.height);
    if (src.close) src.close();
    return new Promise(function (res, rej) {
      c.toBlob(function (b) { b ? res(b) : rej(new Error('The picture could not be converted.')); }, 'image/jpeg', PIC_QUALITY);
    });
  }
  function blobB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1]); };
      r.onerror = function () { rej(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function picPath(run) {
    var n = new Date();
    var stamp = n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate()) + '-' + pad2(n.getHours()) + pad2(n.getMinutes()) + pad2(n.getSeconds());
    var hash = run.hash.split(' ')[0].replace(/[^\w-]/g, '');
    var num = String(run.number).replace(/[^\w-]/g, '') || 'run';
    return PIC_DIR + hash + '-' + num + '-' + stamp + '.jpg';
  }
  function pad2(x) { return (x < 10 ? '0' : '') + x; }

  $('picFile').addEventListener('change', async function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var note = $('picNote');
    note.textContent = 'Preparing the picture …';
    try {
      var b = await shrink(f);
      picClearNew();
      pic.blob = b; pic.url = URL.createObjectURL(b); pic.remove = false;
      note.textContent = 'New picture (' + Math.round(b.size / 1024) + ' KB) – it is uploaded when you click Save.';
    } catch (e) {
      this.value = '';
      note.textContent = 'This picture could not be read. Please use a JPG or PNG photo.';
    }
    picShow();
  });
  $('picRemove').addEventListener('click', function () {
    var hadNew = !!pic.blob;
    picClearNew();
    if (!hadNew && pic.existing) pic.remove = true;
    $('picNote').textContent = pic.remove ? 'The picture will be removed when you click Save.' :
      'One picture per run. It is made smaller automatically and shown with "Next run" and "Upcoming runs".';
    picShow();
  });

  // Deletes pictures that are no longer used by any run (after run.js was saved)
  async function cleanupImages(before, after) {
    if (!before || typeof GITHUB === 'undefined') return;
    var used = {};
    after.forEach(function (r) { if (r.image) used[r.image] = 1; });
    var gone = {};
    before.forEach(function (r) { if (r.image && !used[r.image] && r.image.indexOf(PIC_DIR) === 0) gone[r.image] = 1; });
    for (var p in gone) {
      try { await GITHUB.remove(p, 'Picture removed: ' + p + (who ? ' (' + who + ')' : '')); } catch (e) { console.warn('Picture not deleted:', p, e); }
    }
  }

  // ---------- run.js text ----------
  function fileText(runs) {
    runs = runs.slice().sort(function (a, b) {
      return a.hash === b.hash ? key(a.date) - key(b.date) : (a.hash < b.hash ? -1 : 1);
    });
    return '// Run list – written by the "Add Run" form (eingabe.html).\n' +
           'var RUNS = ' + JSON.stringify(runs, null, 2) + ';\n';
  }
  function parseRuns(text) {
    try { var r = new Function(text + '\n;return typeof RUNS !== "undefined" ? RUNS : [];')(); return Array.isArray(r) ? r : []; }
    catch (e) { return null; }
  }
  function findRun(runs, run) {
    return runs.findIndex(function (r) { return r.hash === run.hash && String(r.number) === String(run.number); });
  }

  // ---------- Remember chosen files/folders between visits (IndexedDB) ----------
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('achhh', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function getHandle(name) {
    return idb().then(function (d) {
      return new Promise(function (res) {
        var q = d.transaction('kv').objectStore('kv').get(name);
        q.onsuccess = function () { res(q.result || null); };
        q.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function setHandle(h, name) {
    return idb().then(function (d) {
      return new Promise(function (res) {
        var t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(h, name);
        t.oncomplete = res; t.onerror = res;
      });
    }).catch(function () {});
  }
  async function permitted(h, ask) {
    try {
      var p = await h.queryPermission({ mode: 'readwrite' });
      if (p !== 'granted' && ask) p = await h.requestPermission({ mode: 'readwrite' });
      return p === 'granted';
    } catch (e) { return false; }
  }

  var canWrite = 'showOpenFilePicker' in window;

  // run.js in the website folder
  async function runFileHandle() {
    var h = await getHandle('runFile');
    if (h && await permitted(h, true)) {
      try { await h.getFile(); if (h.name.toLowerCase() === 'run.js') return h; } catch (e) {} // renamed or moved: pick again
    }
    var go = await popup('Select run.js',
      'Please select the file run.js in the website folder (only once).',
      [{ label: 'Select run.js', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
    if (!go) return null;
    try {
      h = (await window.showOpenFilePicker({ types: [{ description: 'run.js', accept: { 'text/javascript': ['.js'] } }] }))[0];
    } catch (e) { return null; }
    if (h.name.toLowerCase() !== 'run.js') {
      await popup('Wrong file', 'Please select the file run.js.', OK);
      return null;
    }
    if (!(await permitted(h, true))) return null;
    await setHandle(h, 'runFile');
    return h;
  }

  // Copy of run.js on the Desktop
  async function desktopHandle() {
    var h = await getHandle('desktopFile');
    if (h && await permitted(h, true)) return h;
    var go = await popup('Copy to the Desktop',
      'run.js is also saved on the Desktop.\nPlease confirm the location once (Desktop, file name run.js).',
      [{ label: 'Choose Desktop', value: true }, { label: 'Not now', value: false, cls: 'ghost' }]);
    if (!go) return null;
    try {
      h = await window.showSaveFilePicker({
        suggestedName: 'run.js', startIn: 'desktop',
        types: [{ description: 'run.js', accept: { 'text/javascript': ['.js'] } }]
      });
    } catch (e) { return null; }
    await setHandle(h, 'desktopFile');
    return h;
  }

  async function writeFile(handle, text) {
    var w = await handle.createWritable();
    await w.write(text);
    await w.close();
  }

  // Webmaster: write run.js (+ Desktop copy); without file access: download
  async function writeRuns(handle, runs) {
    var text = fileText(runs);
    if (handle) {
      await writeFile(handle, text);
      try {
        var dh = await desktopHandle();
        if (dh) await writeFile(dh, text);
      } catch (e) {
        await popup('Desktop copy failed', 'run.js has been saved, but the copy on the Desktop has not.\n' + msgOf(e), OK);
      }
    } else {
      download('run.js', text, 'text/javascript');
    }
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- Save (only with the Save button – Enter does not save) ----------
  form.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') e.preventDefault();
  });
  var saveBtn = $('saveBtn'), delBtn = $('delBtn'), busy = false;
  function setBusy(on) {
    busy = on;
    saveBtn.disabled = on;
    delBtn.disabled = on;
    saveBtn.textContent = on ? 'Saving …' : 'Save';
  }
  function resetForm() {
    FIELDS.forEach(function (id) { $(id).value = ''; });
    clearLoaded();
    picReset();
    $('picNote').textContent = 'One picture per run. It is made smaller automatically and shown with "Next run" and "Upcoming runs".';
    $('number').focus();
  }

  // ---------- Load an existing run when its Hash Number is typed ----------
  // Source: run.js on GitHub (always the current version).
  // Only if GitHub cannot be reached: run.js on this computer / the run list of this page.
  var GH_REPO = 'Wolfgang-88/Angeles-City-Hash-House-Harriers', GH_BRANCH = 'main', GH_FILE = 'run.js';
  // GitHub API: delivers the current file (no 5-minute cache like raw.githubusercontent.com)
  var GH_API_URL = 'https://api.github.com/repos/' + GH_REPO + '/contents/' + GH_FILE + '?ref=' + GH_BRANCH;
  // Fallback if the API refuses (limit: 60 requests per hour) – may be up to 5 minutes old
  var GH_RAW_URL = 'https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + GH_FILE;
  var FIELDS = ['date', 'location', 'remarks', 'hare'];
  var loadedKey = null;   // "<hash>#<number>" of the run currently shown in the form
  var loadedVals = null;  // field values as loaded (to see if the user changed them)
  var skipKey = null;     // run the user chose not to load ("Keep my input")
  var askingKey = null;   // run for which the "Load?" popup is open
  var lookupSeq = 0, lookupTimer = null;

  function runKey(hash, number) { return hash + '#' + String(number).trim(); }
  function fieldVals() { var v = {}; FIELDS.forEach(function (id) { v[id] = $(id).value; }); return v; }
  function anyInput() { return FIELDS.some(function (id) { return $(id).value.trim() !== ''; }); }
  function unchangedSinceLoad() {
    if (!loadedVals) return false;
    return FIELDS.every(function (id) { return $(id).value === loadedVals[id]; });
  }
  // Member with an existing run: the change is sent for approval, which does not include pictures
  function picAllow(on) { $('picBox').hidden = !useGitHub() || (onlyNew && !on); }
  function showLoaded(text) { var el = $('loaded'); el.textContent = text; el.hidden = !text; }
  function clearLoaded() { loadedKey = null; loadedVals = null; skipKey = null; showLoaded(''); delBtn.hidden = true; setLocked(false); picAllow(true); pic.existing = null; pic.remove = false; picShow(); }
  // Past run typed in: form is locked (no Save), only another number can be entered
  function setLocked(on) {
    form.classList.toggle('locked', on);
    FIELDS.forEach(function (id) { $(id).disabled = on; });
    $('picFile').disabled = on; $('picRemove').disabled = on;
    $('picChoose').classList.toggle('disabled', on);
    saveBtn.disabled = on || busy;
  }

  // run.js from GitHub. Kept for 20 s so typing does not cause a download for
  // every key. Returns the run list, or null if GitHub is not reachable.
  var online = { at: 0, runs: null, pending: null };
  function b64utf8(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  function fromApi() {
    // Webmaster with access code: read with the code (no limit of 60 requests per hour)
    if (useGitHub() && GITHUB.unlocked()) return GITHUB.read(GH_FILE).then(function (f) { return f.text; });
    return fetch(GH_API_URL + '&t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { if (!j || !j.content) throw new Error('no content'); return b64utf8(j.content); });
  }
  function fromRaw() {
    return fetch(GH_RAW_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
  }
  function onlineRuns(fresh) {
    if (!fresh && online.runs && Date.now() - online.at < 20000) return Promise.resolve(online.runs);
    if (online.pending) return online.pending;
    online.pending = fromApi().catch(fromRaw)
      .then(function (t) { var r = parseRuns(t); if (!r) throw new Error('run.js unreadable'); online.runs = r; online.at = Date.now(); return r; })
      .catch(function () { return null; })
      .then(function (r) { online.pending = null; return r; });
    return online.pending;
  }

  async function localRuns() {
    if (isWebmaster && canWrite) {
      try {
        var h = await getHandle('runFile');
        if (h && await permitted(h, false)) { // no prompt while typing
          var r = parseRuns(await (await h.getFile()).text());
          if (r) return r;
        }
      } catch (e) {}
    }
    return (typeof RUNS !== 'undefined' && Array.isArray(RUNS)) ? RUNS : [];
  }

  // Returns { run, online: true|false } – run is null if the number does not exist
  async function findExisting(hash, number) {
    var q = { hash: hash, number: number };
    var on = await onlineRuns();
    if (on) { var i = findRun(on, q); return { run: i >= 0 ? on[i] : null, online: true }; }
    var loc = await localRuns(); // GitHub not reachable
    var j = findRun(loc, q);
    return { run: j >= 0 ? loc[j] : null, online: false };
  }

  function fill(run, isOnline) {
    FIELDS.forEach(function (id) { $(id).value = run[id] == null ? '' : String(run[id]); });
    pic.existing = run.image || null; pic.remove = false; picShow(); // a newly chosen picture stays
    loadedKey = runKey(run.hash, run.number);
    loadedVals = fieldVals();
    skipKey = null;
    showLoaded(run.hash + ' #' + run.number + ' already exists – the data has been loaded from ' +
      (isOnline ? 'run.js on GitHub' : 'the local run.js (GitHub could not be reached)') + '. Edit the fields and click Save.' +
      (onlyNew ? ' Changes to an existing run are sent to the webmaster for approval.' : ''));
    delBtn.hidden = false;
    if (onlyNew) { picClearNew(); picAllow(false); }
  }

  async function lookup() {
    var seq = ++lookupSeq;
    var hash = $('hash').value, number = $('number').value.trim();
    var k = runKey(hash, number);
    if (k === loadedKey || k === skipKey || k === askingKey) return;

    var found = null;
    if (number) {
      found = await findExisting(hash, number);
      if (seq !== lookupSeq) return; // a newer lookup has started meanwhile
    }
    var run = found && found.run;

    // A past run was shown before: empty the form again and unlock it
    if (form.classList.contains('locked')) {
      FIELDS.forEach(function (id) { $(id).value = ''; });
      clearLoaded();
    }

    if (run && isPastRun(run)) {
      // Past run: do not load it for editing
      if (loadedKey && unchangedSinceLoad()) FIELDS.forEach(function (id) { $(id).value = ''; });
      clearLoaded();
      FIELDS.forEach(function (id) { $(id).value = id === 'date' ? String(run.date || '').trim() : ''; });
      showLoaded(pastMsg(run) + ' Please enter the number of an upcoming run or a new run.');
      setLocked(true);
      return;
    }

    if (run) {
      // Form holds the user's own input (not a loaded run): ask before replacing it
      if (anyInput() && !unchangedSinceLoad()) {
        askingKey = k;
        var load = await popup('Run already exists',
          hash + ' #' + number + ' already exists (' + (run.date || 'no date') + ').\nLoad the stored data into the form? Your current input will be replaced.',
          [{ label: 'Load', value: true }, { label: 'Keep my input', value: false, cls: 'ghost' }]);
        askingKey = null;
        if (k !== runKey($('hash').value, $('number').value)) return; // number changed meanwhile
        if (!load) {
          loadedKey = null; loadedVals = null; skipKey = k; delBtn.hidden = true;
          showLoaded(hash + ' #' + number + ' already exists – saving will overwrite it with your input' +
            (onlyNew ? ' after approval by the webmaster.' : '.'));
          if (onlyNew) { picClearNew(); picShow(); picAllow(false); }
          return;
        }
      }
      fill(run, found.online);
    } else {
      // Number not found: remove the data of a previously loaded run, unless it was edited
      if (loadedKey && unchangedSinceLoad()) FIELDS.forEach(function (id) { $(id).value = ''; });
      clearLoaded();
    }
  }
  function lookupSoon(delay) {
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(function () { lookup().catch(function () {}); }, delay);
  }
  $('number').addEventListener('input', function () { lookupSoon(500); });
  $('number').addEventListener('change', function () { lookupSoon(0); });
  $('hash').addEventListener('change', function () { lookupSoon(0); });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var mode = e.submitter === saveBtn ? 'save' : e.submitter === delBtn ? 'delete' : null;
    if (!mode || busy) return; // ignore anything but a click on Save / Delete, and double clicks
    clearTimeout(lookupTimer);
    err.textContent = '';
    var run = {
      hash: $('hash').value,
      number: $('number').value.trim(),
      date: $('date').value.trim(),
      location: $('location').value.trim(),
      remarks: $('remarks').value.trim(),
      hare: $('hare').value.trim()
    };
    if (!run.number) { err.textContent = 'Please enter the Hash Number.'; $('number').focus(); return; }
    if (form.classList.contains('locked')) { err.textContent = 'This is a past run – it cannot be edited.'; return; }
    if (mode === 'save') {
      var dErr = dateError(run.date);
      if (dErr) { err.textContent = dErr; $('date').setAttribute('aria-invalid', 'true'); $('date').focus(); return; }
    }

    setBusy(true);
    try {
      if (canPublish) await saveDirect(run, mode);
      else await saveMember(run, mode);
    } catch (ex) {
      err.textContent = 'Saving failed: ' + msgOf(ex);
    } finally {
      setBusy(false);
    }
  });

  // Decides what happens with the entry. Returns { type: 'save' | 'delete', idx } or null (cancel)
  async function existingChoice(runs, run, mode) {
    var idx = findRun(runs, run);
    if (idx >= 0 && isPastRun(runs[idx])) {
      await popup('Past run', pastMsg(runs[idx]), OK);
      return null;
    }
    if (mode === 'delete') {
      if (idx < 0) { await popup('Not found', run.hash + ' #' + run.number + ' does not exist.', OK); return null; }
      var del = await popup('Delete run',
        'Do you really want to delete ' + run.hash + ' #' + run.number + ' (' + (runs[idx].date || 'no date') + ')?',
        [{ label: 'Delete', value: true, cls: 'danger' }, { label: 'Cancel', value: false, cls: 'ghost' }]);
      return del ? { type: 'delete', idx: idx } : null;
    }
    if (idx < 0) return { type: 'save', idx: -1 };
    // The run was loaded into the form and edited: just save the changes
    if (loadedKey === runKey(run.hash, run.number)) return { type: 'save', idx: idx };
    var old = runs[idx];
    var choice = await popup('Run already exists',
      run.hash + ' #' + run.number + ' already exists (' + (old.date || 'no date') + (old.location ? ', ' + old.location : '') + ').\n' +
      'Do you want to overwrite it with the new entry or delete it?',
      [{ label: 'Overwrite', value: 'save' },
       { label: 'Delete', value: 'delete', cls: 'danger' },
       { label: 'Cancel', value: null, cls: 'ghost' }]);
    return choice ? { type: choice, idx: idx } : null;
  }

  // Member: saved directly on GitHub (MEMBER_CAN_EDIT = false: existing runs are sent for approval)
  async function saveMember(run, mode) {
    if (!useGitHub()) return sendToWebmaster(run, mode); // no member access on GitHub yet: as before
    if (onlyNew) {
      var runs = await onlineRuns(true);
      if (mode === 'delete' || (runs && findRun(runs, run) >= 0)) return sendToWebmaster(run, mode);
    }
    return saveToGitHub(run, mode);
  }

  // Member: send the entry to the webmaster's db
  async function sendToWebmaster(run, mode) {
    var published = (await onlineRuns(true)) || ((typeof RUNS !== 'undefined' && Array.isArray(RUNS)) ? RUNS : []);
    var c = await existingChoice(published, run, mode);
    if (!c) return;
    var entry = { type: c.type, run: run, member: who, sentAt: new Date().toISOString() };
    for (;;) {
      try {
        await db.send(entry);
        await popup('Sent', run.hash + ' #' + run.number + (c.type === 'delete' ? ' (delete)' : '') +
          ' has been sent to the webmaster.\nIt will appear on the website as soon as the webmaster has published it.' +
          (pic.blob ? '\nThe picture could not be sent with it.' : ''), OK);
        resetForm();
        return;
      } catch (ex) {
        var next = await popup('Sending failed',
          'Your entry could not be sent:\n' + msgOf(ex) + '\nPlease try again. If it keeps failing, download the entry and send the file to the webmaster.',
          [{ label: 'Try again', value: 'again' }, { label: 'Download entry', value: 'dl', cls: 'ghost' }, { label: 'Cancel', value: 'x', cls: 'ghost' }]);
        if (next === 'dl') { download('entry_' + run.hash.split(' ')[0] + '-' + run.number + '.json', JSON.stringify(entry, null, 2), 'application/json'); return; }
        if (next !== 'again') return;
      }
    }
  }

  // ---------- Webmaster: publish run.js directly on GitHub ----------
  // file = { text, sha } as read from GitHub; apply(runs) makes the change in the list.
  // If run.js was changed on GitHub in the meantime, it is read again and the change is applied once more.
  async function commitToGitHub(file, apply, message) {
    for (var attempt = 0; attempt < 3; attempt++) {
      var runs = parseRuns(file.text);
      if (!runs) throw new Error('run.js on GitHub could not be read. Please check the file.');
      var before = parseRuns(file.text);
      apply(runs);
      var text = fileText(runs);
      try {
        await GITHUB.write(GH_FILE, text, file.sha, typeof message === 'function' ? message() : message);
      } catch (e) {
        if (!e.conflict) throw e;
        file = await GITHUB.read(GH_FILE);
        continue;
      }
      online.runs = runs; online.at = Date.now();
      try { RUNS = runs; } catch (e) {}
      await syncLocal(text);
      await cleanupImages(before, runs);
      return runs;
    }
    throw new Error('run.js keeps changing on GitHub. Please try again in a moment.');
  }

  // Keep the run.js in the website folder up to date as well – only if access was already granted (no prompt)
  async function syncLocal(text) {
    if (!canWrite) return;
    try {
      var h = await getHandle('runFile');
      if (h && await permitted(h, false)) await writeFile(h, text);
    } catch (e) {}
  }

  async function saveToGitHub(run, mode) {
    if (!(await ensureUnlocked())) return;
    var file = await GITHUB.read(GH_FILE);
    var runs = parseRuns(file.text);
    if (!runs) { err.textContent = 'run.js on GitHub could not be read. Please check the file.'; return; }
    if (onlyNew && findRun(runs, run) >= 0) return sendToWebmaster(run, mode); // added by somebody else just now
    var c = await existingChoice(runs, run, mode);
    if (!c) return;
    var action = 'saved';
    // Picture: upload a new one first (its own file), then save run.js with its path
    var newPic = null, dropPic = c.type === 'save' && pic.remove && !pic.blob;
    if (c.type === 'save' && pic.blob) {
      saveBtn.textContent = 'Uploading picture …';
      newPic = picPath(run);
      await GITHUB.writeBase64(newPic, await blobB64(pic.blob), null,
        'Picture for ' + run.hash + ' #' + run.number + (who ? ' (' + who + ')' : ''));
      saveBtn.textContent = 'Saving …';
    }
    try {
      await commitToGitHub(file, function (list) {
        var i = findRun(list, run);
        if (onlyNew && i >= 0) throw new Error(run.hash + ' #' + run.number + ' has just been added by somebody else. Please check the run list.');
        if (c.type === 'delete') { if (i >= 0) list.splice(i, 1); action = 'deleted'; return; }
        var r = Object.assign({}, run), old = i >= 0 ? list[i] : null;
        if (newPic) r.image = newPic;
        else if (!dropPic && old && old.image) r.image = old.image; // no new picture: keep the stored one
        if (i >= 0) { list[i] = r; action = 'updated'; }
        else { list.push(r); action = 'saved'; }
      }, function () {
        return 'Run ' + run.hash + ' #' + run.number + ' ' + action + (who ? ' (' + who + ')' : '');
      });
    } catch (e) {
      if (newPic) GITHUB.remove(newPic, 'Unused picture removed').catch(function () {}); // run.js not saved: picture not needed
      throw e;
    }
    await popup(action === 'deleted' ? 'Deleted' : 'Saved',
      run.hash + ' #' + run.number + ' has been ' + action + ' on GitHub.\nIt will be visible on the website in about 1–2 minutes.', OK);
    resetForm();
  }

  // Webmaster / Moderator: save directly to run.js
  async function saveDirect(run, mode) {
    if (useGitHub()) return saveToGitHub(run, mode);
    if (isModerator) { // no moderator access on GitHub yet: send to the webmaster instead
      var go = await popup('Moderator access missing',
        'Moderator access to GitHub has not been set up yet (the webmaster does this on "Set up GitHub").\nThe entry will therefore be sent to the webmaster.',
        [{ label: 'Send', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
      return go ? sendToWebmaster(run, mode) : undefined;
    }
    var handle = null, runs;
    if (canWrite) {
      handle = await runFileHandle();
      if (!handle) return;
      runs = parseRuns(await (await handle.getFile()).text());
      if (!runs) { err.textContent = 'run.js could not be read. Please check the file.'; return; }
    } else {
      runs = (typeof RUNS !== 'undefined' && Array.isArray(RUNS)) ? RUNS.slice() : [];
    }
    var c = await existingChoice(runs, run, mode);
    if (!c) return;
    var action = 'saved';
    if (c.idx >= 0 && c.type === 'save') { if (runs[c.idx].image && !run.image) run.image = runs[c.idx].image; runs[c.idx] = run; action = 'updated'; }
    else if (c.type === 'delete') { runs.splice(c.idx, 1); action = 'deleted'; }
    else runs.push(run);

    await writeRuns(handle, runs);
    try { RUNS = runs; } catch (e) {} // later lookups on this page see the change
    var msg = run.hash + ' #' + run.number + ' has been ' + action + ' in run.js on your computer.';
    if (!handle) msg = run.hash + ' #' + run.number + ' has been ' + action + '. Your browser cannot save directly, so run.js has been downloaded – please replace the run.js in your website folder with it.';
    msg += '\nTo show it on the website, upload run.js to GitHub.\nTip: after "Set up GitHub" this happens automatically.';
    await popup(action === 'deleted' ? 'Deleted' : 'Saved', msg, OK);
    resetForm();
  }

  // ---------- Webmaster: import entries from the db folder ----------
  var INBOX_HINT = 'D:\\Dropbox\\Apps\\ACH3_upload';

  async function inboxHandle(ask) {
    var h = await getHandle('inboxDir');
    if (h && await permitted(h, ask)) return h;
    if (!ask) return null;
    var go = await popup('Select db folder',
      'Please select the folder where the members\' entries arrive (only once):\n' + INBOX_HINT,
      [{ label: 'Select folder', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
    if (!go) return null;
    try { h = await window.showDirectoryPicker({ id: 'achhh-inbox', mode: 'readwrite' }); }
    catch (e) { return null; }
    await setHandle(h, 'inboxDir');
    return h;
  }

  async function readInbox(dir) {
    var list = [], bad = [];
    for await (var pair of dir.entries()) {
      var name = pair[0], h = pair[1];
      if (h.kind !== 'file' || !/\.json$/i.test(name)) continue;
      try {
        var e = JSON.parse(await (await h.getFile()).text());
        if (!e || !e.run || !e.run.hash || !e.run.number || (e.type !== 'save' && e.type !== 'delete')) throw 0;
        list.push({ name: name, handle: h, entry: e });
      } catch (x) { bad.push(name); }
    }
    list.sort(function (a, b) { return (a.entry.sentAt || a.name) < (b.entry.sentAt || b.name) ? -1 : 1; });
    return { list: list, bad: bad };
  }

  async function moveToDone(dir, item) {
    var done = await dir.getDirectoryHandle('erledigt', { create: true });
    var target = await done.getFileHandle(item.name, { create: true });
    await writeFile(target, await (await item.handle.getFile()).text());
    await dir.removeEntry(item.name);
  }

  // Reads the members' entries: online from db (works on every computer).
  // Only if that is not possible yet (db permissions not switched on), the webmaster
  // can still use the local db folder as before.
  // -> { online: bool, dir, list, bad, label } or null (cancelled)
  async function loadInbox() {
    try {
      var r = await db.inbox();
      return { online: true, dir: null, list: r.list, bad: r.bad, label: 'db (Apps → ACH3_upload)' };
    } catch (e) {
      if (!(isWebmaster && canWrite && e.scope)) throw e;
      var local = await popup('db cannot be read online', e.message + '\nUse the db folder on this computer instead?',
        [{ label: 'Use local folder', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
      if (!local) return null;
      var dir = await inboxHandle(true);
      if (!dir) return null;
      var l = await readInbox(dir);
      return { online: false, dir: dir, list: l.list, bad: l.bad, label: 'folder "' + dir.name + '"' };
    }
  }

  async function importEntries() {
    if (isModerator && !useGitHub()) {
      await popup('Moderator access missing', 'Moderator access to GitHub has not been set up yet. Please ask the webmaster to set it up on "Set up GitHub".', OK);
      return;
    }
    if (!useGitHub() && !canWrite) {
      await popup('Not possible', 'Without GitHub access, run.js must be saved on this computer – this only works in Chrome or Edge.', OK);
      return;
    }
    var inbox = await loadInbox();
    if (!inbox) return;
    if (!inbox.list.length) {
      await popup('No new entries', 'There are no new entries in ' + inbox.label + '.' +
        (inbox.bad.length ? '\nUnreadable: ' + inbox.bad.join(', ') : ''), OK);
      return showPending();
    }
    var gh = useGitHub(), handle = null, file = null, runs;
    if (gh) {
      if (!(await ensureUnlocked())) return;
      file = await GITHUB.read(GH_FILE);
      runs = parseRuns(file.text);
    } else {
      handle = await runFileHandle();
      if (!handle) return;
      runs = parseRuns(await (await handle.getFile()).text());
    }
    if (!runs) { await popup('Error', 'run.js could not be read.', OK); return; }

    var items = inbox.list.map(function (it) { return checkEntry(it, runs, inbox.list); });
    var picked = await chooseEntries(items, inbox, gh);
    if (!picked) return; // Cancel: nothing is changed
    var take = items.filter(function (x, i) { return picked[i]; });
    var skipped = items.filter(function (x, i) { return !picked[i]; });

    function applyPicked(list) {
      return take.map(function (x) {
        var run = Object.assign({}, x.run), idx = findRun(list, run), what;
        if (x.type === 'delete') {
          if (idx >= 0) { list.splice(idx, 1); what = 'deleted'; } else what = 'delete – did not exist';
        } else if (idx >= 0) { if (list[idx].image) run.image = list[idx].image; list[idx] = run; what = 'changed'; }
        else { list.push(run); what = 'new'; }
        return '• ' + run.hash + ' #' + run.number + ' (' + (run.date || 'no date') + ') – ' + what + (x.member ? ', from ' + x.member : '');
      });
    }
    if (take.length) {
      var lines = applyPicked(runs);
      if (gh) await commitToGitHub(file, applyPicked, take.length + ' member entr(y/ies) imported\n\n' + lines.join('\n'));
      else await writeRuns(handle, runs);
    }
    var discard = skipped.length ? await popup('Not imported',
      skipped.length + ' entr(y/ies) not imported:\n' + skipped.map(function (x) { return '• ' + x.run.hash + ' #' + x.run.number; }).join('\n') +
      '\nKeep them for the next import, or discard them (they are moved to the subfolder "erledigt")?',
      [{ label: 'Keep', value: false }, { label: 'Discard', value: true, cls: 'danger' }]) : false;

    var notMoved = [], away = discard ? take.concat(skipped) : take;
    for (var i = 0; i < away.length; i++) {
      try {
        if (inbox.online) await db.done(away[i].item);
        else await moveToDone(inbox.dir, away[i].item);
      } catch (x) { notMoved.push(away[i].item.name); }
    }
    if (take.length || notMoved.length) {
      await popup(take.length ? 'Imported' : 'Please check', (take.length ? take.length + ' entr(y/ies) imported and moved to the subfolder "erledigt" (done).\n' +
        (gh ? 'run.js has been saved on GitHub – visible on the website in about 1–2 minutes.'
            : 'To show them on the website: upload run.js to GitHub.') : '') +
        (notMoved.length ? '\nCould not be moved (please delete by hand): ' + notMoved.join(', ') : ''), OK);
    }
    location.reload();
  }

  // One waiting entry, prepared for the import dialog. Only the known fields are taken over, as plain
  // text: the db access is public, so an entry can contain anything (and any sender name).
  var ENTRY_FIELDS = [['date', 'Date'], ['location', 'Location'], ['remarks', 'Remarks'], ['hare', 'Hare']];
  function plain(v) { return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; }
  function checkEntry(item, runs, all) {
    var src = item.entry.run, run = { hash: plain(src.hash), number: plain(src.number) };
    ENTRY_FIELDS.forEach(function (f) { run[f[0]] = plain(src[f[0]]); });
    var idx = findRun(runs, run), old = idx >= 0 ? runs[idx] : null, del = item.entry.type === 'delete';
    var warn = [];
    if (del && old) warn.push('This run will be deleted from the website.');
    if (del && !old) warn.push('This run does not exist (any more).');
    if (old && isPastRun(old)) warn.push('This is a past run. Members normally cannot change it.');
    if (!run.number || ![].some.call($('hash').options, function (o) { return o.value === run.hash; })) warn.push('Unknown hash or no hash number.');
    if (!del) { var de = dateError(run.date); if (de) warn.push('Date: ' + de); }
    var twin = all.some(function (o) {
      return o !== item && plain(o.entry.run.hash) === run.hash && plain(o.entry.run.number) === run.number;
    });
    return {
      item: item, type: item.entry.type, run: run, old: old, member: plain(item.entry.member), sentAt: plain(item.entry.sentAt),
      warn: warn, ticked: !warn.length, // unusual entries have to be ticked by hand
      hint: twin ? 'There are several entries for this run. If you import more than one, the last one counts.' : ''
    };
  }

  // Shows every entry with its full text. -> array of true/false per entry, or null (cancelled)
  function chooseEntries(items, inbox, gh) {
    return new Promise(function (resolve) {
      function el(tag, cls, text) {
        var x = document.createElement(tag);
        if (cls) x.className = cls;
        if (text != null) x.textContent = text;
        return x;
      }
      var d = el('dialog', 'modal import'), box = el('div', 'panel'), listEl = el('div', 'import-list');
      d.appendChild(el('h2', '', 'Import entries'));
      box.appendChild(el('p', '', items.length + (items.length === 1 ? ' entry' : ' entries') +
        ' found. Only ticked entries are ' + (gh ? 'published on GitHub.' : 'written into run.js.')));
      var boxes = items.map(function (x) {
        var card = el('div', 'import-item'), head = el('label', 'import-head'), cb = el('input');
        cb.type = 'checkbox'; cb.checked = x.ticked;
        cb.addEventListener('change', update);
        var kind = x.type === 'delete' ? 'delete' : x.old ? 'change' : 'new';
        head.appendChild(cb);
        head.appendChild(el('strong', '', x.run.hash + ' #' + x.run.number));
        head.appendChild(el('span', 'import-kind import-kind--' + kind, kind));
        card.appendChild(head);
        var t = new Date(x.sentAt);
        card.appendChild(el('p', 'import-from', 'From: ' + (x.member || 'unknown') +
          (x.sentAt && !isNaN(t) ? ', ' + t.toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '')));
        x.warn.forEach(function (w) { card.appendChild(el('p', 'import-warn', '⚠ ' + w)); });
        if (x.hint) card.appendChild(el('p', 'import-warn', x.hint));
        var dl = el('dl');
        ENTRY_FIELDS.forEach(function (f) {
          var now = x.old ? plain(x.old[f[0]]) : '', next = x.type === 'delete' ? now || x.run[f[0]] : x.run[f[0]];
          dl.appendChild(el('dt', '', f[1]));
          var dd = el('dd');
          if (kind === 'change' && now !== next) {
            dd.appendChild(el('span', 'import-old', 'Before: ' + (now || '(empty)')));
            dd.appendChild(el('span', 'import-new', 'After: ' + (next || '(empty)')));
          } else dd.textContent = next || '–';
          dl.appendChild(dd);
        });
        card.appendChild(dl);
        listEl.appendChild(card);
        return cb;
      });
      box.appendChild(listEl);
      if (inbox.bad.length) box.appendChild(el('p', 'import-warn', 'Unreadable (left in place): ' + inbox.bad.join(', ')));
      var bar = el('div', 'buttons'), go = el('button', 'btn'), all = el('button', 'btn ghost'), no = el('button', 'btn ghost', 'Cancel');
      go.type = all.type = no.type = 'button';
      function picked() { return boxes.map(function (b) { return b.checked; }); }
      function update() {
        var n = picked().filter(Boolean).length;
        go.textContent = n ? 'Import ' + n + ' of ' + items.length : 'Import none';
        all.textContent = n ? 'Untick all' : 'Tick all';
      }
      function close(v) { d.close(); d.remove(); resolve(v); }
      all.addEventListener('click', function () {
        var on = !picked().some(Boolean);
        boxes.forEach(function (b) { b.checked = on; });
        update();
      });
      go.addEventListener('click', function () { close(picked()); });
      no.addEventListener('click', function () { close(null); });
      [go, all, no].forEach(function (b) { bar.appendChild(b); });
      box.appendChild(bar);
      d.appendChild(box);
      d.addEventListener('cancel', function (e) { e.preventDefault(); });
      update();
      document.body.appendChild(d);
      d.showModal();
      listEl.scrollTop = 0;
    });
  }

  async function showPending() {
    var el = $('pending');
    try {
      var c = await db.count();
      el.textContent = c ? c + ' new entr(y/ies) waiting to be imported.' : 'No new entries.';
      return;
    } catch (e) {
      if (!isWebmaster) {
        el.textContent = e.scope
          ? 'The entries cannot be read online yet – the webmaster has to switch on the db permissions first.'
          : 'Entries could not be checked: ' + msgOf(e);
        return;
      }
      if (!e.scope) { el.textContent = 'Entries could not be checked: ' + msgOf(e); return; }
    }
    // Webmaster, online reading not switched on yet: local db folder as before
    var dir = await inboxHandle(false);
    if (!dir) { el.textContent = 'db cannot be read online yet (switch on the permissions, see "Set up db"). Click "Import entries" to check the local folder.'; return; }
    try {
      var n = (await readInbox(dir)).list.length;
      el.textContent = n ? n + ' new entr(y/ies) waiting to be imported.' : 'No new entries.';
    } catch (e) { el.textContent = ''; }
  }

  // ---------- Hare list (upcoming_hares.js) – Webmaster / Moderator ----------
  // Read from GitHub, edited here, saved back to GitHub with the same access as run.js
  var HL_FILE = 'upcoming_hares.js';
  var hl = { list: [], sha: null, dirty: false, loaded: false };
  var hlSaving = false;

  function hlKey(d) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || ''); return m ? +(m[3] + m[2] + m[1]) : 0; }
  function hlParse(text) {
    try {
      var r = new Function(text + '\n;return typeof upcomingHares !== "undefined" ? upcomingHares : [];')();
      if (!Array.isArray(r)) return null;
      return r.map(function (e) {
        var h = Array.isArray(e && e.hares) ? e.hares : (e && e.hares ? [e.hares] : []);
        return { date: String((e && e.date) || '').trim(), hares: h.map(function (x) { return String(x).trim(); }).filter(Boolean) };
      });
    } catch (e) { return null; }
  }
  function hlText(list) {
    var clean = list.filter(function (e) { return e.hares.length; })
      .sort(function (a, b) { return hlKey(a.date) - hlKey(b.date); });
    return '// upcoming_hares.js – list of upcoming hares for angeles.html\n' +
           'var upcomingHares = ' + JSON.stringify(clean, null, 2) + ';\n';
  }
  function hlStatus(text, dirty) {
    var el = $('hlStatus'); el.textContent = text; el.classList.toggle('dirty', !!dirty);
  }
  function hlSetDirty(on) {
    hl.dirty = on;
    hlStatus(on ? 'Unsaved changes – click "Save hare list" to publish them.' :
      'Upcoming hares. Add or delete hares below, then click "Save hare list".', on);
  }

  function hlRender() {
    var box = $('hlList');
    box.innerHTML = '';
    var list = hl.list.filter(function (e) { return e.hares.length; })
      .sort(function (a, b) { return hlKey(a.date) - hlKey(b.date); });
    if (!list.length) { var p = document.createElement('p'); p.textContent = 'No hares listed yet.'; box.appendChild(p); return; }
    var table = document.createElement('table');
    table.className = 'runs-table hares-table';
    table.innerHTML = '<thead><tr><th>Date</th><th>Hares</th></tr></thead><tbody></tbody>';
    var tb = table.querySelector('tbody'), today = todayKey();
    list.forEach(function (e) {
      var tr = document.createElement('tr');
      if (hlKey(e.date) && hlKey(e.date) < today) tr.className = 'past';
      var td1 = document.createElement('td'); td1.textContent = e.date || '(no date)';
      var td2 = document.createElement('td');
      e.hares.forEach(function (name, i) {
        var chip = document.createElement('span'); chip.className = 'hl-chip';
        var t = document.createElement('span'); t.textContent = name;
        var x = document.createElement('button');
        x.type = 'button'; x.className = 'hl-del'; x.textContent = '×';
        x.title = 'Delete ' + name + ' (' + e.date + ')';
        x.setAttribute('aria-label', x.title);
        x.addEventListener('click', function () { hlDelete(e, i); });
        chip.appendChild(t); chip.appendChild(x); td2.appendChild(chip);
      });
      tr.appendChild(td1); tr.appendChild(td2); tb.appendChild(tr);
    });
    box.appendChild(table);
  }

  async function hlDelete(entry, i) {
    var name = entry.hares[i];
    var ok = await popup('Delete hare', 'Remove ' + name + ' from ' + entry.date + '?',
      [{ label: 'Delete', value: true, cls: 'danger' }, { label: 'Cancel', value: false, cls: 'ghost' }]);
    if (!ok) return;
    entry.hares.splice(i, 1);
    if (!entry.hares.length) hl.list.splice(hl.list.indexOf(entry), 1);
    hlRender(); hlSetDirty(true);
  }

  function hlAdd(fromSave) {
    if (fromSave !== true) fromSave = false; // the click handler passes an event object
    var e = $('hlErr'); e.textContent = '';
    var name = $('hlName').value.trim(), date = $('hlDate').value.trim();
    if (!name) { e.textContent = 'Please enter the hare name.'; $('hlName').focus(); return false; }
    if (!date) { e.textContent = 'Please enter the date (DD/MM/YYYY).'; $('hlDate').focus(); return false; }
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date)) { e.textContent = 'Please enter the date as DD/MM/YYYY, e.g. 08/11/2026.'; $('hlDate').focus(); return false; }
    if (!validDate(date)) { e.textContent = date + ' is not a valid date. Format: DD/MM/YYYY.'; $('hlDate').focus(); return false; }
    if (hlKey(date) < todayKey()) { e.textContent = date + ' is in the past. Only upcoming hares can be added.'; $('hlDate').focus(); return false; }
    if (Math.floor(hlKey(date) / 10000) > new Date().getFullYear() + MAX_YEARS_AHEAD) { e.textContent = date + ' is too far in the future – please check the year.'; $('hlDate').focus(); return false; }
    var entry = hl.list.filter(function (x) { return x.date === date; })[0];
    if (entry && entry.hares.some(function (h) { return h.toLowerCase() === name.toLowerCase(); })) {
      if (fromSave) { $('hlName').value = ''; return true; } // already in the list: nothing to add, saving may continue
      e.textContent = name + ' is already listed for ' + date + '.'; return false;
    }
    if (entry) entry.hares.push(name); else hl.list.push({ date: date, hares: [name] });
    $('hlName').value = '';
    hlRender(); hlSetDirty(true);
    $('hlName').focus();
    return true;
  }

  // Current upcoming_hares.js: GitHub (with access code) -> public GitHub -> the copy on this website
  async function hlLoad() {
    hlStatus('Loading the hare list …');
    var text = null, sha = null, src = 'GitHub';
    try {
      if (useGitHub() && (GITHUB.unlocked() || await autoUnlock())) {
        var f = await GITHUB.read(HL_FILE); text = f.text; sha = f.sha;
      }
    } catch (e) { if (e.status === 404) { text = ''; } }
    if (text === null) {
      try {
        var ra = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/' + HL_FILE + '?ref=' + GH_BRANCH + '&t=' + Date.now(), { cache: 'no-store' });
        if (ra.ok) { var j = await ra.json(); if (j && typeof j.content === 'string') { text = b64utf8(j.content); sha = j.sha; } }
        else if (ra.status === 404) text = '';
      } catch (e) {}
    }
    if (text === null) {
      try {
        var r = await fetch('https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + HL_FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (r.ok) text = await r.text();
      } catch (e) {}
    }
    if (text === null) {
      try {
        var r2 = await fetch(HL_FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (r2.ok) { text = await r2.text(); src = 'this website'; }
      } catch (e) {}
    }
    var list = text === '' ? [] : text === null ? null : hlParse(text);
    if (!list) { hl.loaded = false; hlStatus('The hare list could not be loaded. Please reload the page.', true); return; }
    hl.list = list; hl.sha = sha; hl.loaded = true;
    hlRender(); hlSetDirty(false);
    if (src !== 'GitHub') hlStatus('Loaded from ' + src + ' (GitHub could not be reached).', true);
  }

  async function hlSave() {
    var e = $('hlErr'); e.textContent = '';
    if (hlSaving) return;
    if (!hl.loaded) { await popup('Not loaded', 'The hare list could not be loaded, so it cannot be saved.\nPlease reload the page.', OK); return; }
    // Saving always works. Only if BOTH name and date are typed (but "Add hare" not clicked) they are added first.
    // If only the name or only the date is filled in, that incomplete input is ignored and the list is saved anyway.
    var skipped = '';
    var typedName = $('hlName').value.trim(), typedDate = $('hlDate').value.trim();
    if (typedName && typedDate) {
      if (!hlAdd(true)) return; // real input error (e.g. invalid or past date) is shown below the fields
    } else if (typedName) {
      skipped = ' (The hare name "' + typedName + '" was not added because no date was entered.)';
    } else if (typedDate) {
      skipped = ' (The date ' + typedDate + ' was not added because no hare name was entered.)';
    }
    var text = hlText(hl.list);
    var btn = $('hlSave'); hlSaving = true; btn.disabled = true; btn.textContent = 'Saving …';
    hlStatus('Saving the hare list …', true);
    try {
      if (!useGitHub()) {
        download(HL_FILE, text, 'text/javascript');
        await popup('Downloaded', 'GitHub is not set up, so ' + HL_FILE + ' has been downloaded.\nPlease upload it to GitHub by hand.', OK);
        hlSetDirty(false);
        return;
      }
      if (!(await ensureUnlocked())) { hlSetDirty(true); return; }
      if (!hl.sha) { try { hl.sha = (await GITHUB.read(HL_FILE)).sha; } catch (x) { if (x.status !== 404) throw x; } }
      try {
        var res = await GITHUB.write(HL_FILE, text, hl.sha, 'Hare list updated' + (who ? ' (' + who + ')' : ''));
        hl.sha = res && res.content ? res.content.sha : null;
      } catch (x) {
        if (!x.conflict) throw x;
        var reload = await popup('Hare list changed',
          HL_FILE + ' was changed on GitHub in the meantime (by someone else).\nReload the current list? Your unsaved changes will be lost.',
          [{ label: 'Reload', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
        if (reload) await hlLoad(); else hlSetDirty(true);
        return;
      }
      hlSetDirty(false);
      var t = new Date();
      hlStatus('✓ Saved on GitHub at ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) +
        ' – visible on the ACH3 page in about 1–2 minutes.' + skipped);
      await popup('Saved', 'The hare list has been saved on GitHub.\nIt will be visible on the ACH3 page (angeles.html) in about 1–2 minutes.' + (skipped ? '\n\n' + skipped.trim().replace(/^\(|\)$/g, '') : ''), OK);
    } catch (x) {
      e.textContent = 'Saving failed: ' + msgOf(x);
      hlStatus('Not saved – see the error below.', true);
      await popup('Saving failed', 'The hare list could not be saved:\n' + msgOf(x), OK);
    } finally {
      hlSaving = false;
      btn.textContent = 'Save hare list';
      btn.disabled = false;
    }
  }

  // Auto-insert the slashes in the hare date (same as the run date)
  $('hlDate').addEventListener('input', function (e) {
    if (e.inputType && e.inputType.indexOf('delete') === 0) return;
    var v = this.value.replace(/[^\d]/g, '').slice(0, 8);
    if (v.length > 4) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
    else if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
    this.value = v;
  });
  $('hlForm').addEventListener('submit', function (e) { e.preventDefault(); });
  $('hlForm').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); hlAdd(); }
  });
  $('hlAdd').addEventListener('click', hlAdd);
  $('hlSave').addEventListener('click', function () {
    hlSave().catch(function (x) { popup('Error', msgOf(x), OK); });
  });
  window.addEventListener('beforeunload', function (e) { if (hl.dirty) { e.preventDefault(); e.returnValue = ''; } });


  // ---------- Events (Upcoming_Events.js) – Webmaster / Moderator ----------
  // Shown on index.html (list) and events.html (details). Saved on GitHub with the same access as run.js.
  // The date is the key: an event with the same date is loaded and can be edited or deleted.
  var EV_FILE = 'Upcoming_Events.js';
  var ev = { list: [], loaded: false, loadedDate: null, loadedVals: null };
  var evSaving = false;
  // Picture: made smaller in the browser (shrink), uploaded as its own file to Bilder/Event/ on GitHub;
  // Upcoming_Events.js stores its path in \"Event_Images\" (events.html shows these below the description).
  var EV_PIC_DIR = 'Bilder/Event/';
  var evPic = { existing: null, blob: null, url: null, remove: false };
  var EV_PIC_NOTE = 'One picture per event. It is made smaller automatically and shown below the description on events.html.';
  function evImages(e) { return Array.isArray(e && e.Event_Images) ? e.Event_Images.filter(Boolean) : []; }
  function evPicShow() {
    var img = $('evPicPreview'), has = false;
    img.style.maxWidth = '220px'; img.style.maxHeight = '180px'; img.style.width = 'auto'; img.style.height = 'auto';
    img.style.borderRadius = '10px';
    img.onerror = null;
    if (evPic.blob) { img.src = evPic.url; has = true; }
    else if (evPic.existing && !evPic.remove) {
      has = true;
      img.onerror = function () { // not on this website yet (GitHub Pages is still updating): show it from GitHub
        img.onerror = function () { img.hidden = true; };
        img.src = 'https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + evPic.existing.split('/').map(encodeURIComponent).join('/');
      };
      img.src = evPic.existing;
    }
    img.hidden = !has;
    $('evPicRemove').hidden = !has;
    $('evPicChoose').textContent = has ? 'Replace picture' : 'Choose picture';
  }
  function evPicClearNew() {
    if (evPic.url) URL.revokeObjectURL(evPic.url);
    evPic.blob = null; evPic.url = null; $('evPicFile').value = '';
  }
  function evPicSet(path) { evPicClearNew(); evPic.existing = path || null; evPic.remove = false; $('evPicNote').textContent = EV_PIC_NOTE; evPicShow(); }
  function evPicPath(iso, headline) {
    var n = new Date();
    var stamp = n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate()) + '-' + pad2(n.getHours()) + pad2(n.getMinutes()) + pad2(n.getSeconds());
    var slug = String(headline || '').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().split(/\s+/).slice(0, 4).join('_') || 'event';
    return EV_PIC_DIR + iso.replace(/-/g, '') + '_' + slug + '-' + stamp + '.jpg';
  }
  $('evPicFile').addEventListener('change', async function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var note = $('evPicNote');
    note.textContent = 'Preparing the picture …';
    try {
      var b = await shrink(f);
      evPicClearNew();
      evPic.blob = b; evPic.url = URL.createObjectURL(b); evPic.remove = false;
      note.textContent = 'New picture (' + Math.round(b.size / 1024) + ' KB) – it is uploaded when you click Save event.';
    } catch (e) {
      this.value = '';
      note.textContent = 'This picture could not be read. Please use a JPG or PNG photo.';
    }
    evPicShow();
  });
  $('evPicRemove').addEventListener('click', function () {
    var hadNew = !!evPic.blob;
    evPicClearNew();
    if (!hadNew && evPic.existing) evPic.remove = true;
    $('evPicNote').textContent = evPic.remove ? 'The picture will be removed when you click Save event.' : EV_PIC_NOTE;
    evPicShow();
  });
  // Deletes event pictures that no event uses any more (after Upcoming_Events.js was saved)
  async function evCleanupImages(before, after) {
    if (!before || typeof GITHUB === 'undefined') return;
    var used = {}, descs = after.map(function (e) { return String(e.Event_Description || ''); }).join('\n');
    after.forEach(function (e) { evImages(e).forEach(function (p) { used[p] = 1; }); });
    var gone = {};
    before.forEach(function (e) {
      evImages(e).forEach(function (p) { if (!used[p] && descs.indexOf(p) < 0 && p.indexOf(EV_PIC_DIR) === 0) gone[p] = 1; });
    });
    for (var p in gone) {
      try { await GITHUB.remove(p, 'Picture removed: ' + p + (who ? ' (' + who + ')' : '')); } catch (e) { console.warn('Picture not deleted:', p, e); }
    }
  }

  function evIso(s) { return s.slice(6) + '-' + s.slice(3, 5) + '-' + s.slice(0, 2); }     // 17/01/2027 -> 2027-01-17
  function evShow(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
  function evTodayIso() { var k = todayKey(); return String(k).slice(0, 4) + '-' + String(k).slice(4, 6) + '-' + String(k).slice(6); }
  function evDateError(s) {
    return dateError(s).replace('Only upcoming runs can be added or edited.', 'Only upcoming events can be added or edited.');
  }
  function evParse(text) {
    try {
      var r = new Function(text + '\n;return typeof upcomingEvents !== "undefined" ? upcomingEvents : [];')();
      if (!Array.isArray(r)) return null;
      return r.filter(function (e) { return e && typeof e === 'object'; });
    } catch (e) { return null; }
  }
  function evSort(list) {
    return list.map(function (e, i) { return { e: e, i: i }; }).sort(function (a, b) {
      var x = String(a.e.Event_Date || '9999'), y = String(b.e.Event_Date || '9999');
      return x < y ? -1 : x > y ? 1 : a.i - b.i;
    }).map(function (o) { return o.e; });
  }
  function evText(list) {
    return '// Upcoming_Events.js - generated by Upcoming_Events.py\n' +
           'const upcomingEvents = ' + JSON.stringify(evSort(list), null, 2) + ';\n';
  }
  function evStatus(text, dirty) { var el = $('evStatus'); el.textContent = text; el.classList.toggle('dirty', !!dirty); }
  function evFind(list, iso) { return list.filter(function (e) { return e.Event_Date === iso; })[0] || null; }
  function evShowLoaded(text) { var el = $('evLoaded'); el.textContent = text; el.hidden = !text; }

  function evRender() {
    var box = $('evList');
    box.innerHTML = '';
    var today = evTodayIso();
    var list = evSort(ev.list).filter(function (e) { return e.Event_Headline && (!e.Event_Date || e.Event_Date >= today); });
    if (!list.length) { var p = document.createElement('p'); p.textContent = 'No upcoming events yet.'; box.appendChild(p); return; }
    var table = document.createElement('table');
    table.className = 'runs-table ev-table';
    table.innerHTML = '<thead><tr><th>Date</th><th>Event</th><th></th></tr></thead><tbody></tbody>';
    var tb = table.querySelector('tbody');
    list.forEach(function (e) {
      var tr = document.createElement('tr');
      var td1 = document.createElement('td'); td1.textContent = evShow(e.Event_Date) || 'TBA';
      var td2 = document.createElement('td'); td2.textContent = e.Event_Headline;
      var td3 = document.createElement('td');
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ev-edit'; b.textContent = 'Edit';
      b.setAttribute('aria-label', 'Edit ' + e.Event_Headline);
      b.addEventListener('click', function () {
        if (e.Event_Date) { evFill(e); $('evForm').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('evHeadline').focus(); }
        else popup('No date', 'This event has no date, so it cannot be edited here.', OK);
      });
      td3.appendChild(b);
      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tb.appendChild(tr);
    });
    box.appendChild(table);
  }

  function evClearLoaded() { ev.loadedDate = null; ev.loadedVals = null; evShowLoaded(''); $('evDel').hidden = true; }
  function evUnchanged() {
    return !!ev.loadedVals && $('evHeadline').value === ev.loadedVals.h && $('evText').value === ev.loadedVals.t && !evPic.blob && !evPic.remove;
  }
  function evReset() {
    $('evHeadline').value = ''; $('evDate').value = ''; $('evText').value = '';
    $('evErr').textContent = ''; $('evDate').removeAttribute('aria-invalid');
    evClearLoaded(); evPicSet(null);
  }
  // Puts an existing event into the form
  function evFill(e) {
    $('evHeadline').value = e.Event_Headline || '';
    $('evDate').value = evShow(e.Event_Date);
    $('evText').value = e.Event_Description || '';
    $('evErr').textContent = '';
    evPicSet(evImages(e)[0]);
    ev.loadedDate = e.Event_Date;
    ev.loadedVals = { h: $('evHeadline').value, t: $('evText').value };
    evShowLoaded('Existing event on ' + evShow(e.Event_Date) + ' loaded – change it and click \"Save event\", or delete it.');
    $('evDel').hidden = false;
  }
  // Date typed: an event with the same date is loaded so it can be edited
  function evLookup() {
    var v = $('evDate').value.trim();
    var valid = /^\d{2}\/\d{2}\/\d{4}$/.test(v) && !evDateError(v);
    var iso = valid ? evIso(v) : null;
    if (iso && ev.loadedDate === iso) return;                       // already loaded
    if (ev.loadedDate && evUnchanged()) { $('evHeadline').value = ''; $('evText').value = ''; evPicSet(null); }  // other date: drop the loaded text
    evClearLoaded();
    if (!iso) return;
    var e = evFind(ev.list, iso);
    if (!e) return;
    if (!$('evHeadline').value.trim() && !$('evText').value.trim() && !evPic.blob) evFill(e);
    else evShowLoaded('An event already exists on ' + v + ' (\"' + (e.Event_Headline || '') + '\"). Saving will replace it.');
  }
  $('evDate').addEventListener('input', function (e) {
    if (!(e.inputType && e.inputType.indexOf('delete') === 0)) {
      var v = this.value.replace(/[^\d]/g, '').slice(0, 8);
      if (v.length > 4) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
      else if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
      this.value = v;
    }
    evLookup();
  });
  $('evDate').addEventListener('blur', function () {
    var v = this.value.trim(), msg = v ? evDateError(v) : '';
    this.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) $('evErr').textContent = msg;
    else if (/date|DD\/MM\/YYYY/.test($('evErr').textContent)) $('evErr').textContent = '';
  });
  $('evForm').addEventListener('submit', function (e) { e.preventDefault(); });
  $('evForm').addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });

  // Current Upcoming_Events.js: GitHub (with access code) -> public GitHub -> the copy on this website
  async function evLoad() {
    evStatus('Loading the events …');
    var text = null, src = 'GitHub';
    try {
      if (useGitHub() && (GITHUB.unlocked() || await autoUnlock())) { text = (await GITHUB.read(EV_FILE)).text; }
    } catch (e) { if (e.status === 404) text = ''; }
    if (text === null) {
      try {
        var ra = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/' + EV_FILE + '?ref=' + GH_BRANCH + '&t=' + Date.now(), { cache: 'no-store' });
        if (ra.ok) { var j = await ra.json(); if (j && typeof j.content === 'string') text = b64utf8(j.content); }
        else if (ra.status === 404) text = '';
      } catch (e) {}
    }
    if (text === null) {
      try {
        var r = await fetch('https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + EV_FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (r.ok) text = await r.text();
      } catch (e) {}
    }
    if (text === null) {
      try {
        var r2 = await fetch(EV_FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (r2.ok) { text = await r2.text(); src = 'this website'; }
      } catch (e) {}
    }
    var list = text === '' ? [] : text === null ? null : evParse(text);
    if (!list) { ev.loaded = false; evStatus('The events could not be loaded. Please reload the page.', true); return; }
    ev.list = list; ev.loaded = true;
    evRender(); evLookup();
    evStatus(src === 'GitHub' ? 'Upcoming events. Click \"Edit\" or enter the date of an existing event to change it.'
      : 'Loaded from ' + src + ' (GitHub could not be reached).', src !== 'GitHub');
  }

  // Reads Upcoming_Events.js fresh from GitHub, applies the change and saves it as a new commit.
  // If the file was changed in the meantime, it is read again and the change is applied once more.
  // apply(list) returns false to stop (nothing is saved).
  async function evCommit(apply, message) {
    var file = null;
    for (var attempt = 0; attempt < 3; attempt++) {
      if (!file) {
        try { file = await GITHUB.read(EV_FILE); }
        catch (x) { if (x.status !== 404) throw x; file = { text: '', sha: null }; }
      }
      var list = file.text.trim() ? evParse(file.text) : [];
      var before = file.text.trim() ? evParse(file.text) : [];
      if (!list) throw new Error(EV_FILE + ' on GitHub could not be read. Please check the file.');
      if (apply(list) === false) return null;
      try {
        await GITHUB.write(EV_FILE, evText(list), file.sha, typeof message === 'function' ? message() : message);
      } catch (x) {
        if (!x.conflict) throw x;
        file = null; continue;
      }
      return { list: list, before: before };
    }
    throw new Error(EV_FILE + ' keeps changing on GitHub. Please try again in a moment.');
  }

  async function evSave() {
    var e = $('evErr'); e.textContent = '';
    if (evSaving) return;
    if (!ev.loaded) { await popup('Not loaded', 'The events could not be loaded, so they cannot be saved.\nPlease reload the page.', OK); return; }
    var headline = $('evHeadline').value.trim(), date = $('evDate').value.trim();
    var desc = $('evText').value.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!headline) { e.textContent = 'Please enter the headline.'; $('evHeadline').focus(); return; }
    var de = evDateError(date);
    if (de) { e.textContent = de; $('evDate').focus(); return; }
    var iso = evIso(date);
    var btn = $('evSave'); evSaving = true; btn.disabled = true; btn.textContent = 'Saving …';
    evStatus('Saving the event …', true);
    try {
      var newPic = null, dropPic = evPic.remove && !evPic.blob;
      var change = function (list) {
        var i = list.findIndex(function (x) { return x.Event_Date === iso; });
        var old = i >= 0 ? list[i] : null, rest = old ? evImages(old).slice(1) : [];
        var imgs = evPic.blob && newPic ? [newPic].concat(rest)
          : dropPic ? rest
          : old ? evImages(old) : [];
        var r = Object.assign({}, old || {}, { Event_Headline: headline, Event_Date: iso, Event_Description: desc });
        if (imgs.length) r.Event_Images = imgs; else delete r.Event_Images;
        if (i >= 0) { list[i] = r; return 'updated'; }
        list.push(r);
        return 'saved';
      };
      if (!useGitHub()) {
        var local = ev.list.slice(); var act0 = change(local); // (no picture without GitHub)
        download(EV_FILE, evText(local), 'text/javascript');
        await popup('Downloaded', 'GitHub is not set up, so ' + EV_FILE + ' has been downloaded.\nPlease upload it to GitHub by hand.', OK);
        ev.list = local; evRender(); evReset(); evStatus('Event ' + act0 + ' (download).');
        return;
      }
      if (!(await ensureUnlocked())) { evStatus('Not saved.', true); return; }
      // Same date already exists, but it was not the one opened for editing: ask before replacing it
      var existing = evFind(ev.list, iso);
      if (existing && ev.loadedDate !== iso) {
        var rep = await popup('Replace event', 'There is already an event on ' + date + ': \"' + (existing.Event_Headline || '') + '\".\nReplace it with this one?',
          [{ label: 'Replace', value: true }, { label: 'Cancel', value: false, cls: 'ghost' }]);
        if (!rep) { evStatus('Not saved.', true); return; }
      }
      var action = 'saved';
      // Picture: upload a new one first (its own file), then save Upcoming_Events.js with its path
      if (evPic.blob) {
        btn.textContent = 'Uploading picture …';
        newPic = evPicPath(iso, headline);
        await GITHUB.writeBase64(newPic, await blobB64(evPic.blob), null,
          'Picture for event ' + date + (who ? ' (' + who + ')' : ''));
        btn.textContent = 'Saving …';
      }
      var res;
      try {
        res = await evCommit(function (l) { action = change(l); },
          function () { return 'Event ' + date + ' ' + action + (who ? ' (' + who + ')' : ''); });
      } catch (x) {
        if (newPic) GITHUB.remove(newPic, 'Unused picture removed').catch(function () {}); // not saved: picture not needed
        throw x;
      }
      var list = res.list;
      await evCleanupImages(res.before, list);
      ev.list = list; ev.loaded = true; evRender(); evReset();
      var t = new Date();
      evStatus('✓ Saved on GitHub at ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) +
        ' – visible on the website in about 1–2 minutes.');
      await popup('Saved', 'The event on ' + date + ' has been ' + action + ' on GitHub.\nIt will be visible on the home page (index.html) and on events.html in about 1–2 minutes.', OK);
    } catch (x) {
      e.textContent = 'Saving failed: ' + msgOf(x);
      evStatus('Not saved – see the error below.', true);
      await popup('Saving failed', 'The event could not be saved:\n' + msgOf(x), OK);
    } finally {
      evSaving = false; btn.textContent = 'Save event'; btn.disabled = false;
    }
  }

  async function evDelete() {
    var e = $('evErr'); e.textContent = '';
    if (evSaving || !ev.loadedDate) return;
    var iso = ev.loadedDate, date = evShow(iso);
    var ok = await popup('Delete event', 'Delete the event \"' + ($('evHeadline').value.trim() || date) + '\" on ' + date + '?',
      [{ label: 'Delete', value: true, cls: 'danger' }, { label: 'Cancel', value: false, cls: 'ghost' }]);
    if (!ok) return;
    var btn = $('evDel'); evSaving = true; btn.disabled = true;
    evStatus('Deleting the event …', true);
    try {
      if (!useGitHub()) {
        var local = ev.list.filter(function (x) { return x.Event_Date !== iso; });
        download(EV_FILE, evText(local), 'text/javascript');
        await popup('Downloaded', 'GitHub is not set up, so ' + EV_FILE + ' has been downloaded.\nPlease upload it to GitHub by hand.', OK);
        ev.list = local; evRender(); evReset(); evStatus('Event deleted (download).');
        return;
      }
      if (!(await ensureUnlocked())) { evStatus('Not deleted.', true); return; }
      var res = await evCommit(function (l) {
        var i = l.findIndex(function (x) { return x.Event_Date === iso; });
        if (i < 0) return false;
        l.splice(i, 1);
      }, 'Event ' + date + ' deleted' + (who ? ' (' + who + ')' : ''));
      if (res) { ev.list = res.list; await evCleanupImages(res.before, res.list); } else ev.list = ev.list.filter(function (x) { return x.Event_Date !== iso; });
      evRender(); evReset();
      evStatus('✓ Event deleted on GitHub – the change is visible on the website in about 1–2 minutes.');
    } catch (x) {
      e.textContent = 'Deleting failed: ' + msgOf(x);
      evStatus('Not deleted – see the error below.', true);
      await popup('Deleting failed', 'The event could not be deleted:\n' + msgOf(x), OK);
    } finally {
      evSaving = false; btn.disabled = false;
    }
  }

  $('evSave').addEventListener('click', function () { evSave().catch(function (x) { popup('Error', msgOf(x), OK); }); });
  $('evDel').addEventListener('click', function () { evDelete().catch(function (x) { popup('Error', msgOf(x), OK); }); });
  $('evNew').addEventListener('click', function () { evReset(); $('evHeadline').focus(); });

  // ---------- Hasher list (ACH3_Webpage.js) – Webmaster only ----------
  // Created by ACH3 Data, shown on hashers.html. The webmaster chooses the new file, it is checked
  // and saved on GitHub with the same access code as run.js.
  var HU_FILE = 'ACH3_Webpage.js';
  var hu = { text: null, name: '', count: 0, saving: false };
  function huStatus(text, dirty) { var el = $('huStatus'); el.textContent = text; el.classList.toggle('dirty', !!dirty); }
  function huShowLoaded(text) { var el = $('huLoaded'); el.textContent = text; el.hidden = !text; }
  function huHeader(text) { // first comment line, e.g. "ACH3_Webpage.js – created by ACH3 Data Ver. 1.0.100  on 2026-12-04 18:00"
    var m = /^\s*\/\/\s*(.+)/.exec(text || '');
    return m ? m[1].trim() : '';
  }
  // Checks that the text defines  var hashers = [ {name, lastRun, runs}, ... ];  -> number of hashers or throws
  function huCheck(text) {
    var list;
    try { list = new Function(text + '\n;return typeof hashers !== "undefined" ? hashers : null;')(); }
    catch (x) { throw new Error('The file is not a valid JavaScript file (' + x.message + ').'); }
    if (!Array.isArray(list)) throw new Error('The file does not contain the list \"var hashers = [ … ];\" – it is not an ACH3_Webpage.js file.');
    if (!list.length) throw new Error('The hasher list in this file is empty.');
    var bad = list.filter(function (h) { return !h || typeof h !== 'object' || typeof h.name !== 'string' || !h.name.trim() || isNaN(+h.runs) || isNaN(+h.lastRun); });
    if (bad.length) throw new Error(bad.length + ' of ' + list.length + ' entries are incomplete (each hasher needs name, lastRun and runs).');
    return list.length;
  }
  function huReset() {
    hu.text = null; hu.name = ''; hu.count = 0;
    $('huFile').value = ''; $('huName').textContent = 'No file chosen';
    huShowLoaded(''); $('huSave').disabled = true;
  }
  async function huCurrent() { // header of the file now on GitHub / the website
    var text = null;
    try { if (useGitHub() && GITHUB.unlocked()) text = (await GITHUB.read(HU_FILE)).text; } catch (e) {}
    if (text === null) {
      try {
        var r = await fetch('https://raw.githubusercontent.com/' + GH_REPO + '/' + GH_BRANCH + '/' + HU_FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (r.ok) text = await r.text();
      } catch (e) {}
    }
    if (text === null) { huStatus('The current file could not be loaded (you can still upload a new one).', true); return; }
    var head = huHeader(text);
    huStatus('Current file on GitHub: ' + (head || HU_FILE) + '.');
  }
  $('huFile').addEventListener('change', async function () {
    var f = this.files && this.files[0];
    $('huErr').textContent = '';
    if (!f) { huReset(); return; }
    $('huName').textContent = f.name;
    try {
      var text = (await f.text()).replace(/^\uFEFF/, '');
      hu.count = huCheck(text);
      hu.text = text; hu.name = f.name;
      var head = huHeader(text);
      huShowLoaded('✓ File is valid: ' + hu.count + ' hashers' + (head ? ' – ' + head : '') + '. Click \"Upload to GitHub\" to publish it.');
      $('huSave').disabled = false;
    } catch (x) {
      hu.text = null; hu.count = 0;
      huShowLoaded(''); $('huSave').disabled = true;
      $('huErr').textContent = msgOf(x);
    }
  });
  async function huSave() {
    var e = $('huErr'); e.textContent = '';
    if (hu.saving || hu.text === null) return;
    if (!useGitHub()) { await popup('GitHub not set up', 'GitHub is not set up, so the file cannot be uploaded.\nPlease set it up on \"Set up GitHub\" first.', OK); return; }
    var btn = $('huSave'); hu.saving = true; btn.disabled = true; btn.textContent = 'Uploading …';
    huStatus('Uploading the hasher list …', true);
    try {
      if (!(await ensureUnlocked())) { huStatus('Not uploaded.', true); return; }
      var sha = null;
      try { sha = (await GITHUB.read(HU_FILE)).sha; } catch (x) { if (x.status !== 404) throw x; }
      try {
        await GITHUB.write(HU_FILE, hu.text, sha, 'Hasher list updated: ' + (huHeader(hu.text) || hu.name) + (who ? ' (' + who + ')' : ''));
      } catch (x) {
        if (!x.conflict) throw x;
        // changed in the meantime: take the new version number and try once more
        sha = (await GITHUB.read(HU_FILE)).sha;
        await GITHUB.write(HU_FILE, hu.text, sha, 'Hasher list updated: ' + (huHeader(hu.text) || hu.name) + (who ? ' (' + who + ')' : ''));
      }
      var t = new Date(), n = hu.count;
      huReset();
      huStatus('✓ Uploaded to GitHub at ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) +
        ' (' + n + ' hashers) – visible on hashers.html in about 1–2 minutes.');
      await popup('Uploaded', 'The hasher list (' + n + ' hashers) has been saved on GitHub.\nIt will be visible on hashers.html in about 1–2 minutes.', OK);
    } catch (x) {
      e.textContent = 'Upload failed: ' + msgOf(x);
      huStatus('Not uploaded – see the error below.', true);
      await popup('Upload failed', 'The hasher list could not be uploaded:\n' + msgOf(x), OK);
    } finally {
      hu.saving = false; btn.textContent = 'Upload to GitHub'; btn.disabled = hu.text === null;
    }
  }
  $('huSave').addEventListener('click', function () { huSave().catch(function (x) { popup('Error', msgOf(x), OK); }); });
  $('huForm').addEventListener('submit', function (e) { e.preventDefault(); });
  window.addEventListener('beforeunload', function (e) { if (hu.text !== null) { e.preventDefault(); e.returnValue = ''; } });

  picAllow(true); // pictures need the GitHub access
  autoUnlock(); // Password stored in Clerk: unlock right away in the background
  if (canPublish) {
    $('hareEditor').hidden = false;
    hlLoad();
    $('eventEditor').hidden = false;
    if (useGitHub()) $('evPicBox').hidden = false; // pictures need the GitHub access
    evLoad();
    if (isWebmaster) { $('hasherUpload').hidden = false; huCurrent(); } // hasher list: webmaster only
    $('webmaster').hidden = false;
    $('wmTitle').textContent = roleName;
    if (isModerator) document.querySelectorAll('#webmaster .wm-only').forEach(function (el) { el.hidden = true; });
    var ghEl = $('ghStatus');
    if (ghEl) {
      ghEl.textContent = useGitHub()
        ? '✓ GitHub is set up – Save publishes run.js, the hare list, the events and the hasher list directly (' +
          (autoPw ? 'unlocked automatically' : roleName + ' password once per session') + ').'
        : isModerator
          ? 'Moderator access to GitHub has not been set up yet – please contact the webmaster.'
          : 'GitHub is not set up – run.js has to be uploaded by hand.';
    }
    $('importBtn').addEventListener('click', function () {
      importEntries().catch(function (e) { popup('Error', msgOf(e), OK); });
    });
    showPending();
  }
})();
