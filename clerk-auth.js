// Log In with Clerk (clerk.com). Needs clerk-config.js before it.
// The role of each user is set by the webmaster in the Clerk dashboard:
//   Users → choose the user → Metadata → Public, e.g.
//   {"role": "moderator", "name": "Hash Name", "moderatorPassword": "…"}   (password optional)
//   {"role": "webmaster", "name": "Hash Name", "webmasterPassword": "…"}   (password optional)
// The optional password unlocks GitHub automatically (ACH3 Login Manager can send it to Clerk).
//   {"memberPassword": "…"}   for members (optional, no role needed)
// Users WITHOUT a role are members (no entry needed). The name shown is "name", otherwise the
// first/last name, otherwise the username. An unknown role (typing error) gives no access.
// Users cannot change this data themselves.
// IMPORTANT: Clerk → Access mode must be "Invite-only", otherwise anybody could register as a member.
//
// NOTE: this only controls what the website shows. Publishing is protected separately by the
// encrypted GitHub access code (github-config.js / github.js).
var AUTH = (function () {
  var ROLES = ['member', 'moderator', 'webmaster'];
  var GH_SESSION_KEY = 'achhh_gh_token'; // same as in github.js

  function addScript(src, attrs) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      Object.keys(attrs || {}).forEach(function (k) { s.setAttribute(k, attrs[k]); });
      s.onload = resolve;
      s.onerror = function () { reject(new Error('The log in service could not be reached. Please check the internet connection and reload the page.')); };
      document.head.appendChild(s);
    });
  }

  // The publishable key contains the address of the Clerk server (Base64, ends with "$")
  function clerkHost(key) {
    if (/^sk_/.test(key)) throw new Error('clerk-config.js contains the SECRET key. Please delete this key in the Clerk dashboard and use the publishable key (pk_…).');
    var m = /^pk_(test|live)_(.+)$/.exec(key), host = '';
    try { host = m ? atob(m[2]).replace(/\$$/, '') : ''; } catch (e) {}
    if (!/^[a-z0-9.-]+\.[a-z]+$/i.test(host)) throw new Error('The log in is not set up yet (clerk-config.js).');
    return host;
  }

  var loading = null;
  function load() { // -> Clerk, ready to use
    if (!loading) loading = (async function () {
      var key = String((typeof CLERK_CONFIG !== 'undefined' && CLERK_CONFIG.publishableKey) || '').trim();
      var base = 'https://' + clerkHost(key) + '/npm/@clerk/';
      await Promise.all([
        addScript(base + 'ui@1/dist/ui.browser.js'),
        addScript(base + 'clerk-js@6/dist/clerk.browser.js', { 'data-clerk-publishable-key': key })
      ]);
      await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
      if (!window.Clerk.user) forgetGitHub();
      return window.Clerk;
    })();
    return loading;
  }

  function forgetGitHub() { try { sessionStorage.removeItem(GH_SESSION_KEY); } catch (e) {} }

  // -> { name, role, githubPassword } or null (not logged in, or unknown role)
  function member() {
    var u = window.Clerk && window.Clerk.user;
    if (!u) return null;
    var d = u.publicMetadata || {};
    var role = String(d.role || 'member').trim().toLowerCase();
    if (ROLES.indexOf(role) < 0) return null;
    var mail = u.primaryEmailAddress ? u.primaryEmailAddress.emailAddress : '';
    var pw = d[role + 'Password']; // memberPassword / moderatorPassword / webmasterPassword
    return {
      name: String(d.name || u.fullName || u.username || mail || 'Member').trim(),
      role: role,
      githubPassword: typeof pw === 'string' ? pw : ''
    };
  }

  async function logout() {
    var c = await load();
    forgetGitHub();
    await c.signOut({ redirectUrl: new URL('index.html', location.href).href });
  }

  // For protected pages (<html class="auth-wait">): shows the page only for the given roles.
  // The Promise is only fulfilled when access is allowed.
  function protect(roles) {
    return new Promise(function (resolve) {
      load().then(function () {
        var m = member();
        if (!m) { location.replace('pw.html'); return; } // pw.html shows the log in or explains the missing role
        if (roles && roles.indexOf(m.role) < 0) { location.replace('eingabe.html'); return; }
        document.documentElement.classList.remove('auth-wait');
        resolve(m);
      }).catch(function (e) {
        console.error(e);
        document.documentElement.setAttribute('data-auth-error', e && e.message ? e.message : String(e));
      });
    });
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.logout');
    if (!a) return;
    e.preventDefault();
    logout().catch(function (x) { alert('Log out failed: ' + (x && x.message ? x.message : x)); });
  });

  return { load: load, member: member, protect: protect, logout: logout };
})();
