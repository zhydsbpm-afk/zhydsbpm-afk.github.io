/* Motion Pass: the switch and the motion layer.

   The page in index.html + style.css is the complete static site (what a client already has).
   This file adds the motion pass on top and can take it away again at any moment:

     build()     one gsap.matchMedia() holds every tween, ScrollTrigger, pin, SplitText and listener
     teardown()  mm.revert() removes all of it: inline styles, pins, pin spacers, split lines, listeners

   Toggling keeps the visitor where they are: the section under a reference line (30% down the
   viewport) and the fraction of it already scrolled are measured before the switch and restored
   after, because the page height changes when pins come and go.

   URL: ?motion=off opens the static state. Reduced motion opens off and says why. */
(function () {
  'use strict';

  var html = document.documentElement;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var sw = $('#mp-switch');
  var hint = $('#mp-hint');
  var why = $('#mp-why');
  var reduce = html.dataset.reduce === '1';
  var on = html.dataset.motion === 'on';

  /* ---------- Demo form: works the same in both states, sends nothing ---------- */
  var form = $('#contact-form');
  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      $('.form__status', form).textContent = 'Thanks. This is a demo form, so nothing was sent.';
    });
  }

  var gsap = window.gsap;
  var ScrollTrigger = window.ScrollTrigger;
  if (!gsap || !ScrollTrigger || !sw) {
    html.classList.remove('mp-pending');
    html.classList.add('mp-failed');
    return;
  }
  gsap.registerPlugin(ScrollTrigger);
  if (window.ScrollToPlugin) gsap.registerPlugin(window.ScrollToPlugin);
  var SplitText = window.SplitText;
  if (SplitText) gsap.registerPlugin(SplitText);

  var mm = null;
  var playIntro = false;
  var pinST = null;          // the pinned process scene's ScrollTrigger (wide screens, motion on)
  var styleSnap = null;      // every element's own style attribute before the motion layer touched it

  function snapStyles() {
    styleSnap = [];
    var all = document.body.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) styleSnap.push([all[i], all[i].getAttribute('style')]);
  }
  function restoreStyles() {
    if (!styleSnap) return;
    styleSnap.forEach(function (p) {
      if (p[1] === null) { if (p[0].hasAttribute('style')) p[0].removeAttribute('style'); }
      else if (p[0].getAttribute('style') !== p[1]) p[0].setAttribute('style', p[1]);
    });
    styleSnap = null;
  }

  function headerH() { var h = $('.site-header'); return h ? h.offsetHeight : 64; }

  /* =====================================================================================
     The motion layer
     ===================================================================================== */
  function build() {
    snapStyles();
    mm = gsap.matchMedia();
    mm.add({
      wide: '(min-width: 900px)',
      narrow: '(max-width: 899.98px)',
      fine: '(hover: hover) and (pointer: fine)'
    }, function (ctx) {
      var c = ctx.conditions;
      var cleanups = [];
      var splits = [];

      /* --- 1. Line-by-line headline reveal (SplitText; the split is undone when it finishes) --- */
      function lineReveal(el, vars) {
        if (!SplitText) {
          return gsap.from(el, Object.assign({ y: 30, autoAlpha: 0, duration: 1, ease: 'expo.out' }, vars));
        }
        var s = SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'mp-line' });
        splits.push(s);
        return gsap.from(s.lines, Object.assign({
          yPercent: 108, duration: 1.15, stagger: 0.09, ease: 'expo.out',
          onComplete: function () { s.revert(); }
        }, vars));
      }

      /* --- 2. Hero: intro (only when the hero is on screen), scroll parallax, mouse parallax --- */
      var stage = $('[data-hero]');
      var plate = $('.hero__layer--plate', stage);
      var subject = $('.hero__layer--subject', stage);
      var copy = $('.hero__copy', stage);
      var title = $('.hero__title');

      if (playIntro) {
        var intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
        intro.from(plate, { scale: 1.06, duration: 2.2, ease: 'power2.out' }, 0)
             .from($('picture', subject), { yPercent: 5, autoAlpha: 0, duration: 1.6 }, 0.15)
             .from($('.eyebrow', copy), { y: 14, autoAlpha: 0, duration: 1 }, 0.2)
             .add(lineReveal(title, { delay: 0 }), 0.3)
             .from($$('.hero__under > *'), { y: 24, autoAlpha: 0, duration: 1.1, stagger: 0.1 }, 0.7);
      }
      playIntro = false;

      var heroST = { trigger: stage, start: 'top top', end: 'bottom top', scrub: true };
      gsap.to(plate, { yPercent: 5, ease: 'none', scrollTrigger: heroST });
      gsap.to(copy, { yPercent: 22, ease: 'none', scrollTrigger: heroST });
      gsap.to(subject, { yPercent: -2, ease: 'none', scrollTrigger: heroST });

      if (c.fine) {
        var layers = [[plate, 4], [copy, 7], [subject, 12]];
        var setters = layers.map(function (l) { return { x: gsap.quickSetter(l[0], 'x', 'px'), y: gsap.quickSetter(l[0], 'y', 'px'), k: l[1] }; });
        var P = { x: 0, y: 0, tx: 0, ty: 0 };
        var raf = 0;
        var tick = function () {
          P.x += (P.tx - P.x) * 0.08; P.y += (P.ty - P.y) * 0.08;
          setters.forEach(function (s) { s.x(-P.x * s.k); s.y(-P.y * s.k); });
          raf = (Math.abs(P.tx - P.x) > 0.001 || Math.abs(P.ty - P.y) > 0.001) ? requestAnimationFrame(tick) : 0;
        };
        var onMove = function (e) {
          if (e.pointerType && e.pointerType !== 'mouse') return;
          var r = stage.getBoundingClientRect();
          if (r.bottom < 0) { P.tx = P.ty = 0; }
          else { P.tx = (e.clientX / window.innerWidth - 0.5) * 2; P.ty = ((e.clientY - r.top) / r.height - 0.5) * 2; P.ty = Math.max(-1, Math.min(1, P.ty)); }
          if (!raf) raf = requestAnimationFrame(tick);
        };
        window.addEventListener('pointermove', onMove, { passive: true });
        cleanups.push(function () { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(raf); });
      }

      /* --- 3. Headings, text and cards entering --- */
      $$('[data-lines]').forEach(function (el) {
        if (el === title) return;
        lineReveal(el, { scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
      });
      $$('[data-reveal]').forEach(function (el) {
        if (el.closest('.hero')) return;
        gsap.from(el, { y: 32, autoAlpha: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 90%', once: true } });
      });
      $$('[data-stagger]').forEach(function (group) {
        gsap.from(group.children, { y: 36, autoAlpha: 0, duration: 1, stagger: 0.09, ease: 'expo.out', scrollTrigger: { trigger: group, start: 'top 88%', once: true } });
      });

      /* --- 4. Image wipe reveal (process photos, when they are not in the pinned scene) --- */
      function wipe(fig) {
        var img = $('img', fig);
        var tl = gsap.timeline({ scrollTrigger: { trigger: fig, start: 'top 85%', once: true } });
        tl.fromTo(fig, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.3, ease: 'expo.inOut' })
          .from(img, { scale: 1.18, duration: 1.8, ease: 'expo.out' }, 0.1);
      }

      /* --- 5. Pinned scene: the process holds still while its four steps play (wide screens) --- */
      var proc = $('.process');
      var steps = $$('.step', proc);
      if (c.wide) {
        proc.classList.add('is-staged');
        cleanups.push(function () { proc.classList.remove('is-staged'); });
        var figs = steps.map(function (s) { return $('.step__fig', s); });
        var texts = steps.map(function (s) { return $('.step__text', s); });
        var bar = $('.process__bar i', proc);
        var count = $('.process__count b', proc);
        var countText = count.textContent;
        cleanups.push(function () { count.textContent = countText; });

        gsap.set(figs.slice(1), { clipPath: 'inset(100% 0% 0% 0%)' });
        gsap.set(texts.slice(1), { autoAlpha: 0, y: 40 });
        gsap.set(bar, { scaleX: 0.25 });

        var n = steps.length;
        var tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: {
            trigger: $('.process__stage', proc),
            start: function () { return 'top ' + headerH() + 'px'; },
            end: function () { return '+=' + Math.round(window.innerHeight * (n - 1) * 0.9); },
            pin: true, scrub: 0.6, anticipatePin: 1, invalidateOnRefresh: true,
            onUpdate: function (self) {
              var i = Math.min(n - 1, Math.floor(self.progress * (n - 1) + 0.5));
              count.textContent = '0' + (i + 1);
            }
          }
        });
        for (var i = 1; i < n; i++) {
          var at = i - 1 + 0.2;
          tl.to(texts[i - 1], { autoAlpha: 0, y: -40, duration: 0.3, ease: 'power2.in' }, at)
            .to(figs[i], { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.6, ease: 'power2.inOut' }, at)
            .fromTo($('img', figs[i]), { scale: 1.2 }, { scale: 1, duration: 0.8, ease: 'power2.out', immediateRender: false }, at)
            .to(texts[i], { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power2.out' }, at + 0.3)
            .to(bar, { scaleX: (i + 1) / n, duration: 0.6 }, at);
        }
        tl.to({}, { duration: 0.2 });
        pinST = tl.scrollTrigger;
        cleanups.push(function () { pinST = null; });
      } else {
        steps.forEach(function (s) {
          wipe($('.step__fig', s));
          gsap.from($('.step__text', s).children, { y: 28, autoAlpha: 0, duration: 1, stagger: 0.08, ease: 'expo.out', scrollTrigger: { trigger: s, start: 'top 70%', once: true } });
        });
      }

      /* --- 6. Counters that count up once --- */
      $$('[data-count]').forEach(function (el) {
        var original = el.textContent;
        var end = parseFloat(el.dataset.count);
        var suffix = el.dataset.suffix || '';
        var sep = el.dataset.sep || '';
        var fmt = function (v) {
          var s = String(Math.round(v));
          if (sep) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
          return s + suffix;
        };
        var o = { v: 0 };
        el.textContent = fmt(0);
        gsap.to(o, {
          v: end, duration: 1.8, ease: 'power3.out',
          scrollTrigger: { trigger: el, start: 'top 92%', once: true },
          onUpdate: function () { el.textContent = fmt(o.v); }
        });
        cleanups.push(function () { el.textContent = original; });
      });

      /* --- 7. Stacked cards: testimonials pile on top of each other --- */
      var cards = $$('.qcard');
      var last = cards[cards.length - 1];
      var topFor = function (i) { return headerH() + 24 + i * 16; };
      cards.forEach(function (card, i) {
        if (card === last) return;
        ScrollTrigger.create({
          trigger: card,
          start: function () { return 'top ' + topFor(i) + 'px'; },
          endTrigger: last,
          end: function () { return 'top ' + topFor(cards.length - 1) + 'px'; },
          pin: true, pinSpacing: false, invalidateOnRefresh: true
        });
        gsap.to(card, {
          scale: 0.94, ease: 'none',
          scrollTrigger: {
            trigger: cards[i + 1], start: 'top bottom',
            end: function () { return 'top ' + topFor(i + 1) + 'px'; },
            scrub: true, invalidateOnRefresh: true
          }
        });
      });

      /* --- 8. Hover states live in CSS under html.mp-on --- */

      /* --- 9. Smooth anchor scrolling --- */
      var scrollTween = null;
      var onClick = function (e) {
        var a = e.target.closest && e.target.closest('a[href^="#"]');
        if (!a || a.classList.contains('skip') || !window.ScrollToPlugin) return;
        var id = a.getAttribute('href');
        var target = id === '#top' ? 0 : (id.length > 1 && document.getElementById(id.slice(1)));
        if (target === null || target === false) return;
        e.preventDefault();
        if (scrollTween) scrollTween.kill();
        scrollTween = gsap.to(window, {
          duration: 1.1, ease: 'power3.inOut',
          scrollTo: { y: target, offsetY: target === 0 ? 0 : headerH(), autoKill: true },
          onComplete: function () {
            scrollTween = null;
            if (target === 0) return;
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
          }
        });
        if (history.replaceState) history.replaceState(null, '', location.pathname + location.search + id);
      };
      document.addEventListener('click', onClick);
      cleanups.push(function () { document.removeEventListener('click', onClick); if (scrollTween) scrollTween.kill(); });

      return function () {
        splits.forEach(function (s) { s.revert(); });
        cleanups.forEach(function (f) { f(); });
      };
    });
  }

  function teardown() {
    if (mm) { mm.revert(); mm = null; }
    ScrollTrigger.getAll().forEach(function (t) { t.kill(); });
    // mm.revert() undoes every recorded tween; quickSetter writes (mouse parallax) and GSAP's empty
    // style="" remnants are not recorded, so put every element's own style attribute back exactly.
    restoreStyles();
  }

  /* =====================================================================================
     Switching, with the visitor kept in place
     ===================================================================================== */
  var anchorSecs = $$('main > section, .footer');
  function outer(el) { var p = el.parentElement; return p && p.classList.contains('pin-spacer') ? p : el; }
  var procSteps = $$('.process .step');
  /* Inside the process the page is not proportional (four stacked steps vs one pinned stage),
     so the visitor's step is carried across exactly: the step on screen becomes the step shown. */
  function processStep() {
    var n = procSteps.length;
    if (pinST) {
      var y = window.scrollY;
      if (y < pinST.start || y > pinST.end) return -1;
      return Math.min(n - 1, Math.floor(pinST.progress * (n - 1) + 0.5));
    }
    var mid = window.innerHeight / 2;
    for (var i = 0; i < n; i++) {
      var r = procSteps[i].getBoundingClientRect();
      var gap = i < n - 1 ? procSteps[i + 1].getBoundingClientRect().top - r.bottom : 0;
      if (r.top <= mid && r.bottom + gap > mid) return i;
    }
    return -1;
  }
  function capture() {
    var ref = Math.round(window.innerHeight * 0.3);
    for (var i = 0; i < anchorSecs.length; i++) {
      var r = outer(anchorSecs[i]).getBoundingClientRect();
      if (r.top <= ref && r.bottom > ref) {
        var a = { el: anchorSecs[i], frac: (ref - r.top) / r.height, ref: ref, step: -1 };
        if (a.el.classList.contains('process')) a.step = processStep();
        return a;
      }
    }
    return null;
  }
  function restore(a) {
    if (!a) return;
    if (a.step >= 0) {
      var n = procSteps.length;
      if (pinST) {
        // middle of that step's hold in the pinned scene (steps change at progress (i - 0.5) / (n - 1))
        var p = Math.min(0.97, a.step / (n - 1));
        window.scrollTo(0, Math.round(pinST.start + p * (pinST.end - pinST.start)));
      } else {
        var s = procSteps[a.step].getBoundingClientRect();
        window.scrollTo(0, Math.max(0, Math.round(window.scrollY + s.top + s.height / 2 - window.innerHeight / 2)));
      }
      return;
    }
    var r = outer(a.el).getBoundingClientRect();
    var y = window.scrollY + r.top + a.frac * r.height - a.ref;
    window.scrollTo(0, Math.max(0, Math.round(y)));
  }

  function reflect() {
    html.dataset.motion = on ? 'on' : 'off';
    html.classList.toggle('mp-on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
    try {
      var u = new URL(location.href);
      if (on) u.searchParams.delete('motion'); else u.searchParams.set('motion', 'off');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* file:// or old browser: the state just isn't in the URL */ }
  }

  function setMotion(next) {
    if (next === on) return;
    var a = capture();
    if (next) {
      playIntro = !!a && a.el.classList.contains('hero');
      html.classList.add('mp-on');
      build();
    } else {
      teardown();
    }
    on = next;
    reflect();
    ScrollTrigger.refresh();
    restore(a);
    ScrollTrigger.update();
    html.dataset.toggles = String((+html.dataset.toggles || 0) + 1);
  }

  sw.addEventListener('click', function () {
    hideTips();
    setMotion(!on);
  });

  /* ---------- Reduced motion: say why it's off ---------- */
  function hideTips() {
    clearTimeout(idleTimer);
    hintDone = true;
    hint.hidden = true;
    why.hidden = true;
    sw.classList.remove('is-nudge');
  }
  if (reduce && !on) {
    why.hidden = false;
    setTimeout(function () { why.hidden = true; }, 12000);
    $('#mp-desc').textContent += ' It starts off here because your device asks for reduced motion.';
  }

  /* ---------- First visit: one gentle hint after a few idle seconds ---------- */
  var idleTimer = 0;
  var hintDone = false;
  var seen = false;
  try { seen = localStorage.getItem('mp-hint-seen') === '1'; } catch (e) {}
  function showHint() {
    if (hintDone) return;
    hintDone = true;
    try { localStorage.setItem('mp-hint-seen', '1'); } catch (e) {}
    hint.textContent = on ? 'Try it: switch motion off, then keep scrolling.' : 'Try it: switch motion on, then keep scrolling.';
    hint.hidden = false;
    hint.classList.add('is-in');
    if (!reduce) sw.classList.add('is-nudge');
    hint.addEventListener('animationend', function () { hint.hidden = true; }, { once: true });
    setTimeout(function () { hint.hidden = true; sw.classList.remove('is-nudge'); }, 6000);
    ['scroll', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { window.removeEventListener(t, resetIdle); });
  }
  function resetIdle() {
    if (hintDone) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(showHint, 5000);
  }
  if (!seen && !reduce && !/[?&]nohint=1/.test(location.search)) {
    ['scroll', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { window.addEventListener(t, resetIdle, { passive: true }); });
    resetIdle();
  }

  /* ---------- Start ---------- */
  reflect();
  if (on) {
    var fonts = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    Promise.race([fonts, new Promise(function (r) { setTimeout(r, 1500); })]).then(function () {
      var stage = $('[data-hero]');
      playIntro = stage.getBoundingClientRect().bottom > 0;
      build();
      html.classList.remove('mp-pending');
      html.classList.add('mp-ready');
      ScrollTrigger.refresh();
    });
    window.addEventListener('load', function () { if (on) ScrollTrigger.refresh(); });
  } else {
    html.classList.remove('mp-pending');
    html.classList.add('mp-ready');
  }

  // Test hook for the verification scripts (read-only state + the same toggle the button uses)
  window.__mp = {
    toggle: function () { sw.click(); },
    state: function () { return on; },
    triggers: function () { return ScrollTrigger.getAll().length; }
  };
})();
