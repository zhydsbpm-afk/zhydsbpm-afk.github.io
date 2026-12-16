/*!
 * Kestrel chat widget: a dependency-free floating support chat.
 *
 * Drop-in: include widget.css + widget.js (and a responder, e.g. bot-demo.js).
 * Optional config BEFORE this script:
 *
 *   window.KestrelChatConfig = {
 *     assistantName: 'Wren',
 *     subtitle: 'Kestrel Bay Dental',
 *     storageKey: 'kestrel-chat-v1',
 *     // Any async function (message, history) => ({ text, quickReplies?, meta? })
 *     // history = previous messages, oldest first: [{ role: 'user'|'bot', text, meta }]
 *     responder: null,            // defaults to window.KestrelBot.respond (demo brain)
 *   };
 *
 * Going live (see server-example/README.md):
 *
 *   KestrelChat.setResponder(async (message, history) => {
 *     const messages = history.concat({ role: 'user', text: message })
 *       .map(m => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.text }));
 *     const res = await fetch('https://chat.your-clinic.com/chat', {
 *       method: 'POST', headers: { 'content-type': 'application/json' },
 *       body: JSON.stringify({ messages })
 *     });
 *     const data = await res.json().catch(() => ({}));
 *     if (!data.reply) throw new Error('Chat service unavailable');
 *     return { text: data.reply };   // the proxy always sends a friendly reply, even on errors
 *   });
 *
 * Public API: KestrelChat.open() / close() / toggle() / send(text) / reset() /
 *             setResponder(fn) / playDemo()
 * Page hooks: <button data-chat-open>   <button data-chat-send="Book an appointment">
 * URL hook:   #demo-chat opens the panel with a pre-played sample exchange.
 *
 * All bot text is HTML-escaped first, then a tiny markdown subset is applied
 * (**bold**, *italic*, [links](https://...), "- " bullet lists, "1. " lists).
 * Only http(s), mailto:, tel: and #anchor links are ever rendered.
 */
(function (root, factory) {
  'use strict';
  var out = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = out;
})(typeof window !== 'undefined' ? window : globalThis, function (window) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Safe formatting (pure functions, also used by tests in Node)
   * ------------------------------------------------------------------ */
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isSafeUrl(url) {
    return /^(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|tel:[+\d][\d\s().-]*|#[\w-]*)$/i.test(url);
  }

  function emphasis(s) {
    // s is already escaped
    s = s.replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(>])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,!?:;<])/g, '$1<em>$2</em>');
    return s;
  }

  function inline(raw) {
    var links = [];
    var s = String(raw).replace(/\u0000/g, '');
    s = s.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,600})\)/g, function (m, label, url) {
      links.push({ label: label, url: url });
      return '\u0000' + (links.length - 1) + '\u0000';
    });
    s = emphasis(escapeHtml(s));
    return s.replace(/\u0000(\d+)\u0000/g, function (m, i) {
      var l = links[+i];
      var label = emphasis(escapeHtml(l.label));
      if (!isSafeUrl(l.url)) return label;
      var external = /^https?:/i.test(l.url);
      return '<a href="' + escapeHtml(l.url) + '"' + (external ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + label + '</a>';
    });
  }

  function formatMessage(text) {
    var lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    var html = [], para = [], list = null, m;
    function flushPara() { if (para.length) { html.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } }
    function flushList() {
      if (list) { html.push('<' + list.type + '>' + list.items.map(function (i) { return '<li>' + inline(i) + '</li>'; }).join('') + '</' + list.type + '>'); list = null; }
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\s*$/.test(line)) { flushPara(); flushList(); continue; }
      if (/^\s*-{3,}\s*$/.test(line)) { flushPara(); flushList(); html.push('<hr>'); continue; }
      if ((m = line.match(/^\s*[-•]\s+(.*)$/))) {
        flushPara();
        if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; }
        list.items.push(m[1]); continue;
      }
      if ((m = line.match(/^\s*\d{1,2}[.)]\s+(.*)$/))) {
        flushPara();
        if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; }
        list.items.push(m[1]); continue;
      }
      flushList();
      para.push(line);
    }
    flushPara(); flushList();
    return html.join('');
  }

  var pure = { formatMessage: formatMessage, escapeHtml: escapeHtml, isSafeUrl: isSafeUrl };
  if (typeof document === 'undefined') return pure;

  /* ------------------------------------------------------------------ *
   * Widget
   * ------------------------------------------------------------------ */
  var doc = document;
  var cfg = Object.assign({
    assistantName: 'Wren',
    subtitle: 'Kestrel Bay Dental',
    status: 'Online · replies in seconds',
    storageKey: 'kestrel-chat-v1',
    placeholder: 'Ask about hours, prices, insurance…',
    maxLength: 500,
    maxStored: 80,
    responder: null,
    demoScript: ['Do you take my insurance?', 'Great! Can I book a cleaning?'],
    errorText: 'Sorry, I couldn’t reach the assistant just now. Please try again, or call the front desk on [(707) 555-0142](tel:+17075550142).'
  }, window.KestrelChatConfig || {});

  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function prefersReduced() { return !!(reducedMotion && reducedMotion.matches); }
  function isStatic() { return /(^|[?&])static=1(&|$)/.test(window.location.search) || doc.documentElement.classList.contains('is-static'); }
  function isMobile() { return window.matchMedia('(max-width: 479.98px)').matches; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.8c0-1.5 1.2-2.8 2.8-2.8h9.4c1.6 0 2.8 1.3 2.8 2.8v6.6c0 1.6-1.2 2.8-2.8 2.8h-6.1l-4 3.4v-3.4h-.1c-1.1 0-2-1.2-2-2.8z"/><path d="M8.6 10.1h.01M12 10.1h.01M15.4 10.1h.01" stroke-width="2.4"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5 12 15l5.5-5.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.8 12a7.2 7.2 0 1 0 2.1-5.1"/><path d="M4.5 4.5v3.6h3.6"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 18.5v-13M6.5 11 12 5.5l5.5 5.5"/></svg>',
    bird: '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M3 15.2c3.4-1.6 7.3-1.5 10.4.7L16 12l2.6 3.9c3.1-2.2 7-2.3 10.4-.7-3.5.3-6.6 1.9-8.6 4.6l-2.2.5-2.2 3.9-2.2-3.9-2.2-.5C9.6 17.1 6.5 15.5 3 15.2z"/></svg>'
  };

  /* ---------- DOM ---------- */
  var root = doc.createElement('div');
  root.className = 'kc-root';
  root.innerHTML =
    '<div class="kc-nudge" aria-hidden="true">' +
      '<button type="button" class="kc-nudge-open" tabindex="-1">Questions? Ask ' + escapeHtml(cfg.assistantName) + ' <span>· replies in seconds</span></button>' +
      '<button type="button" class="kc-nudge-x" tabindex="-1" aria-label="Dismiss">' + ICONS.close + '</button>' +
    '</div>' +
    '<button type="button" class="kc-launcher" aria-expanded="false" aria-controls="kc-panel" aria-label="Open chat with ' + escapeHtml(cfg.assistantName) + ', our virtual assistant">' +
      '<span class="kc-ico-chat">' + ICONS.chat + '</span><span class="kc-ico-close">' + ICONS.chevron + '</span><span class="kc-unread" aria-hidden="true"></span>' +
    '</button>' +
    '<section class="kc-panel" id="kc-panel" role="dialog" aria-modal="true" aria-labelledby="kc-title" aria-describedby="kc-demo" tabindex="-1">' +
      '<header class="kc-header">' +
        '<div class="kc-avatar" aria-hidden="true">' + ICONS.bird + '</div>' +
        '<div class="kc-title-wrap"><h2 class="kc-title" id="kc-title">' + escapeHtml(cfg.assistantName) + '<span class="kc-sr-only">, ' + escapeHtml(cfg.subtitle) + ' assistant</span></h2>' +
        '<p class="kc-status">' + escapeHtml(cfg.status) + '</p></div>' +
        '<button type="button" class="kc-icon-btn" data-kc="reset" aria-label="Start a new chat" title="New chat">' + ICONS.reset + '</button>' +
        '<button type="button" class="kc-icon-btn" data-kc="close" aria-label="Close chat" title="Close (Esc)">' + ICONS.close + '</button>' +
      '</header>' +
      '<p class="kc-demo" id="kc-demo"><span class="kc-tag">Demo</span><span><strong>Demo mode — scripted answers.</strong> Live version connects to Claude/OpenAI with the clinic’s own API key.</span></p>' +
      '<div class="kc-scroll" tabindex="-1">' +
        '<div class="kc-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation"></div>' +
        '<div class="kc-chips" role="group" aria-label="Suggested replies"></div>' +
        '<div class="kc-typing" aria-hidden="true"><span></span><span></span><span></span></div>' +
      '</div>' +
      '<p class="kc-sr-only" role="status" aria-live="polite" data-kc="status"></p>' +
      '<form class="kc-composer" novalidate>' +
        '<label class="kc-sr-only" for="kc-input">Message ' + escapeHtml(cfg.assistantName) + '</label>' +
        '<textarea class="kc-input" id="kc-input" rows="1" maxlength="' + cfg.maxLength + '" placeholder="' + escapeHtml(cfg.placeholder) + '" autocomplete="off" enterkeyhint="send"></textarea>' +
        '<button type="submit" class="kc-send" aria-label="Send message" disabled>' + ICONS.send + '</button>' +
      '</form>' +
    '</section>';

  var $ = function (sel) { return root.querySelector(sel); };
  var launcher = $('.kc-launcher'), panel = $('.kc-panel'), scroller = $('.kc-scroll'), log = $('.kc-log'),
    chipsEl = $('.kc-chips'), typingEl = $('.kc-typing'), statusEl = $('[data-kc="status"]'),
    form = $('.kc-composer'), input = $('.kc-input'), sendBtn = $('.kc-send'), nudge = $('.kc-nudge');

  /* ---------- State ---------- */
  var messages = [];
  var isOpen = false, busy = false, persist = true, lastFocus = null, uid = 0;

  function storage() { try { return window.localStorage; } catch (e) { return null; } }
  function save() {
    if (!persist) return;
    var ls = storage(); if (!ls) return;
    try { ls.setItem(cfg.storageKey, JSON.stringify({ v: 1, saved: Date.now(), messages: messages.slice(-cfg.maxStored) })); } catch (e) { /* quota/private mode */ }
  }
  function load() {
    var ls = storage(); if (!ls) return [];
    try {
      var data = JSON.parse(ls.getItem(cfg.storageKey) || 'null');
      if (!data || !Array.isArray(data.messages)) return [];
      return data.messages.filter(function (m) {
        return m && (m.role === 'bot' || m.role === 'user') && typeof m.text === 'string';
      }).map(function (m) {
        return { id: 'm' + (++uid), role: m.role, text: m.text.slice(0, 4000), ts: +m.ts || Date.now(),
          meta: m.meta && typeof m.meta === 'object' ? m.meta : {},
          quickReplies: Array.isArray(m.quickReplies) ? m.quickReplies.filter(function (q) { return typeof q === 'string'; }).slice(0, 8) : [] };
      });
    } catch (e) { return []; }
  }
  function flag(name, value) {
    var ls = storage(); if (!ls) return null;
    try { if (value === undefined) return ls.getItem(cfg.storageKey + ':' + name); ls.setItem(cfg.storageKey + ':' + name, value); } catch (e) { return null; }
  }

  function getResponder() {
    if (typeof cfg.responder === 'function') return cfg.responder;
    if (window.KestrelBot && typeof window.KestrelBot.respond === 'function') return window.KestrelBot.respond;
    return function () { return Promise.reject(new Error('No responder configured')); };
  }
  function getGreeting() {
    if (typeof cfg.greeting === 'function') return cfg.greeting();
    if (window.KestrelBot && window.KestrelBot.greeting) return window.KestrelBot.greeting();
    return { text: 'Hi! How can I help today?', quickReplies: [] };
  }
  function history() {
    return messages.map(function (m) { return { role: m.role, text: m.text, meta: m.meta }; });
  }

  /* ---------- Rendering ---------- */
  function messageEl(m) {
    var wrap = doc.createElement('div');
    wrap.className = 'kc-msg kc-msg--' + m.role;
    wrap.setAttribute('data-id', m.id);
    var who = doc.createElement('span');
    who.className = 'kc-sr-only';
    who.textContent = (m.role === 'bot' ? cfg.assistantName : 'You') + ': ';
    var bubble = doc.createElement('div');
    bubble.className = 'kc-bubble';
    if (m.role === 'bot') bubble.innerHTML = formatMessage(m.text);
    else bubble.textContent = m.text;
    wrap.appendChild(who);
    wrap.appendChild(bubble);
    return wrap;
  }

  function renderChips() {
    chipsEl.textContent = '';
    var last = messages[messages.length - 1];
    if (!last || last.role !== 'bot' || !last.quickReplies || !last.quickReplies.length || busy) return;
    last.quickReplies.forEach(function (label) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'kc-chip';
      b.textContent = label;
      b.addEventListener('click', function () {
        var text = label;
        // After a connection error, "Try again" re-sends the message that failed.
        if (last.meta && last.meta.error) {
          for (var i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') { text = messages[i].text; break; }
        }
        send(text);
        input.focus({ preventScroll: true });
      });
      chipsEl.appendChild(b);
    });
  }

  function renderAll() {
    log.textContent = '';
    var frag = doc.createDocumentFragment();
    messages.forEach(function (m) { frag.appendChild(messageEl(m)); });
    log.appendChild(frag);
    renderChips();
    scrollToEnd(null, true);
  }

  function scrollToEnd(el, instant) {
    var behavior = instant || prefersReduced() ? 'instant' : 'smooth';
    window.requestAnimationFrame(function () {
      var top = scroller.scrollHeight;
      // Long bot answers: show their beginning rather than jumping past it.
      if (el && el.offsetHeight > scroller.clientHeight - 60) top = el.offsetTop - 14;
      if (scroller.scrollTo) scroller.scrollTo({ top: top, behavior: behavior });
      else scroller.scrollTop = top;
    });
  }

  function addMessage(m, opts) {
    m.id = 'm' + (++uid);
    m.ts = Date.now();
    m.meta = m.meta || {};
    m.quickReplies = m.quickReplies || [];
    messages.push(m);
    var el = messageEl(m);
    log.appendChild(el);
    renderChips();
    if (!(opts && opts.quiet)) scrollToEnd(m.role === 'bot' ? el : null);
    save();
    return m;
  }

  function setTyping(on) {
    typingEl.classList.toggle('kc-show', on);
    statusEl.textContent = on ? cfg.assistantName + ' is typing…' : '';
    if (on) scrollToEnd();
  }

  function updateSend() { sendBtn.disabled = busy || !input.value.trim(); }

  function typingDelay(text) {
    var base = Math.min(1700, 420 + String(text).length * 5.5);
    return Math.max(650, base) + Math.random() * 260;
  }

  /* ---------- Conversation ---------- */
  function ensureGreeting(instant) {
    if (messages.length) return Promise.resolve();
    var g = getGreeting();
    if (instant) { addMessage({ role: 'bot', text: g.text, quickReplies: g.quickReplies, meta: g.meta }); return Promise.resolve(); }
    busy = true; setTyping(true); updateSend();
    return sleep(prefersReduced() ? 300 : 650).then(function () {
      setTyping(false); busy = false;
      if (!messages.length) addMessage({ role: 'bot', text: g.text, quickReplies: g.quickReplies, meta: g.meta });
      updateSend();
    });
  }

  function send(text) {
    text = String(text == null ? '' : text).replace(/\s+$/g, '').replace(/^\s+/, '').slice(0, cfg.maxLength);
    if (!text || busy) return Promise.resolve();
    var prior = history();
    addMessage({ role: 'user', text: text });
    busy = true;
    chipsEl.textContent = '';
    updateSend();
    setTyping(true);
    var started = Date.now();
    return Promise.resolve()
      .then(function () { return getResponder()(text, prior); })
      .then(function (r) {
        if (typeof r === 'string') r = { text: r };
        if (!r || typeof r.text !== 'string' || !r.text.trim()) throw new Error('Empty reply');
        return r;
      })
      .catch(function (err) {
        if (window.console) console.error('[KestrelChat]', err);
        return { text: cfg.errorText, quickReplies: ['Try again'], meta: { error: true } };
      })
      .then(function (r) {
        var wait = typingDelay(r.text) - (Date.now() - started);
        return sleep(Math.max(0, wait)).then(function () { return r; });
      })
      .then(function (r) {
        setTyping(false);
        busy = false;
        addMessage({ role: 'bot', text: r.text, quickReplies: Array.isArray(r.quickReplies) ? r.quickReplies.slice(0, 8) : [], meta: r.meta || {} });
        updateSend();
      });
  }

  function reset() {
    messages = [];
    persist = true;
    var ls = storage(); if (ls) { try { ls.removeItem(cfg.storageKey); } catch (e) { /* ignore */ } }
    log.textContent = '';
    chipsEl.textContent = '';
    busy = false; setTyping(false);
    statusEl.textContent = 'Started a new chat.';
    input.value = ''; autosize(); updateSend();
    ensureGreeting(false);
    input.focus({ preventScroll: true });
  }

  /* ---------- Open / close ---------- */
  function open(opts) {
    opts = opts || {};
    if (isOpen) { if (!opts.keepFocus) input.focus({ preventScroll: true }); return; }
    isOpen = true;
    lastFocus = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    root.classList.add('kc-open');
    root.classList.remove('kc-has-unread');
    launcher.setAttribute('aria-expanded', 'true');
    launcher.setAttribute('aria-label', 'Close chat');
    flag('seen', '1');
    hideNudge(true);
    if (isMobile()) doc.documentElement.classList.add('kc-scroll-lock');
    if (!opts.noGreeting) ensureGreeting(!!opts.instant);
    scrollToEnd(null, true);
    if (!opts.keepFocus) input.focus({ preventScroll: true });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    root.classList.remove('kc-open');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-label', 'Open chat with ' + cfg.assistantName + ', our virtual assistant');
    doc.documentElement.classList.remove('kc-scroll-lock');
    var target = lastFocus && doc.contains(lastFocus) && !root.contains(lastFocus) ? lastFocus : launcher;
    try { target.focus({ preventScroll: true }); } catch (e) { launcher.focus(); }
  }

  function toggle() { if (isOpen) close(); else open(); }

  /* ---------- Nudge ---------- */
  var nudgeTimer = null;
  function showNudge() {
    if (isOpen || flag('seen') || flag('nudge-dismissed')) return;
    nudge.classList.add('kc-show');
    nudge.removeAttribute('aria-hidden');
    nudge.querySelectorAll('button').forEach(function (b) { b.removeAttribute('tabindex'); });
  }
  function hideNudge(permanent) {
    clearTimeout(nudgeTimer);
    nudge.classList.remove('kc-show');
    nudge.setAttribute('aria-hidden', 'true');
    nudge.querySelectorAll('button').forEach(function (b) { b.setAttribute('tabindex', '-1'); });
    if (permanent) flag('nudge-dismissed', '1');
  }

  /* ---------- Demo (#demo-chat) ---------- */
  function playDemo() {
    // Deterministic and synchronous so headless screenshots capture it.
    // Does not read or overwrite the visitor's saved conversation.
    persist = false;
    messages = [];
    root.classList.add('kc-instant');
    var g = getGreeting();
    messages.push({ id: 'm' + (++uid), role: 'bot', text: g.text, quickReplies: g.quickReplies, meta: g.meta || {}, ts: Date.now() });
    var brain = window.KestrelBot;
    (cfg.demoScript || []).forEach(function (q) {
      if (!brain || typeof brain.reply !== 'function') return;
      var r = brain.reply(q, history());
      messages.push({ id: 'm' + (++uid), role: 'user', text: q, meta: {}, quickReplies: [], ts: Date.now() });
      messages.push({ id: 'm' + (++uid), role: 'bot', text: r.text, quickReplies: r.quickReplies || [], meta: r.meta || {}, ts: Date.now() });
    });
    renderAll();
    if (isOpen) close();
    open({ instant: true, noGreeting: true, keepFocus: true });
    scroller.scrollTop = scroller.scrollHeight;
    window.setTimeout(function () { scroller.scrollTop = scroller.scrollHeight; }, 50);
    // Restore normal open/close transitions once the snapshot is on screen.
    // Pin the pre-rendered nodes first so they don't replay their entry animation.
    window.setTimeout(function () {
      if (isStatic()) return;
      root.querySelectorAll('.kc-msg, .kc-chip').forEach(function (el) { el.style.animation = 'none'; });
      root.classList.remove('kc-instant');
    }, 1000);
  }

  /* ---------- Events ---------- */
  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 132) + 'px';
  }

  launcher.addEventListener('click', toggle);
  $('[data-kc="close"]').addEventListener('click', close);
  $('[data-kc="reset"]').addEventListener('click', reset);
  nudge.querySelector('.kc-nudge-open').addEventListener('click', function () { open(); });
  nudge.querySelector('.kc-nudge-x').addEventListener('click', function () { hideNudge(true); launcher.focus(); });

  input.addEventListener('input', function () { autosize(); updateSend(); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!busy && input.value.trim()) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
    }
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = input.value;
    if (!v.trim() || busy) return;
    input.value = '';
    autosize();
    send(v);
  });

  // Esc to close + focus trap
  // Esc closes from anywhere while the panel is open (even if focus fell to <body>).
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isOpen) { e.preventDefault(); close(); }
  });
  panel.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var f = Array.prototype.filter.call(
      panel.querySelectorAll('a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'),
      function (el) { return el.offsetParent !== null || el === doc.activeElement; }
    );
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (doc.activeElement === first || !panel.contains(doc.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // In-chat #anchor links: on phones, close the full-screen panel first.
  log.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a && isMobile()) close();
  });

  // Page hooks: data-chat-open / data-chat-send="..."
  doc.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-chat-open],[data-chat-send]');
    if (!t || root.contains(t)) return;
    e.preventDefault();
    var msg = t.getAttribute('data-chat-send');
    if (msg) {
      open({ noGreeting: true });
      ensureGreeting(true).then(function () { send(msg); });
    } else open();
  });

  function checkHash() { if (window.location.hash === '#demo-chat') playDemo(); }
  window.addEventListener('hashchange', checkHash);

  /* ---------- Boot ---------- */
  function boot() {
    doc.body.appendChild(root);
    if (isStatic()) root.classList.add('kc-instant');
    messages = load();
    uid = messages.length + 1;
    if (messages.length) renderAll();
    if (!flag('seen')) root.classList.add('kc-has-unread');
    if (window.location.hash === '#demo-chat') { playDemo(); return; }
    if (isStatic()) showNudge();
    else nudgeTimer = window.setTimeout(showNudge, 2600);
  }
  // Boot as soon as <body> exists, so a slow third-party script later in the page can't delay the chat.
  if (doc.body) boot();
  else doc.addEventListener('DOMContentLoaded', boot);

  var api = {
    open: open, close: close, toggle: toggle, send: function (t) { open({ noGreeting: true }); return ensureGreeting(true).then(function () { return send(t); }); },
    reset: reset, playDemo: playDemo,
    setResponder: function (fn) { cfg.responder = fn; },
    get messages() { return messages.slice(); }
  };
  window.KestrelChat = api;
  return pure;
});
