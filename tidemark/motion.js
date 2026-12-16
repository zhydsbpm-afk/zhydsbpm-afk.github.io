/* Tidemark — scroll-driven motion layer.
   GSAP 3 + ScrollTrigger + SplitText, Lenis smooth scroll. Progressive enhancement only:
   the page is complete without this file (no JS, CDN blocked, ?static=1, reduced motion).

   URL flags
     ?static=1   no motion, no Lenis: every element in its final state (full-page screenshots).
     ?at=0.4     jump to 40% of the scroll range after load (mid-scroll screenshot frames).
                 Frames are deterministic: Lenis is off, time-based intros/reveals are skipped
                 (elements sit in their final state) and only scroll-scrubbed animations run,
                 set synchronously for that exact scroll position.

   Animations use transform and opacity only. The SVG chart "draws" by scaling a clipPath
   rect, which is also a transform. */
(function () {
  'use strict';

  var html = document.documentElement;
  var params = new URLSearchParams(location.search);
  var isStatic = params.get('static') === '1';
  var atRaw = params.get('at');
  var at = atRaw === null ? NaN : parseFloat(atRaw);
  var hasAt = !isNaN(at);
  var timed = !hasAt;                    // run time-based (non-scrubbed) animations?
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function jumpToAt() {
    if (!hasAt) return;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    var y = Math.round(Math.max(0, Math.min(1, at)) * max);
    var ST = window.ScrollTrigger;
    var done = false;
    function settle() {
      if (done) return;
      done = true;
      if (!ST) return;
      // Apply the exact scroll-driven state synchronously (twice, so rail-nested triggers follow)
      for (var i = 0; i < 2; i++) {
        ST.update();
        ST.getAll().forEach(function (st) { var tw = st.getTween && st.getTween(); if (tw) tw.progress(1); });
      }
    }
    window.scrollTo({ top: y, behavior: 'instant' });
    settle();
  }

  var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
  var ready = Promise.race([fontsReady, new Promise(function (r) { setTimeout(r, 1800); })]);

  if (isStatic || reduce || !window.gsap || !window.ScrollTrigger) {
    if (window.__tmNoMotion) window.__tmNoMotion();
    if (hasAt) ready.then(function () { setTimeout(jumpToAt, 30); });
    return;
  }

  var gsap = window.gsap;
  var ScrollTrigger = window.ScrollTrigger;
  var SplitText = window.SplitText;
  var hasSplit = typeof SplitText !== 'undefined';
  gsap.registerPlugin(ScrollTrigger);
  if (hasSplit) gsap.registerPlugin(SplitText);
  gsap.ticker.lagSmoothing(0);

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return gsap.utils.toArray(s, r); };
  var splits = [];
  var lenis = null;

  function docTop(el) { var y = 0; while (el) { y += el.offsetTop; el = el.offsetParent; } return y; }

  function countUp(el) {
    var end = parseFloat(el.getAttribute('data-count'));
    var dec = parseInt(el.getAttribute('data-decimals') || '0', 10);
    var suffix = el.getAttribute('data-suffix') || '';
    var o = { v: 0 };
    el.textContent = (0).toFixed(dec) + suffix;
    return gsap.to(o, {
      v: end, duration: 1.8, ease: 'power3.out', paused: true,
      onUpdate: function () { el.textContent = o.v.toFixed(dec) + suffix; }
    });
  }

  // Count up once when `trigger` is reached (time-based, so skipped for ?at frames)
  function counterOn(el, stVars) {
    if (!timed) return;
    var c = countUp(el);
    ScrollTrigger.create(Object.assign({ once: true, onEnter: function () { c.play(); } }, stVars));
  }

  function splitLines(el, build) {
    if (!hasSplit) return null;
    var s = SplitText.create(el, {
      type: 'lines', mask: 'lines', linesClass: 'split-line', autoSplit: true,
      onSplit: function (self) { return build(self.lines); }
    });
    splits.push(s);
    return s;
  }

  ready.then(function () {
    try {
      html.classList.add('motion');
      setup();
      html.classList.remove('motion-pending');
      ScrollTrigger.refresh();
      if (hasAt) setTimeout(jumpToAt, 30);
      window.__tmMotion = true;
    } catch (err) {
      // Anything goes wrong: fall back to the complete static page.
      console.error('[tidemark] motion disabled:', err);
      ScrollTrigger.getAll().forEach(function (t) { t.kill(); });
      splits.forEach(function (s) { s.revert(); });
      gsap.killTweensOf('*');
      gsap.set('[data-hero], [data-reveal], [data-reveal-group] > *, .hero__title, .mock, .mock *, .how *, .features__grid, .backdrop, .backdrop__night, .story__step, .cta__panel, .cta__bg, .footer__giant span, .spec__bars i', { clearProps: 'transform,opacity,visibility' });
      if (lenis) lenis.destroy();
      html.classList.remove('motion', 'motion-pending');
    }
  });

  function setup() {
    /* ---------- Smooth scroll ---------- */
    if (!hasAt && typeof window.Lenis !== 'undefined') {
      lenis = new window.Lenis({ lerp: 0.1, smoothWheel: true, wheelMultiplier: 1 });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add(function (t) { lenis.raf(t * 1000); });

      document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href^="#"]');
        if (!a || a.classList.contains('skip-link')) return;
        var id = a.getAttribute('href');
        if (id.length < 2) return;
        var target = id === '#top' ? 0 : document.querySelector(id);
        if (target === null) return;
        e.preventDefault();
        lenis.scrollTo(target, {
          duration: 1.4,
          onComplete: function () {
            if (target === 0) return;
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
          }
        });
        if (history.pushState) history.pushState(null, '', id);
      });
    }

    /* ---------- Header: hide on the way down, return on the way up ---------- */
    var header = $('.site-header');
    ScrollTrigger.create({
      start: 0, end: 'max',
      onUpdate: function (self) {
        if (header.classList.contains('is-open') || header.contains(document.activeElement)) {
          header.classList.remove('is-hidden'); return;
        }
        if (self.direction === 1 && self.scroll() > 480) header.classList.add('is-hidden');
        else if (self.direction === -1) header.classList.remove('is-hidden');
      }
    });
    header.addEventListener('focusin', function () { header.classList.remove('is-hidden'); });

    /* ---------- Tide gauge (scrubbed) ---------- */
    gsap.to('.gauge__mark', { y: 168, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.4 } });
    gsap.to('.gauge__fill', { scaleY: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.4 } });

    /* ---------- Hero intro (time-based) ---------- */
    var heroTitle = $('.hero__title');
    if (timed) {
      var intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
      intro.from('.hero__meta', { y: 14, opacity: 0, duration: 1 }, 0.05);
      if (hasSplit) {
        splitLines(heroTitle, function (lines) {
          return gsap.from(lines, {
            yPercent: 112, duration: 1.35, stagger: 0.12, ease: 'expo.out', delay: 0.15,
            onComplete: function () { heroTitle.classList.add('is-drawn'); }
          });
        });
      } else {
        intro.from(heroTitle, { y: 40, opacity: 0, duration: 1.2, onComplete: function () { heroTitle.classList.add('is-drawn'); } }, 0.15);
      }
      intro.from('.story__intro [data-hero]', { y: 28, opacity: 0, duration: 1.1, stagger: 0.09 }, 0.55)
           .from('.story__visual', { y: 90, opacity: 0, duration: 1.5 }, 0.45);
    } else {
      heroTitle.classList.add('is-drawn');
    }

    gsap.to('.hero__bg', { yPercent: 16, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });

    /* ---------- Responsive scenes ---------- */
    var mm = gsap.matchMedia();
    mm.add({ desktop: '(min-width: 1024px)', mobile: '(max-width: 1023.98px)' }, function (ctx) {
      var desktop = ctx.conditions.desktop;
      var accEl = $('.mock__acc-val');
      var acc = { v: 0 };
      var setAcc = function () { accEl.textContent = acc.v.toFixed(1) + '%'; };

      if (desktop) {
        /* Story: the mockup is sticky (CSS); three chapters scrub the dashboard */
        var story = $('.story');
        var stickyTop = function () { return Math.max(72 + 24, window.innerHeight / 2 - 300); };

        // The past draws itself on load
        if (timed) {
          gsap.from('.clip-past', { scaleX: 0, transformOrigin: '0% 50%', duration: 1.9, ease: 'power2.inOut', delay: 1.0 });
          gsap.from(['.chart__dot--today', '.chart__now'], { opacity: 0, duration: 0.5, delay: 2.6 });
        }

        // The tilted mockup settles flat as it docks
        gsap.fromTo('.mock',
          { rotateY: -13, rotateX: 7, rotateZ: 1.2, scale: 0.95 },
          { rotateY: 0, rotateX: 0, rotateZ: 0, scale: 1, ease: 'none',
            scrollTrigger: { start: 0, end: function () { return Math.max(240, docTop(story) - stickyTop()); }, scrub: 0.6, invalidateOnRefresh: true } });

        var tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: { trigger: '.story__steps', start: 'top 62%', end: 'bottom 88%', scrub: 0.8 }
        });
        tl.from('.stock', { yPercent: 45, opacity: 0, stagger: 0.28, duration: 1, ease: 'power2.out' })
          .from('.clip-future', { scaleX: 0, transformOrigin: '0% 50%', duration: 1.8, ease: 'power1.inOut' }, '+=0.5')
          .from('.mock__acc', { opacity: 0, duration: 0.3 }, '<')
          .fromTo(acc, { v: 0 }, { v: 94.2, duration: 1.8, ease: 'power1.out', onUpdate: setAcc }, '<')
          .from('.chart__dot--out', { scale: 0, opacity: 0, duration: 0.35, ease: 'back.out(3)' }, '-=0.25')
          .from('.chart__tip', { opacity: 0, duration: 0.4 }, '<0.1')
          .from('.mock__alert', { y: 70, opacity: 0, scale: 0.92, duration: 1.1, ease: 'power3.out' }, '+=0.7')
          .to({}, { duration: 0.5 });

        $$('.story__step').forEach(function (step) {
          ScrollTrigger.create({ trigger: step, start: 'top 62%', end: 'bottom 62%', toggleClass: 'is-active' });
        });
      } else if (timed) {
        /* Mobile: no pinning; the dashboard plays its story once when it comes into view */
        var tlm = gsap.timeline({
          defaults: { ease: 'power2.out' },
          scrollTrigger: { trigger: '.mock', start: 'top 72%', once: true }
        });
        tlm.from('.clip-past', { scaleX: 0, transformOrigin: '0% 50%', duration: 1.3, ease: 'power2.inOut' })
           .from(['.chart__dot--today', '.chart__now'], { opacity: 0, duration: 0.3 })
           .from('.stock', { y: 24, opacity: 0, stagger: 0.12, duration: 0.7 }, '-=0.2')
           .from('.clip-future', { scaleX: 0, transformOrigin: '0% 50%', duration: 1.1, ease: 'power1.inOut' }, '-=0.3')
           .from('.mock__acc', { opacity: 0, duration: 0.3 }, '<')
           .fromTo(acc, { v: 0 }, { v: 94.2, duration: 1.1, onUpdate: setAcc }, '<')
           .from('.chart__dot--out', { scale: 0, opacity: 0, duration: 0.35, ease: 'back.out(3)' })
           .from('.chart__tip', { opacity: 0, duration: 0.3 }, '<')
           .from('.mock__alert', { y: 30, opacity: 0, duration: 0.8, ease: 'power3.out' }, '+=0.1');

        $$('.story__step').forEach(function (step) {
          gsap.from(step, { y: 40, opacity: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: step, start: 'top 88%', once: true } });
        });
      }

      /* How it works: pinned horizontal rail on desktop */
      if (desktop) {
        var how = $('.how');
        var track = $('.how__track');
        var distance = function () { return Math.max(0, track.scrollWidth - window.innerWidth); };
        var hTween = gsap.to(track, {
          x: function () { return -distance(); },
          ease: 'none',
          scrollTrigger: {
            trigger: how, start: 'top top', end: function () { return '+=' + distance(); },
            pin: true, scrub: 0.7, anticipatePin: 1, invalidateOnRefresh: true
          }
        });
        gsap.to('.how__progress span', {
          scaleX: 1, ease: 'none',
          scrollTrigger: { trigger: how, start: 'top top', end: function () { return '+=' + distance(); }, scrub: 0.7, invalidateOnRefresh: true }
        });
        // Cards and stats enter on a short timed tween (played/reversed at a threshold), so
        // nothing can rest half-faded on the rail. ?at frames show them in their final state.
        // Cards already on screen when the rail docks enter with the section instead.
        var enter = function (targets, vars, stVars) {
          if (!timed) return;
          var el = gsap.utils.toArray(targets)[0];
          var onScreen = el.getBoundingClientRect().left - track.getBoundingClientRect().left < window.innerWidth * 0.9;
          gsap.fromTo(targets, vars.from, Object.assign({
            duration: 0.9, ease: 'expo.out', overwrite: 'auto',
            scrollTrigger: Object.assign({ toggleActions: 'play none none reverse' },
              onScreen ? { trigger: how, start: 'top 72%' } : Object.assign({ containerAnimation: hTween }, stVars))
          }, vars.to));
        };
        $$('.how__step').forEach(function (step) {
          enter(step, { from: { y: 60, opacity: 0 }, to: { y: 0, opacity: 1 } }, { trigger: step, start: 'left 92%' });
          gsap.fromTo($('.how__num', step), { xPercent: 30 }, {
            xPercent: -30, ease: 'none',
            scrollTrigger: { trigger: step, containerAnimation: hTween, start: 'left right', end: 'right left', scrub: true }
          });
        });
        var statsPanel = $('.how__panel--stats');
        enter($$('.stat', statsPanel), { from: { x: 80, opacity: 0 }, to: { x: 0, opacity: 1, stagger: 0.12 } }, { trigger: statsPanel, start: 'left 88%' });
        $$('[data-count]', statsPanel).forEach(function (el) {
          counterOn(el, { trigger: statsPanel, containerAnimation: hTween, start: 'left 88%' });
        });

      } else {
        if (timed) {
          $$('.how__step, .how__panel--intro, .how__panel--stats .stat').forEach(function (el) {
            gsap.from(el, { y: 50, opacity: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
          });
        }
        $$('.how [data-count]').forEach(function (el) { counterOn(el, { trigger: el, start: 'top 90%' }); });
      }
    });

    /* ---------- The tide comes in, then goes out ----------
       The rail keeps its own solid night background, so colour never crossfades across the
       viewport (no mid-grey, no half-faded content). A hard tide line runs ahead of the section
       instead: it floods the empty padding below the feature index as the rail arrives, and
       drains out of the padding above Pricing as it leaves. Only clip-path moves; the content
       on either side always sits on its own colour. */
    gsap.fromTo('.features', { '--tide-in': '100%' }, {
      '--tide-in': '0%', ease: 'power1.inOut',
      scrollTrigger: { trigger: '.how', start: 'top bottom', end: 'top 58%', scrub: true }
    });
    gsap.fromTo('.pricing', { '--tide-out': '0%' }, {
      '--tide-out': '100%', ease: 'power1.inOut',
      scrollTrigger: { trigger: '.pricing', start: 'top bottom', end: 'top 52%', scrub: true }
    });

    /* ---------- Time-based reveals (skipped for ?at frames) ---------- */
    if (timed) {
      $$('[data-split]').forEach(function (el) {
        if (el === heroTitle) return;
        if (!splitLines(el, function (lines) {
          return gsap.from(lines, {
            yPercent: 108, duration: 1.25, stagger: 0.09, ease: 'expo.out',
            scrollTrigger: { trigger: el, start: 'top 86%', once: true }
          });
        })) {
          gsap.from(el, { y: 40, opacity: 0, duration: 1.2, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 86%', once: true } });
        }
      });
      $$('[data-reveal]').forEach(function (el) {
        if (el.classList.contains('cta__panel')) return;
        gsap.from(el, { y: 48, opacity: 0, duration: 1.2, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 90%', once: true } });
      });
      $$('[data-reveal-group]').forEach(function (group) {
        gsap.from(group.children, { y: 30, opacity: 0, duration: 1, stagger: 0.07, ease: 'expo.out', scrollTrigger: { trigger: group, start: 'top 90%', once: true } });
      });
      gsap.from('.spec__bars i', { scaleY: 0, duration: 1.2, stagger: 0.05, ease: 'expo.out', scrollTrigger: { trigger: '.spec', start: 'top 85%', once: true } });
    }

    /* ---------- Scroll-scrubbed details ---------- */
    // Lead testimonial: words surface as you read down the page
    var lead = $('.quote--lead .quote__text p');
    if (hasSplit && lead) {
      splits.push(SplitText.create(lead, {
        type: 'words', autoSplit: true,
        aria: 'none', // keep the words themselves exposed: an aria-label on a <p> isn't reliably announced
        onSplit: function (self) {
          return gsap.fromTo(self.words, { opacity: 0.14 }, {
            opacity: 1, stagger: 0.08, ease: 'none',
            scrollTrigger: { trigger: '.quote--lead', start: 'top 78%', end: 'bottom 62%', scrub: true }
          });
        }
      }));
    }

    // Final CTA panel opens up as it arrives
    gsap.fromTo('.cta__panel', { scale: 0.9, y: 80 }, {
      scale: 1, y: 0, ease: 'none',
      scrollTrigger: { trigger: '.cta', start: 'top bottom', end: 'top 30%', scrub: true }
    });
    gsap.fromTo('.cta__bg', { yPercent: -8 }, {
      yPercent: 8, ease: 'none',
      scrollTrigger: { trigger: '.cta', start: 'top bottom', end: 'bottom top', scrub: true }
    });

    // Footer wordmark rises out of the tide line
    gsap.from('.footer__giant span', {
      yPercent: 75, ease: 'none',
      scrollTrigger: { trigger: '.site-footer', start: 'top bottom', end: 'bottom bottom', scrub: true }
    });

    /* ---------- Magnetic primary buttons (fine pointers only) ---------- */
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      $$('.magnetic').forEach(function (btn) {
        var label = $('.btn__label', btn);
        var cap = function (v, m) { return Math.max(-m, Math.min(m, v)); };
        btn.addEventListener('pointermove', function (e) {
          var r = btn.getBoundingClientRect();
          var dx = e.clientX - (r.left + r.width / 2);
          var dy = e.clientY - (r.top + r.height / 2);
          gsap.to(btn, { x: cap(dx * 0.3, 14), y: cap(dy * 0.4, 10), duration: 0.5, ease: 'power3.out', overwrite: true });
          if (label) gsap.to(label, { x: cap(dx * 0.12, 6), y: cap(dy * 0.16, 4), duration: 0.5, ease: 'power3.out', overwrite: true });
        });
        btn.addEventListener('pointerleave', function () {
          gsap.to(btn, { x: 0, y: 0, duration: 1, ease: 'elastic.out(1, 0.35)', overwrite: true });
          if (label) gsap.to(label, { x: 0, y: 0, duration: 1, ease: 'elastic.out(1, 0.35)', overwrite: true });
        });
      });
    }

    /* ---------- Keep measurements honest when layout height changes ---------- */
    var refreshTimer;
    document.addEventListener('tm:layout', function () {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(function () { ScrollTrigger.refresh(); }, 60);
    });
    window.addEventListener('load', function () { ScrollTrigger.refresh(); });
  }
})();
