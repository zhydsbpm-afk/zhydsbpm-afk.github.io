/* Kestrel Bay Dental: page behaviour (nav, live hours, demo form, scroll motion).
   The page is complete without this file; motion is layered on top. */
(function () {
  'use strict';
  var doc = document, html = doc.documentElement;
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- Header + mobile menu ---------- */
  var header = doc.querySelector('[data-header]');
  var menuBtn = doc.querySelector('[data-menu]');
  var nav = doc.getElementById('site-nav');
  function onScroll() { if (header) header.classList.toggle('is-scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Mobile menu: a dimmed backdrop under the header (tap it to close), the page behind stops
  // scrolling, Tab cycles between the menu button and the menu's links, Escape closes.
  var backdrop = null;
  var isOpen = function () { return menuBtn.getAttribute('aria-expanded') === 'true'; };
  function setMenu(open) {
    menuBtn.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
    html.classList.toggle('menu-open', open);
    if (backdrop) backdrop.classList.toggle('is-open', open);
  }
  if (menuBtn && nav) {
    backdrop = doc.createElement('div');
    backdrop.className = 'nav-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    header.parentNode.insertBefore(backdrop, header.nextSibling);
    backdrop.addEventListener('click', function () { setMenu(false); menuBtn.focus(); });
    menuBtn.addEventListener('click', function () { setMenu(!isOpen()); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    doc.addEventListener('keydown', function (e) {
      if (!isOpen()) return;
      if (e.key === 'Escape') { setMenu(false); menuBtn.focus(); return; }
      if (e.key !== 'Tab') return;
      var items = [menuBtn].concat([].slice.call(nav.querySelectorAll('a[href]')));
      var i = items.indexOf(doc.activeElement);
      e.preventDefault();
      var next = i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    });
    // back to the desktop layout with the menu open: close it
    var wide = window.matchMedia('(min-width: 900.02px)');
    var onWide = function () { if (wide.matches && isOpen()) setMenu(false); };
    if (wide.addEventListener) wide.addEventListener('change', onWide); else if (wide.addListener) wide.addListener(onWide);
  }

  // The chat's "Questions? Ask Wren" pill sits bottom right; on short windows (1280x720) that is
  // exactly where the hero's Today card has its link. While they would overlap the pill steps
  // aside (the round chat button stays), and it comes back as soon as the card has scrolled clear.
  var clashRaf = 0;
  function nudgeClash() {
    clashRaf = 0;
    var n = doc.querySelector('.kc-nudge');
    if (!n) return;
    var nr = n.getBoundingClientRect(), clash = false;
    doc.querySelectorAll('.today-card a, .today-card button').forEach(function (l) {
      var r = l.getBoundingClientRect();
      if (r.width && r.right > nr.left - 12 && r.left < nr.right + 12 && r.bottom > nr.top - 12 && r.top < nr.bottom + 12) clash = true;
    });
    html.classList.toggle('kc-nudge-yield', clash);
  }
  var queueClash = function () { if (!clashRaf) clashRaf = requestAnimationFrame(nudgeClash); };
  window.addEventListener('scroll', queueClash, { passive: true });
  window.addEventListener('resize', queueClash);
  window.addEventListener('load', queueClash);
  queueClash();

  // Current section in the nav
  if ('IntersectionObserver' in window) {
    var links = {};
    doc.querySelectorAll('.nav a[href^="#"]').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var a = links[en.target.id];
        if (!a) return;
        if (en.isIntersecting) {
          Object.keys(links).forEach(function (k) { links[k].removeAttribute('aria-current'); });
          a.setAttribute('aria-current', 'true');
        }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(links).forEach(function (id) { var s = doc.getElementById(id); if (s) io.observe(s); });
  }

  /* ---------- Live hours (clinic time zone, shared with the bot) ---------- */
  var Bot = window.KestrelBot;
  if (Bot && Bot.openStatus && Bot.clinicParts) {
    try {
      var now = new Date();
      var parts = Bot.clinicParts(now);
      var st = Bot.openStatus(now);
      var statusEl = doc.querySelector('[data-today-status]');
      var nameEl = doc.querySelector('[data-today-name]');
      if (statusEl) statusEl.innerHTML = escapeHtml(st.text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(\d) (AM|PM)/g, '$1 $2');
      if (nameEl) nameEl.textContent = ' · ' + DAYS[parts.dow];
      var row = doc.querySelector('.hours-table tr[data-dow="' + parts.dow + '"]');
      if (row) row.classList.add('is-today');
      var pill = doc.querySelector('[data-open-pill]');
      if (pill) { pill.hidden = false; pill.textContent = st.open ? 'Open now' : 'Closed now'; pill.classList.toggle('is-open', st.open); }
    } catch (e) { /* keep the static text */ }
  }

  /* ---------- Contact form (demo: validates, sends nothing) ---------- */
  var form = doc.querySelector('[data-contact-form]');
  if (form) {
    var statusOut = form.querySelector('[data-form-status]');
    var rules = [
      { el: form.querySelector('#cf-name'), err: form.querySelector('#cf-name-err'), ok: function (v) { return v.trim().length >= 2; } },
      { el: form.querySelector('#cf-email'), err: form.querySelector('#cf-email-err'), ok: function (v) { return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim()); } },
      { el: form.querySelector('#cf-msg'), err: form.querySelector('#cf-msg-err'), ok: function (v) { return v.trim().length >= 3; } }
    ];
    rules.forEach(function (r) {
      r.el.setAttribute('aria-describedby', r.err.id);
      r.el.addEventListener('input', function () {
        if (r.el.getAttribute('aria-invalid') === 'true' && r.ok(r.el.value)) { r.el.removeAttribute('aria-invalid'); r.err.hidden = true; }
      });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var firstBad = null;
      rules.forEach(function (r) {
        var good = r.ok(r.el.value);
        r.err.hidden = good;
        if (good) r.el.removeAttribute('aria-invalid'); else { r.el.setAttribute('aria-invalid', 'true'); firstBad = firstBad || r.el; }
      });
      if (firstBad) { statusOut.textContent = ''; firstBad.focus(); return; }
      var first = rules[0].el.value.trim().split(/\s+/)[0];
      statusOut.textContent = 'Thanks, ' + first + '! This is a demo form, so nothing was sent. On the live site your message would go straight to the front desk. Need an answer now? Ask Wren in the chat.';
      form.reset();
    });
  }

  /* ---------- Motion (GSAP + ScrollTrigger) ---------- */
  var gsap = window.gsap, ST = window.ScrollTrigger;
  if (!html.classList.contains('motion')) return;           // static / reduced-motion / timed out
  if (!gsap || !ST) { html.classList.remove('motion'); return; } // CDN unavailable: show everything

  gsap.registerPlugin(ST);
  gsap.defaults({ ease: 'power3.out', duration: 1 });

  // Split section headings into words (text stays in the DOM, in order).
  doc.querySelectorAll('.h2[data-words]').forEach(function (h) {
    var words = h.textContent.trim().split(/\s+/);
    h.textContent = '';
    words.forEach(function (w, i) {
      var outer = doc.createElement('span'); outer.className = 'w';
      var inner = doc.createElement('span'); inner.textContent = w;
      outer.appendChild(inner); h.appendChild(outer);
      if (i < words.length - 1) h.appendChild(doc.createTextNode(' '));
    });
  });

  // Hero entrance
  var tl = gsap.timeline({ delay: 0.15 });
  tl.fromTo('.hero-title .line-inner', { yPercent: 105, y: 0 }, { yPercent: 0, y: 0, duration: 1.25, stagger: 0.11, ease: 'power4.out' })
    .fromTo('[data-hero-fade]', { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, stagger: 0.08 }, 0.35)
    .fromTo('.hero-plate .plate', { opacity: 0 }, { opacity: 1, duration: 1.4, ease: 'power2.out' }, 0)
    .fromTo('.plate-img', { scale: 1.04, transformOrigin: '50% 60%' }, { scale: 1, duration: 2.4, ease: 'power2.out' }, 0)
    .fromTo('.bird', { opacity: 0 }, { opacity: 1, duration: 1.2, ease: 'power2.out' }, 0.55)
    .fromTo('.bird img', { y: 10 }, { y: 0, duration: 2, ease: 'power2.out' }, 0.55)
    .fromTo('.today-card', { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.9 }, 0.9);

  // Hero layers on scroll: the plate drifts down a little (slowest), the kestrel rises away from the type
  // (fastest). Percentages of the stage height; the frame is overscanned so no edge shows.
  var stage = doc.querySelector('[data-hero-stage]');
  if (stage) {
    var st = { trigger: stage, start: 'top top', end: 'bottom top', scrub: 0.6 };
    gsap.to('[data-layer="plate"]', { y: function () { return stage.offsetHeight * 0.04; }, ease: 'none', scrollTrigger: st });
    gsap.to('[data-layer="bird"]', { y: function () { return -stage.offsetHeight * 0.12; }, ease: 'none', scrollTrigger: Object.assign({}, st) });
  }

  // Hero mouse parallax: fine pointers only (off for touch, reduced motion, ?static=1, which never reach
  // this point). Each layer shifts a few px with the pointer, eased in rAF; uses the CSS `translate`
  // property so it adds to the scroll transforms above.
  if (stage && window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    var depth = [[doc.querySelector('[data-layer="plate"]'), 4, 2.5], [doc.querySelector('[data-layer="title"]'), -2, -1], [doc.querySelector('[data-layer="bird"]'), 12, 7]];
    var P = { tx: 0, ty: 0, x: 0, y: 0 }, raf = 0;
    var step = function () {
      raf = 0;
      P.x += (P.tx - P.x) * 0.08; P.y += (P.ty - P.y) * 0.08;
      if (Math.abs(P.tx - P.x) < 0.001 && Math.abs(P.ty - P.y) < 0.001) { P.x = P.tx; P.y = P.ty; }
      depth.forEach(function (d) { if (d[0]) d[0].style.translate = (P.x * d[1]).toFixed(2) + 'px ' + (P.y * d[2]).toFixed(2) + 'px'; });
      if (P.x !== P.tx || P.y !== P.ty) raf = requestAnimationFrame(step);
    };
    var kick = function () { if (!raf) raf = requestAnimationFrame(step); };
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var r = stage.getBoundingClientRect();
      if (r.bottom < 0) { if (P.tx || P.ty) { P.tx = P.ty = 0; kick(); } return; }  // hero off screen: rest
      P.tx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      P.ty = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      kick();
    }, { passive: true });
    doc.documentElement.addEventListener('pointerleave', function () { P.tx = P.ty = 0; kick(); });
  }

  // Team pictures drift gently against the scroll
  doc.querySelectorAll('[data-parallax]').forEach(function (el) {
    var d = parseFloat(el.getAttribute('data-parallax')) || 0;
    gsap.fromTo(el.querySelector('img'), { yPercent: -d * 100, scale: 1.12 }, {
      yPercent: d * 100, scale: 1.12, ease: 'none',
      scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: 0.6 }
    });
  });

  // Heading word reveals
  doc.querySelectorAll('.h2[data-words]').forEach(function (h) {
    gsap.fromTo(h.querySelectorAll('.w > span'), { yPercent: 110, y: 0 }, {
      yPercent: 0, y: 0, duration: 1.1, stagger: 0.045, ease: 'power4.out',
      scrollTrigger: { trigger: h, start: 'top 88%', once: true }
    });
  });

  // Section reveals, batched so rows cascade
  gsap.set('[data-reveal]', { y: 28 });
  ST.batch('[data-reveal]', {
    start: 'top 90%', once: true,
    onEnter: function (batch) { gsap.to(batch, { opacity: 1, y: 0, duration: 1, stagger: 0.09, overwrite: true }); }
  });

  // Map pin drops in
  gsap.fromTo('.map-pin path, .map-pin circle', { y: -26, opacity: 0 }, {
    y: 0, opacity: 1, duration: 0.9, ease: 'back.out(2.2)', stagger: 0.05,
    scrollTrigger: { trigger: '.map', start: 'top 75%', once: true }
  });

  // Number counters
  doc.querySelectorAll('[data-count]').forEach(function (el) {
    var target = parseFloat(el.getAttribute('data-count'));
    var decimals = parseInt(el.getAttribute('data-decimals') || '0', 10);
    var plain = el.hasAttribute('data-count-plain');
    var from = plain ? target - 24 : 0;
    var fmt = function (v) {
      return plain ? String(Math.round(v)) : v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    };
    var obj = { v: from };
    el.textContent = fmt(from);
    gsap.to(obj, {
      v: target, duration: plain ? 1.6 : 1.8, ease: 'power2.out',
      onUpdate: function () { el.textContent = fmt(obj.v); },
      onComplete: function () { el.textContent = fmt(target); },
      scrollTrigger: { trigger: el, start: 'top 92%', once: true }
    });
  });

  html.classList.add('motion-ready');
  window.addEventListener('load', function () { ST.refresh(); });
})();
