// Reads and writes files directly in the GitHub repository (GitHub API).
// For the webmaster, moderators and members (members: only upcoming runs, see eingabe.js). The access code is stored ENCRYPTED in
// github-config.js (AES-GCM, key derived from the webmaster password with PBKDF2),
// plus optionally a second copy encrypted with the moderator password
// (GITHUB_CONFIG.moderator) and a third copy encrypted with the member password
// (GITHUB_CONFIG.member). Without one of these passwords it is useless. After unlocking, the plain code is kept only
// for this browser tab (sessionStorage) and is gone when the tab is closed.
// Set up / change on github-setup.html.
var GITHUB = (function () {
  var REPO = 'Wolfgang-88/Angeles-City-Hash-House-Harriers', BRANCH = 'main';
  var SESSION_KEY = 'achhh_gh_token';
  var API = 'https://api.github.com/repos/' + REPO;
  var ITER = 600000; // PBKDF2 rounds: makes guessing the password very slow

  function cfg() { return (typeof GITHUB_CONFIG !== 'undefined' && GITHUB_CONFIG) || null; }
  function sessionToken() { try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) { return ''; } }
  try { localStorage.removeItem(SESSION_KEY); } catch (e) {} // code of the earlier version (stored per computer)

  function headers(t) {
    return {
      'Authorization': 'Bearer ' + t,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  // ---------- Base64 ----------
  function bytesToB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function toB64(text) { return bytesToB64(new TextEncoder().encode(text)); }
  function fromB64(b64) { return new TextDecoder('utf-8').decode(b64ToBytes(b64)); }

  // ---------- Encryption of the access code ----------
  async function deriveKey(password, salt, iter) {
    if (!window.crypto || !crypto.subtle) throw new Error('This browser cannot encrypt here. Please open the website via https://.');
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(token, password) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(password, salt, ITER);
    var data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(token)));
    return { v: 1, iter: ITER, salt: bytesToB64(salt), iv: bytesToB64(iv), data: bytesToB64(data) };
  }
  async function decrypt(enc, password, label) {
    var key = await deriveKey(password, b64ToBytes(enc.salt), enc.iter);
    try {
      var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(enc.iv) }, key, b64ToBytes(enc.data));
      return new TextDecoder().decode(plain);
    } catch (e) { throw new Error('Wrong ' + (label || 'webmaster password') + '.'); }
  }
  function validEnc(c) { return !!(c && c.data && c.salt && c.iv); }
  // enc = webmaster copy; mod = moderator copy, mem = member copy (both optional)
  function configText(enc, mod, mem) {
    var all = Object.assign({}, enc);
    delete all.moderator; delete all.member;
    if (mod) all.moderator = mod;
    if (mem) all.member = mem;
    return '// GitHub access for the webmaster (and moderators, members) – ENCRYPTED with the webmaster password\n' +
      '// (and the moderator / member password). Created on github-setup.html – do not edit by hand.\n' +
      'var GITHUB_CONFIG = ' + JSON.stringify(all, null, 2) + ';\n';
  }

  // ---------- GitHub API ----------
  async function fail(r) {
    var j = await r.json().catch(function () { return {}; });
    var m = j.message || ('HTTP ' + r.status);
    if (r.status === 401) m = 'The GitHub access code is invalid or has expired. Please enter a new one on "Set up GitHub".';
    else if (r.status === 403) m = 'The GitHub access code has no read/write access to ' + REPO +
      ' (needed: "Contents: Read and write"). GitHub says: ' + (j.message || r.status);
    var e = new Error(m); e.status = r.status; throw e;
  }
  function need(t) { if (!t) throw new Error('GitHub is not unlocked.'); return t; }

  // -> { text, sha }
  async function read(path, t) {
    t = need(t || sessionToken());
    var r = await fetch(API + '/contents/' + path + '?ref=' + BRANCH + '&t=' + Date.now(), { headers: headers(t), cache: 'no-store' });
    if (!r.ok) await fail(r);
    var j = await r.json();
    return { text: fromB64(j.content || ''), sha: j.sha };
  }

  // Writes the file as a new commit. sha = version that was read (protects against overwriting newer changes);
  // leave it out for a new file.
  async function write(path, text, sha, message, t) {
    t = need(t || sessionToken());
    var body = { message: message, content: toB64(text), branch: BRANCH };
    if (sha) body.sha = sha;
    var r = await fetch(API + '/contents/' + path, {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(t)),
      body: JSON.stringify(body)
    });
    if (r.status === 409 || r.status === 422) { var e = new Error(path + ' was changed on GitHub in the meantime.'); e.conflict = true; throw e; }
    if (!r.ok) await fail(r);
    return r.json();
  }

  // Binary file (e.g. a picture), content already Base64. New file: sha = null.
  async function writeBase64(path, b64, sha, message, t) {
    t = need(t || sessionToken());
    var body = { message: message, content: b64, branch: BRANCH };
    if (sha) body.sha = sha;
    var r = await fetch(API + '/contents/' + encodePath(path), {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(t)),
      body: JSON.stringify(body)
    });
    if (r.status === 409 || r.status === 422) { var e = new Error(path + ' was changed on GitHub in the meantime.'); e.conflict = true; throw e; }
    if (!r.ok) await fail(r);
    return r.json();
  }
  function encodePath(p) { return String(p).split('/').map(encodeURIComponent).join('/'); }

  // Deletes a file. Does nothing if it does not exist.
  async function remove(path, message, t) {
    t = need(t || sessionToken());
    var g = await fetch(API + '/contents/' + encodePath(path) + '?ref=' + BRANCH + '&t=' + Date.now(), { headers: headers(t), cache: 'no-store' });
    if (g.status === 404) return false;
    if (!g.ok) await fail(g);
    var sha = (await g.json()).sha;
    var r = await fetch(API + '/contents/' + encodePath(path), {
      method: 'DELETE',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(t)),
      body: JSON.stringify({ message: message, sha: sha, branch: BRANCH })
    });
    if (r.status === 404) return false;
    if (!r.ok) await fail(r);
    return true;
  }

  async function test(t) {
    try { await read('run.js', t); }
    catch (e) {
      if (e.status === 404) throw new Error('The access code has no access to the repository ' + REPO + ' (select it under "Repository access").');
      throw e;
    }
    var r = await fetch(API, { headers: headers(t), cache: 'no-store' });
    if (!r.ok) await fail(r);
    var j = await r.json();
    if (j.permissions && j.permissions.push === false) throw new Error('This access code is not allowed to write to the repository.');
  }

  // The encrypted copy of the access code for a role
  function copyFor(c, role) { return !c ? null : role === 'moderator' || role === 'member' ? c[role] : c; }

  // Webmaster: adds/replaces (password) or removes (password = null) the moderator or member copy.
  // The other copies stay as they are. Needs GitHub to be unlocked.
  async function changeCopy(role, password, message) {
    var t = need(sessionToken());
    var cur = await read('github-config.js', t);
    var main = null;
    try { main = new Function(cur.text + '\n;return typeof GITHUB_CONFIG !== "undefined" ? GITHUB_CONFIG : null;')(); } catch (e) {}
    if (!validEnc(main)) throw new Error('github-config.js on GitHub cannot be read. Please set up GitHub first.');
    if (password !== null) { // every role needs its own password
      var others = ['webmaster', 'moderator', 'member'].filter(function (r) { return r !== role && validEnc(copyFor(main, r)); });
      for (var i = 0; i < others.length; i++) {
        var same = await decrypt(copyFor(main, others[i]), password).then(function () { return true; }, function () { return false; });
        if (same) throw new Error('This is already the ' + others[i] + ' password. Please choose a different one.');
      }
    }
    var copies = { moderator: main.moderator, member: main.member };
    copies[role] = password === null ? null : await encrypt(t, password);
    var text = configText(main, copies.moderator, copies.member);
    await write('github-config.js', text, cur.sha, message, t);
    return text;
  }

  return {
    repo: REPO,
    // role: 'webmaster' (default), 'moderator' or 'member'
    configured: function (role) { return validEnc(copyFor(cfg(), role)); },
    unlocked: function () { return !!sessionToken(); },
    unlock: async function (password, role) {
      var t = await decrypt(copyFor(cfg(), role), password, (role || 'webmaster') + ' password');
      sessionStorage.setItem(SESSION_KEY, t);
    },
    lock: function () { try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {} },
    read: read,
    write: write,
    writeBase64: writeBase64,
    remove: remove,
    test: test,
    // Setup: checks the code, encrypts it with the password, writes github-config.js to GitHub.
    // Returns the file text (so it can also be saved in the local website folder).
    setup: async function (token, password) {
      await test(token);
      var text = configText(await encrypt(token, password));
      var sha = null;
      try { sha = (await read('github-config.js', token)).sha; } catch (e) { if (e.status !== 404) throw e; }
      await write('github-config.js', text, sha, 'GitHub-Zugang (verschlüsselt) aktualisiert', token);
      sessionStorage.setItem(SESSION_KEY, token);
      return text;
    },
    // Webmaster: sets up (or changes) / removes the access of the moderators and of the members
    setupModerator: function (password) { return changeCopy('moderator', password, 'Moderator-Zugang (verschlüsselt) aktualisiert'); },
    removeModerator: function () { return changeCopy('moderator', null, 'Moderator-Zugang entfernt'); },
    setupMember: function (password) { return changeCopy('member', password, 'Member-Zugang (verschlüsselt) aktualisiert'); },
    removeMember: function () { return changeCopy('member', null, 'Member-Zugang entfernt'); }
  };
})();
