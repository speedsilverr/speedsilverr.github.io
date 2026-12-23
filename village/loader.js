/* Life village, hosted copy: the lock on the front door.

   This file and a lock screen are all a visitor gets. The village itself (its page and its code) is in app.enc, encrypted.
   The key to app.enc is kept in the private save repository, so it takes the access token to fetch it. The token is stored
   on this device only, encrypted under the password, together with that key. */
(function () {
  'use strict';
  var SITE = {"owner":"speedsilverr","repo":"life-village","branch":"main","api":"https://api.github.com"};
  var VAULT = 'aetherhold:vault', CACHE = 'aetherhold:hubcache', ROUNDS = 600000, KEY_PATH = 'data/site.key';
  var me = { token: null, key: null, siteKey: null, booted: false, renewed: null };
  /* The site has two pages behind this one lock: the village (index.html, app.enc) and the plots (plots.html, plots.enc).
     The page says which it is with data-app on <html>. */
  var BUNDLE = document.documentElement.getAttribute('data-app') === 'plots' ? 'plots.enc' : 'app.enc';

  function $(s) { return document.querySelector(s); }
  function add(e, c) { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(function (x) { add(e, x); }); else e.appendChild(c.nodeType ? c : document.createTextNode(String(c))); }
  function h(tag, attrs) {
    var e = document.createElement(tag), k, v, i;
    if (attrs) for (k in attrs) {
      v = attrs[k]; if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'hidden' || k === 'checked') e[k] = !!v; else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function b64(bytes) { var s = '', i; for (i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(str) { var s = atob(String(str || '').replace(/\s+/g, '')), a = new Uint8Array(s.length), i; for (i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function utf8(str) { return new TextEncoder().encode(str); }
  function text8(bytes) { return new TextDecoder().decode(bytes); }

  /* the password: it turns into a key (slowly, on purpose), and the key opens the box that holds the token */
  function kdf(pass, salt, rounds) {
    return crypto.subtle.importKey('raw', utf8(pass), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: rounds, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function seal(key, obj) { var iv = crypto.getRandomValues(new Uint8Array(12)); return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, utf8(JSON.stringify(obj))).then(function (ct) { return { iv: b64(iv), box: b64(new Uint8Array(ct)) }; }); }
  function unseal(key, o) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.box)).then(function (pt) { return JSON.parse(text8(new Uint8Array(pt))); }); }
  function keyStore(mode, fn) {   // "stay unlocked" keeps the key on the device in a form the page can use but can't read out
    return new Promise(function (res, rej) {
      var rq; try { rq = indexedDB.open('aetherhold', 1); } catch (e) { rej(e); return; }
      rq.onupgradeneeded = function () { rq.result.createObjectStore('keys'); };
      rq.onerror = function () { rej(rq.error); };
      rq.onsuccess = function () {
        var db = rq.result, tx, out;
        try { tx = db.transaction('keys', mode); out = fn(tx.objectStore('keys')); } catch (e) { db.close(); rej(e); return; }
        tx.oncomplete = function () { db.close(); res(out ? out.result : undefined); };
        tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
      };
    });
  }
  /* Going from one page of the site to the other must not ask for the password again. The page being left puts the key
     down under 'hop' (in the same form as "stay unlocked": usable, not readable); the page arriving picks it up at once
     and deletes it. One left lying for more than 20 seconds is ignored. */
  function hop() { return keyStore('readwrite', function (s) { return s.put({ key: me.key, at: Date.now() }, 'hop'); }).then(null, function () { }); }
  function takeHop() {
    return keyStore('readwrite', function (s) { var g = s.get('hop'); s.delete('hop'); return g; })
      .then(function (o) { return o && o.key && Date.now() - o.at < 20000 ? o.key : null; }, function () { return null; });
  }
  function remember(on) { return keyStore('readwrite', function (s) { return on ? s.put(me.key, 'k') : s.delete('k'); }).then(null, function () { }); }
  function readVault() { try { var v = JSON.parse(localStorage.getItem(VAULT) || 'null'); return v && v.v === 1 && v.salt && v.box ? v : null; } catch (e) { return null; } }
  function writeVault(box, salt) {   // the token and the site key, sealed; the salt only changes when the password does
    var v = readVault() || { v: 1 };
    if (salt) { v.salt = b64(salt); v.rounds = ROUNDS; }
    v.iv = box.iv; v.box = box.box; localStorage.setItem(VAULT, JSON.stringify(v));
  }

  /* GitHub, only as far as the door needs it */
  function trouble(status, code) { var e = new Error('GitHub answered ' + status); e.status = status; e.code = code; return e; }
  function failOf(r) { var s = r.status; return trouble(s, s === 401 ? 'auth' : s === 403 || s === 429 ? 'refused' : s === 404 ? 'missing' : 'unavailable'); }
  function req(path, tok) {
    return fetch(SITE.api + '/repos/' + SITE.owner + '/' + SITE.repo + (path ? '/' + path : ''), { headers: { 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + tok }, cache: 'no-store' })
      .then(null, function () { throw trouble(0, 'unavailable'); });
  }
  function check(tok) { return req('', tok).then(function (r) { if (!r.ok) throw failOf(r); }); }   // does this token open the save repository?
  function fetchSiteKey(tok) {
    return req('contents/' + KEY_PATH + '?ref=' + encodeURIComponent(SITE.branch), tok).then(function (r) {
      if (r.status === 404) throw trouble(404, 'nokey');
      if (!r.ok) throw failOf(r);
      return r.json();
    }).then(function (o) { var k = text8(unb64(o.content)).trim(), n = 0; try { n = unb64(k).length; } catch (e) { /* not a key */ } if (n !== 32) throw trouble(200, 'nokey'); return k; });
  }
  function openBundle(siteKey) {   // app.enc is 12 bytes of nonce, then the village, encrypted
    return fetch(BUNDLE, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw trouble(r.status, 'unavailable'); return r.arrayBuffer(); }, function () { throw trouble(0, 'unavailable'); }).then(function (buf) {
      var all = new Uint8Array(buf);
      return Promise.resolve().then(function () { return crypto.subtle.importKey('raw', unb64(siteKey), 'AES-GCM', false, ['decrypt']); })
        .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12)); })
        .then(function (pt) { return JSON.parse(text8(new Uint8Array(pt))); }, function () { throw trouble(0, 'stale'); });
    });
  }

  /* opening up */
  function run(code) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), s = document.createElement('script');
      s.onload = function () { URL.revokeObjectURL(url); res(); }; s.onerror = function () { rej(new Error('script')); };
      s.src = url; document.body.appendChild(s);
    });
  }
  function unlockScreen() { var box = $('#lock'); if (box) box.remove(); document.body.classList.remove('locked'); }
  function boot(b) {
    if (me.booted) return null;
    me.booted = true;
    var st = document.createElement('style'); st.textContent = b.css; document.head.appendChild(st);
    unlockScreen();
    document.body.insertAdjacentHTML('afterbegin', b.body);
    window.VILLAGE_SITE = {
      owner: SITE.owner, repo: SITE.repo, branch: SITE.branch, api: SITE.api,
      session: {
        token: me.token, key: me.key,
        renew: function (note) { return new Promise(function (res) { me.renewed = res; lockScreen('token', note); }); },   // the village asks for this when GitHub turns the token away
        lock: function () { var go = function () { location.reload(); }; remember(false).then(go, go); },
        go: function (url) { var leave = function () { location.href = url; }; hop().then(leave, leave); }   // to the site's other page, still unlocked
      }
    };
    return (b.scene ? run(b.scene) : Promise.resolve()).then(function () { return run(b.app); });
  }
  function enter() {   // token and site key in hand
    return openBundle(me.siteKey).then(null, function (e) {
      if (e.code !== 'stale') throw e;
      return fetchSiteKey(me.token).then(function (k) {   // the site was rebuilt with a new key since this device last looked
        me.siteKey = k;
        return seal(me.key, { token: me.token, siteKey: k }).then(function (box) { writeVault(box); return openBundle(k); });
      });
    }).then(boot);
  }
  function why(e) {
    var c = e && e.code, where = SITE.owner + '/' + SITE.repo;
    if (c === 'auth') return "GitHub doesn't accept that token. Check that all of it was copied.";
    if (c === 'missing') return "That token can't see " + where + '. When you make it, choose that repository under “Only select repositories”.';
    if (c === 'refused') return 'GitHub refused the request. Wait a minute and try again.';
    if (c === 'unavailable') return "Can't reach the village. Check your connection and try again.";
    if (c === 'nokey') return where + ' has no site key yet. The village has to be pushed to it first.';
    if (c === 'stale') return "This device couldn't open the latest version of the village. Try again in a minute.";
    if (e && e.name === 'QuotaExceededError') return "This browser won't store anything for this site. Leave private browsing and try again.";
    return "That didn't work. Try again.";
  }
  function stuck(e) {   // opening failed after the password was accepted
    if (me.booted) return;
    if (e && e.code === 'auth' && me.key) lockScreen('token', 'GitHub no longer accepts the saved access token. It may have expired or been deleted.');
    else lockScreen(readVault() ? 'unlock' : 'setup', me.key ? why(e) : '');
  }

  function lockScreen(kind, note) {
    if (kind === 'token' && !me.key) kind = readVault() ? 'unlock' : 'setup';
    document.body.classList.add('locked');
    var old = $('#lock'); if (old) old.remove();
    var where = SITE.owner + '/' + SITE.repo, err = h('p', { class: 'lk-err', id: 'lock-err', role: 'alert', text: note || '' }), go = null, form;
    var fail = function (msg) { err.textContent = msg; if (go) { go.disabled = false; go.textContent = go._t; } };
    var busy = function (msg) { err.textContent = ''; go.disabled = true; go.textContent = msg; };
    var field = function (label, id, auto) { return h('label', { class: 'lk-f' }, label, h('input', { class: 'lk-inp', type: 'password', id: id, autocomplete: auto, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' })); };
    var keep = function () { return h('label', { class: 'lk-keep' }, h('input', { type: 'checkbox', id: 'lock-keep' }), 'Stay unlocked on this device'); };
    var button = function (text) { go = h('button', { class: 'lk-btn', type: 'submit', id: 'lock-go' }, text); go._t = text; return go; };
    var tokenHelp = function () {
      var url = 'https://github.com/settings/personal-access-tokens/new?name=Village&description=Lets+the+village+page+read+and+write+its+save&target_name=' + encodeURIComponent(SITE.owner) + '&contents=write&expires_in=365';
      return h('details', null, h('summary', null, 'Where do I get the token?'), h('ol', null,
        h('li', null, 'Signed in to GitHub, open ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'the new token page'), '.'),
        h('li', null, 'Under Repository access choose “Only select repositories”, then ' + where + '.'),
        h('li', null, 'Under Permissions, Repository permissions, set Contents to “Read and write”.'),
        h('li', null, 'Generate the token, copy it and paste it here.')),
        h('p', null, 'You do this once per device, and again when the token expires.'));
    };
    var title, intro, body;
    if (kind === 'nope') {
      title = "This browser can't open the village"; intro = 'It has no secure storage for the access token. Use a current version of Chrome, Safari, Edge or Firefox, over https.'; body = [];
    } else if (kind === 'setup') {
      title = 'Set up this device'; intro = 'This village is private. To open it here, paste an access token for its save (' + where + ') once and choose a password. The token stays on this device, locked with that password.';
      body = [field('Access token', 'lock-token', 'off'), field('Choose a password', 'lock-pass', 'new-password'), field('Password again', 'lock-pass2', 'new-password'), keep(), err, button('Open the village'), tokenHelp()];
    } else if (kind === 'token') {
      title = 'A new access token is needed'; intro = 'Nothing is lost: changes made here are kept on this device until they can be sent.';
      body = [field('New access token', 'lock-token', 'off'), err, button('Carry on'), tokenHelp()];
    } else {
      title = 'This village is locked'; intro = 'Enter your password to open it on this device.';
      var reset = h('button', { class: 'lk-link', type: 'button', id: 'lock-reset', onclick: function () {
        if (!reset._sure) { reset._sure = true; reset.textContent = 'Press again to forget the saved token on this device. The village itself is not touched.'; return; }
        try { localStorage.removeItem(VAULT); localStorage.removeItem(CACHE); } catch (e) { /* nothing stored */ }
        var again = function () { location.reload(); }; me.token = me.key = null; remember(false).then(again, again);
      } }, 'Forgot the password? Reset this device');
      body = [field('Password', 'lock-pass', 'current-password'), keep(), err, button('Unlock'), reset];
    }
    form = h('form', { class: 'lk-card', novalidate: true, onsubmit: function (ev) {
      ev.preventDefault(); if (!go || go.disabled) return;
      var tok = $('#lock-token') ? $('#lock-token').value.trim() : '', pw = $('#lock-pass') ? $('#lock-pass').value : '', stay = $('#lock-keep') ? $('#lock-keep').checked : false;
      var lost = function (e) { if (!me.booted) me.token = null; fail(why(e)); };
      if (kind === 'setup') {
        if (!tok) return fail('Paste the access token first.');
        if (pw.length < 8) return fail('Use a password of at least 8 characters.');
        if (pw !== $('#lock-pass2').value) return fail("The two passwords don't match.");
        busy('Checking the token');
        check(tok).then(function () { return fetchSiteKey(tok); }).then(function (siteKey) {
          busy('Locking it with your password');
          var salt = crypto.getRandomValues(new Uint8Array(16));
          return kdf(pw, salt, ROUNDS).then(function (key) {
            return seal(key, { token: tok, siteKey: siteKey }).then(function (box) {
              writeVault(box, salt);
              try { localStorage.removeItem(CACHE); } catch (e) { /* none */ }
              me.key = key; me.token = tok; me.siteKey = siteKey; return remember(stay);
            });
          });
        }).then(function () { busy('Opening the village'); return enter(); }).then(null, function (e) { if (me.key && !me.booted && readVault()) { stuck(e); return; } lost(e); });
      } else if (kind === 'token') {
        if (!tok) return fail('Paste the access token first.');
        busy('Checking the token');
        check(tok).then(function () { return seal(me.key, { token: tok, siteKey: me.siteKey }); }).then(function (box) {
          writeVault(box); me.token = tok;
          if (!me.booted) return enter();
          unlockScreen(); var done = me.renewed; me.renewed = null; if (done) done(tok);
          return null;
        }).then(null, lost);
      } else {
        var vault = readVault();
        if (!vault) { lockScreen('setup'); return; }
        if (!pw) return fail('Type your password.');
        busy('Unlocking');
        kdf(pw, unb64(vault.salt), vault.rounds || ROUNDS).then(function (key) { return unseal(key, vault).then(function (o) { me.key = key; me.token = o.token; me.siteKey = o.siteKey; return remember(stay); }); })
          .then(function () { busy('Opening the village'); return enter().then(null, stuck); }, function () { me.key = me.token = null; fail("That's not the password."); });
      }
    } }, h('h2', { id: 'lock-h', text: title }), h('p', { class: 'lk-muted', text: intro }), h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'village', hidden: true }), body);
    document.body.appendChild(h('div', { id: 'lock', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lock-h' }, form));
    var first = form.querySelector('input.lk-inp'); if (first) { try { first.focus(); } catch (e) { /* not focusable yet */ } }
  }

  function start() {
    if (!window.crypto || !crypto.subtle || !window.TextEncoder || !window.indexedDB) { lockScreen('nope'); return; }
    var vault = readVault();
    if (!vault) { lockScreen('setup'); return; }
    takeHop().then(function (hk) { return hk || keyStore('readonly', function (s) { return s.get('k'); }); }).then(function (key) {
      if (!key) { lockScreen('unlock'); return null; }
      return unseal(key, vault).then(function (o) { me.key = key; me.token = o.token; me.siteKey = o.siteKey; }, function () { throw trouble(0, 'key'); }).then(enter);
    }).then(null, function (e) { if (e && e.code === 'key') { me.key = me.token = null; lockScreen('unlock'); } else stuck(e); });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { });
  start();
})();
