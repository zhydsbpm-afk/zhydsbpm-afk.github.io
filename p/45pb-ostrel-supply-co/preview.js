/* Rapid preview kit: page behaviour. No libraries.
   Modes: .is-scrub (default), .is-static (?static=1 or prefers-reduced-motion), .no-js (CSS only).
   Exposes measurements on <html> for the check script: data-ready, data-overlap, data-s2-frames. */
(function () {
  'use strict';
  var html = document.documentElement;
  var D;
  try { D = JSON.parse(document.getElementById('pv-data').textContent); } catch (e) { D = null; }
  var STATIC = html.classList.contains('is-static') || !D;
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var sstep = function (a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function toStatic() {
    STATIC = true;
    html.classList.remove('is-scrub', 'pre');
    html.classList.add('is-static');
  }

  /* ---------------------------------------------------------------- reveal (scrub mode only) */
  function reveals() {
    var els = $$('[data-r], .co');
    if (STATIC || !('IntersectionObserver' in window)) { els.forEach(function (el) { el.classList.add('in'); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (el) { io.observe(el); });
  }

  /* ---------------------------------------------------------------- scene 1: fit + parallax */
  var hero = $('.s1'), copy = $('.s1__copy'), title = $('.s1__title'), plate = $('.s1__plate'), cut = $('.s1__cut');
  var cutStage = $('.s1__stage--cut');
  var lines = $$('.s1__title .ln > span');
  var H = { h: 1, fit: false };

  function fitTitle() {
    if (!hero || !lines.length) return;
    var hr = hero.getBoundingClientRect();
    var portrait = hr.width < hr.height;
    var cs = getComputedStyle(html);
    var pad = parseFloat(getComputedStyle(copy).left) || 24;
    copy.style.removeProperty('--tw'); copy.style.left = '';
    title.style.setProperty('--fs', '100px');
    var maxw = 0;
    lines.forEach(function (s) { maxw = Math.max(maxw, s.getBoundingClientRect().width); });
    if (!maxw) return;
    var lh = parseFloat(getComputedStyle(title).lineHeight) / 100 || 0.95;
    var n = lines.length, fs, left = pad, tw;
    if (portrait) {
      tw = hr.width - 2 * pad;
      fs = 100 * tw / maxw;
      fs = Math.min(fs, (hr.height * 0.3) / (n * lh), 110);
    } else {
      var sr = cutStage.getBoundingClientRect(), cr = cut.getBoundingClientRect();
      var into = Math.min(cr.width * 0.15, hr.width * 0.03);       // how far the text runs behind the product
      var right = cr.left - hr.left + into;
      tw = right - pad;
      fs = 100 * tw / maxw;
      var cap = Math.min((hr.height * 0.56) / (n * lh), hr.width * 0.12, 190);
      if (fs > cap) { fs = cap; left = Math.max(pad, right - maxw * fs / 100); }
      if (fs < 40) { fs = 40; }
      void sr;
    }
    fs = Math.floor(fs * 10) / 10;
    title.style.setProperty('--fs', fs + 'px');
    copy.style.setProperty('--tw', Math.ceil(maxw * fs / 100 + 2) + 'px');
    copy.style.left = left + 'px';
    H.fit = true;
    measureOverlap();
  }

  function measureOverlap() {
    // share of each headline line's box that sits under the cutout's alpha box
    var cr = cut.getBoundingClientRect(), worst = 0, tot = 0, area = 0;
    var box = D && D.hero && D.hero.alphaBox;   // alpha bbox inside the cut image, fractions
    var ax0 = cr.left + (box ? box[0] : 0) * cr.width, ay0 = cr.top + (box ? box[1] : 0) * cr.height;
    var ax1 = cr.left + (box ? box[2] : 1) * cr.width, ay1 = cr.top + (box ? box[3] : 1) * cr.height;
    lines.forEach(function (s) {
      var r = s.getBoundingClientRect();
      var ix = Math.max(0, Math.min(r.right, ax1) - Math.max(r.left, ax0));
      var iy = Math.max(0, Math.min(r.bottom, ay1) - Math.max(r.top, ay0));
      var a = r.width * r.height, o = ix * iy;
      worst = Math.max(worst, a ? o / a : 0); tot += o; area += a;
    });
    html.dataset.overlap = worst.toFixed(3) + '|' + (area ? tot / area : 0).toFixed(3);
  }

  var M = { tx: 0, ty: 0, x: 0, y: 0, raf: 0 };
  var FINE = window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;
  function heroFx() {
    if (!hero) return;
    var h = hero.offsetHeight, p = clamp(window.scrollY / h, 0, 1);
    if (p >= 1 && !M.x && !M.y) return;
    plate.style.transform = 'translate3d(' + (-4 * M.x).toFixed(2) + 'px,' + (p * 0.045 * h - 3 * M.y).toFixed(2) + 'px,0)';
    copy.style.translate = (-2.5 * M.x).toFixed(2) + 'px ' + (p * 0.02 * h - 1.5 * M.y).toFixed(2) + 'px';
    cut.style.transform = 'translate3d(' + (12 * M.x).toFixed(2) + 'px,' + (-p * 0.075 * h + 7 * M.y).toFixed(2) + 'px,0)';
    copy.style.opacity = (1 - sstep(0.35, 0.85, p)).toFixed(3);
  }
  function mouseLoop() {
    M.raf = 0;
    M.x += (M.tx - M.x) * 0.08; M.y += (M.ty - M.y) * 0.08;
    if (Math.abs(M.tx - M.x) < 0.001 && Math.abs(M.ty - M.y) < 0.001) { M.x = M.tx; M.y = M.ty; } else M.raf = requestAnimationFrame(mouseLoop);
    heroFx();
  }

  /* ---------------------------------------------------------------- scene 2 */
  var s2 = $('.s2'), pin = $('.s2__pin'), stage = $('.s2__stage'), canvas = $('.s2__canvas');
  var beats = $$('.s2__beats .beat'), countB = $('.s2__count b'), bar = $('.s2__bar');
  var stills = $$('.s2__still');
  var S = { set: null, frames: [], n: 0, cur: 0, target: 0, raf: 0, started: false, beat: -1, drawn: -1, w: 0, h: 0, ctx: null, loaded: 0 };

  function s2Progress() {
    var r = s2.getBoundingClientRect(), span = s2.offsetHeight - window.innerHeight;
    return clamp(-r.top / Math.max(span, 1), 0, 1);
  }
  function whichSet() { return window.innerWidth < window.innerHeight ? 'm' : 'd'; }

  function sizeCanvas() {
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(stage.clientWidth * dpr), h = Math.round(stage.clientHeight * dpr);
    if (w !== S.w || h !== S.h) { S.w = canvas.width = w; S.h = canvas.height = h; S.drawn = -1; }
  }
  function loadSet(name) {
    var F = D.s2.frames[name];
    S.set = name; S.n = F.n; S.frames = new Array(F.n); S.loaded = 0; S.drawn = -1;
    var order = [], seen = {};
    [16, 8, 4, 2, 1].forEach(function (st) { for (var i = 0; i < F.n; i += st) if (!seen[i]) { seen[i] = 1; order.push(i); } });
    if (!seen[F.n - 1]) order.push(F.n - 1);
    var q = order.slice(), active = 0, token = name + Date.now();
    S.token = token;
    function next() {
      if (S.token !== token) return;
      while (active < 6 && q.length) {
        (function (i, tries) {
          active++;
          var im = new Image();
          im.decoding = 'async';
          im.onload = function () { active--; if (S.token !== token) return; S.frames[i] = im; S.loaded++; html.dataset.s2Frames = S.loaded + '/' + S.n; if (Math.abs(i - S.cur) < 20) kick(); next(); };
          im.onerror = function () { active--; if (tries < 2) setTimeout(function () { q.push(i); next(); }, 1200); next(); };
          im.src = F.path + pad4(i + 1) + '.webp';
        })(q.shift(), 0);
      }
    }
    next();
  }
  var pad4 = function (i) { return ('000' + i).slice(-4); };
  function nearestLoaded(i) {
    for (var d = 0; d < S.n; d++) {
      if (S.frames[i - d]) return i - d;
      if (S.frames[i + d]) return i + d;
    }
    return -1;
  }
  function draw() {
    if (!S.ctx) return;
    var i = nearestLoaded(clamp(Math.round(S.cur), 0, S.n - 1));
    if (i < 0 || i === S.drawn) return;
    var im = S.frames[i], iw = im.naturalWidth, ih = im.naturalHeight;
    var k = Math.max(S.w / iw, S.h / ih), dw = iw * k, dh = ih * k;
    var fx = D.s2.frames[S.set].fx || 0.5;
    var dx = clamp(S.w / 2 - fx * dw, S.w - dw, 0), dy = (S.h - dh) / 2;
    S.ctx.drawImage(im, dx, dy, dw, dh);
    S.drawn = i;
  }
  function stillsFx(p) {
    var k = stills.length, t = p * (k - 1);
    stills.forEach(function (im, i) {
      var o = i === 0 ? 1 : sstep(i - 0.62, i - 0.18, t);
      var l = clamp((t - i + 1) / 2, 0, 1);              // 0 -> 1 across the still's time on screen
      im.style.opacity = o.toFixed(3);
      im.style.transform = 'scale(' + (1.075 - 0.06 * l).toFixed(4) + ') translate3d(' + ((0.5 - l) * 1.6).toFixed(3) + '%,0,0)';
    });
  }
  function s2Fx() {
    var p = s2Progress();
    var n = beats.length, bi = Math.min(n - 1, Math.floor(p * n * 0.999));
    if (bi !== S.beat) {
      beats.forEach(function (b, i) { b.classList.toggle('on', i === bi); b.classList.toggle('off', i < bi); });
      if (countB) countB.textContent = ('0' + (bi + 1)).slice(-2);
      S.beat = bi;
    }
    if (bar) bar.style.setProperty('--p', p.toFixed(4));
    if (D.s2.mode === 'clip') {
      S.target = sstep(0.0, 0.92, p) * (S.n - 1);
      kick();
    } else stillsFx(p);
  }
  function loop() {
    S.raf = 0;
    var d = S.target - S.cur;
    S.cur = Math.abs(d) < 0.02 ? S.target : S.cur + d * 0.22;
    draw();
    if (S.cur !== S.target) S.raf = requestAnimationFrame(loop);
  }
  function kick() { if (!S.raf && S.ctx) S.raf = requestAnimationFrame(loop); }

  function startS2() {
    if (S.started) return;
    S.started = true;
    if (D.s2.mode === 'clip') {
      S.ctx = canvas.getContext('2d', { alpha: false });
      if (!S.ctx) throw new Error('no 2d canvas');
      sizeCanvas();
      loadSet(whichSet());
    } else {
      stills.forEach(function (im) { im.loading = 'eager'; });
    }
    s2Fx();
  }

  /* ---------------------------------------------------------------- wiring */
  function onScroll() { heroFx(); if (S.started) s2Fx(); }
  function onResize() {
    fitTitle(); heroFx();
    if (S.started && D.s2.mode === 'clip') {
      sizeCanvas();
      if (whichSet() !== S.set) loadSet(whichSet());
      S.drawn = -1; draw();
    }
  }

  function init() {
    reveals();
    var ready = function () { fitTitle(); html.dataset.ready = '1'; };
    if (STATIC) {
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(ready); else ready();
      addEventListener('resize', fitTitle);
      return;
    }
    html.classList.add('pre');
    var go = function () { fitTitle(); requestAnimationFrame(function () { html.classList.remove('pre'); html.dataset.ready = '1'; }); };
    if (document.fonts && document.fonts.ready) { Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 1500); })]).then(go); } else go();

    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { startS2(); io.disconnect(); } }, { rootMargin: '120% 0px' });
      io.observe(s2);
    } else startS2();

    addEventListener('scroll', onScroll, { passive: true });
    var rt = 0;
    addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(onResize, 120); });
    if (FINE) {
      addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') return;
        M.tx = clamp(e.clientX / innerWidth * 2 - 1, -1, 1); M.ty = clamp(e.clientY / innerHeight * 2 - 1, -1, 1);
        if (!M.raf) M.raf = requestAnimationFrame(mouseLoop);
      }, { passive: true });
      document.addEventListener('pointerleave', function () { M.tx = M.ty = 0; if (!M.raf) M.raf = requestAnimationFrame(mouseLoop); });
    }
    heroFx();
  }

  try { init(); } catch (err) {
    // anything unexpected: fall back to the static layout instead of a broken page
    toStatic(); reveals(); try { fitTitle(); } catch (e2) { /* keep CSS sizes */ }
    html.dataset.ready = '1'; html.dataset.fallback = String(err && err.message || err);
  }
})();
