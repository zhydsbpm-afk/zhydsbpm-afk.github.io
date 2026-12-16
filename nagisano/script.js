/* =========================================================
   整体院なぎさの — LP scripts (vanilla + GSAP/ScrollTrigger via CDN)

   - 基本機能（メニュー・FAQ・追従CTA）はCDNなしでも動作
   - モーションはGSAP読み込み成功時のみ（失敗・?static=1・視差効果を減らす設定 → 静的表示）
   - ?static=1 : 全アニメーションなし・最終状態で表示（全画面キャプチャ用）
   - ?at=0.4   : 読み込み後、ページ全体の40%の位置へジャンプ（途中フレームのキャプチャ用）
   - ?debug=1  : ScrollTriggerの開始・終了位置をコンソールに出力
   ========================================================= */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  var params = new URLSearchParams(location.search);
  var AT = params.has('at') ? Math.min(1, Math.max(0, parseFloat(params.get('at')) || 0)) : null;
  var DEBUG = params.has('debug');
  var CDN = {
    gsap: 'https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js',
    st: 'https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/ScrollTrigger.min.js',
    lenis: 'https://cdn.jsdelivr.net/npm/lenis@1.3.30/dist/lenis.min.js'
  };
  var lenis = null;

  if (AT !== null && 'scrollRestoration' in history) history.scrollRestoration = 'manual';

  // ?at= のときだけ、ページ全体を内部スクロールコンテナに入れる
  // （ヘッドレスの --screenshot はドキュメント先頭を撮るため、ウィンドウではなくコンテナをスクロールさせる）
  var scrollerEl = null;
  if (AT !== null) {
    scrollerEl = doc.createElement('div');
    scrollerEl.className = 'at-scroller';
    while (doc.body.firstChild) scrollerEl.appendChild(doc.body.firstChild);
    doc.body.appendChild(scrollerEl);
  }
  function scrollTopNow() { return scrollerEl ? scrollerEl.scrollTop : window.scrollY; }

  /* =======================================================
     Core UI
     ======================================================= */
  var header = doc.getElementById('header');
  function onScroll() { if (header) header.classList.toggle('is-scrolled', scrollTopNow() > 8); }
  (scrollerEl || window).addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  function headerOffset() { return header ? header.offsetHeight + 8 : 0; }

  /* ---------- Mobile menu ---------- */
  var menuBtn = doc.getElementById('menu-btn');
  var gnav = doc.getElementById('gnav');
  var desktopNav = window.matchMedia('(min-width: 1200px)');

  function isMenuOpen() { return menuBtn && menuBtn.getAttribute('aria-expanded') === 'true'; }
  function setMenu(open, returnFocus) {
    if (!menuBtn || !gnav) return;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.querySelector('.menu-btn__label').textContent = open ? '閉じる' : 'メニュー';
    gnav.classList.toggle('is-open', open);
    doc.body.classList.toggle('is-menu-open', open);
    if (lenis) { if (open) lenis.stop(); else lenis.start(); }
    if (open) {
      var first = gnav.querySelector('a');
      if (first) first.focus({ preventScroll: true });
    } else if (returnFocus) {
      menuBtn.focus();
    }
  }
  if (menuBtn && gnav) {
    menuBtn.addEventListener('click', function () { setMenu(!isMenuOpen()); });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isMenuOpen()) setMenu(false, true);
    });
    doc.addEventListener('focusin', function (e) {
      if (!isMenuOpen()) return;
      if (!gnav.contains(e.target) && e.target !== menuBtn) {
        var first = gnav.querySelector('a');
        if (first) first.focus();
      }
    });
    var onBp = function () { if (desktopNav.matches && isMenuOpen()) setMenu(false); };
    if (desktopNav.addEventListener) desktopNav.addEventListener('change', onBp);
  }

  /* ---------- In-page links (Lenis aware) ---------- */
  doc.addEventListener('click', function (e) {
    // 電話ボタン（デモ用：番号は仮のため発信しない）
    var telLink = e.target.closest('a[href^="tel:"]');
    if (telLink) {
      e.preventDefault();
      if (isMenuOpen()) setMenu(false);
      showToast('サンプルサイトのため、発信はされません。');
      return;
    }
    var link = e.target.closest('a[href^="#"]');
    if (!link) return;

    // LINE予約ボタン（デモ用）
    if (link.classList.contains('js-line')) {
      e.preventDefault();
      if (isMenuOpen()) setMenu(false);
      showToast('サンプルサイトのため、LINE予約は実際には送信されません。');
      return;
    }
    var id = link.getAttribute('href');
    if (id.length < 2) return;
    var target = doc.querySelector(id);
    if (!target) return;
    if (isMenuOpen() && !desktopNav.matches) setMenu(false);
    if (link.classList.contains('skip-link')) return; // native focus move

    if (lenis) {
      e.preventDefault();
      lenis.scrollTo(target, { offset: -headerOffset(), duration: 1.4 });
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
      history.replaceState(null, '', id);
    }
  });

  /* ---------- FAQ accordion (WAI-ARIA APG pattern) ---------- */
  Array.prototype.forEach.call(doc.querySelectorAll('.faq__btn'), function (btn) {
    var item = btn.closest('.faq__item');
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      item.classList.toggle('is-open', open);
      if (window.ScrollTrigger) setTimeout(function () { window.ScrollTrigger.refresh(); }, 500);
    });
  });

  /* ---------- Fixed bottom CTA (mobile / tablet) ---------- */
  var fixedCta = doc.getElementById('fixed-cta');
  var heroCta = doc.querySelector('.hero__cta');
  var finalCta = doc.getElementById('reserve');
  if (fixedCta && heroCta && finalCta && 'IntersectionObserver' in window) {
    var heroVisible = true;
    var finalVisible = false;
    var update = function () {
      var show = !heroVisible && !finalVisible;
      fixedCta.classList.toggle('is-visible', show);
      if ('inert' in fixedCta) fixedCta.inert = !show;
    };
    var ctaIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.target === heroCta) heroVisible = entry.isIntersecting || entry.boundingClientRect.top > 0;
        if (entry.target === finalCta) finalVisible = entry.isIntersecting;
      });
      update();
    });
    ctaIO.observe(heroCta);
    ctaIO.observe(finalCta);
    update();
  } else if (fixedCta) {
    fixedCta.classList.add('is-visible');
  }

  /* ---------- Toast ---------- */
  var toast = doc.getElementById('toast');
  var toastTimer;
  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    void toast.offsetWidth;
    toast.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('is-show');
      setTimeout(function () { if (!toast.classList.contains('is-show')) toast.textContent = ''; }, 400);
    }, 3200);
  }

  /* =======================================================
     Motion
     ======================================================= */
  function markReady() { root.setAttribute('data-ready', '1'); }

  function toStatic() {
    clearTimeout(window.__motionTimer);
    root.classList.remove('motion-pending', 'is-motion');
    root.classList.add('is-static');
    if (AT !== null) jumpTo(AT);
    markReady();
  }

  function jumpTo(fraction) {
    var el = scrollerEl || doc.scrollingElement || doc.documentElement;
    var max = el.scrollHeight - el.clientHeight;
    if (scrollerEl) scrollerEl.scrollTop = Math.round(max * fraction);
    else window.scrollTo(0, Math.round(max * fraction));
    onScroll();
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = doc.createElement('script');
      s.src = src;
      s.crossOrigin = 'anonymous';
      s.onload = resolve;
      s.onerror = reject;
      doc.head.appendChild(s);
    });
  }

  if (root.classList.contains('is-static')) {
    if (AT !== null) {
      (doc.fonts ? doc.fonts.ready : Promise.resolve()).then(function () { jumpTo(AT); markReady(); });
    } else {
      markReady();
    }
    return;
  }

  var wantsLenis = AT === null && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  loadScript(CDN.gsap)
    .then(function () { return loadScript(CDN.st); })
    .then(function () {
      if (!window.gsap || !window.ScrollTrigger) throw new Error('gsap missing');
      if (!wantsLenis) return;
      return loadScript(CDN.lenis).catch(function () { /* 任意：失敗してもネイティブスクロール */ });
    })
    .then(initMotion)
    .catch(function (err) {
      if (DEBUG) console.warn('[motion] fallback to static:', err);
      toStatic();
    });

  /* ---------- helpers ---------- */
  // 文字を1文字ずつ <span class="ch"><span class="ch__in">字</span></span> に分割
  // （.ib の文節単位はそのまま残すので改行位置は変わらない）
  function splitChars(el) {
    if (el.dataset.split) return el.querySelectorAll('.ch__in');
    var label = el.textContent.replace(/\s+/g, '');
    var walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue.replace(/\s+/g, '');
      if (!text) { node.parentNode.removeChild(node); return; }
      var frag = doc.createDocumentFragment();
      Array.from(text).forEach(function (c) {
        var o = doc.createElement('span'); o.className = 'ch';
        var i = doc.createElement('span'); i.className = 'ch__in'; i.textContent = c;
        o.appendChild(i); frag.appendChild(o);
      });
      node.parentNode.replaceChild(frag, node);
    });
    // スクリーンリーダーには分割前の文章を1つのまとまりとして渡す
    var wrap = doc.createElement('span');
    wrap.setAttribute('aria-hidden', 'true');
    while (el.firstChild) wrap.appendChild(el.firstChild);
    var sr = doc.createElement('span');
    sr.className = 'visually-hidden';
    sr.textContent = label;
    el.appendChild(sr);
    el.appendChild(wrap);
    el.dataset.split = '1';
    return el.querySelectorAll('.ch__in');
  }

  function initMotion() {
    var gsap = window.gsap;
    var ScrollTrigger = window.ScrollTrigger;
    gsap.registerPlugin(ScrollTrigger);
    clearTimeout(window.__motionTimer);
    if (scrollerEl) ScrollTrigger.defaults({ scroller: scrollerEl });

    var deterministic = AT !== null;
    var SCRUB = deterministic ? true : 1.2;
    var EASE = 'expo.out';
    var skipIntro = window.__motionTimedOut === true || deterministic;

    root.classList.add('is-motion');
    gsap.defaults({ ease: 'power3.out', duration: 1.4 });
    if (deterministic) gsap.globalTimeline.timeScale(1000); // 時間ベースの演出は即完了

    /* ---------- Lenis (desktop / fine pointer only) ---------- */
    if (wantsLenis && window.Lenis) {
      lenis = new window.Lenis({ lerp: 0.085, wheelMultiplier: 0.9 });
      root.classList.add('has-lenis');
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add(function (t) { lenis.raf(t * 1000); });
      gsap.ticker.lagSmoothing(0);
    }

    /* ---------- First view intro ---------- */
    var heroChars = splitChars(doc.querySelector('.hero__title'));
    var intro = gsap.timeline({ defaults: { ease: EASE } });
    gsap.set(heroChars, { yPercent: 110 });
    gsap.set(['.hero__eyebrow', '.hero__lead', '.hero__cta'], { opacity: 0, y: 24 });
    gsap.set('.hero__window', { opacity: 0, scale: 1.06, transformOrigin: '50% 100%' });
    gsap.set('.hero__vertical', { opacity: 0, y: -20 });
    gsap.set('.price-badge', { opacity: 0, scale: .7, rotate: -12 });
    gsap.set('.hero__leaf', { opacity: 0, rotate: 8 });
    root.classList.remove('motion-pending');

    intro
      .to('.hero__eyebrow', { opacity: 1, y: 0, duration: 1.2 }, 0.1)
      .to(heroChars, { yPercent: 0, duration: 1.5, stagger: 0.045 }, 0.2)
      .to('.hero__window', { opacity: 1, scale: 1, duration: 2.2 }, 0.35)
      .to('.hero__lead', { opacity: 1, y: 0, duration: 1.4 }, 0.95)
      .to('.hero__vertical', { opacity: 1, y: 0, duration: 1.8 }, 1.1)
      .to('.hero__leaf', { opacity: 1, rotate: 0, duration: 2, ease: 'power2.out' }, 1.1)
      .to('.price-badge', { opacity: 1, scale: 1, rotate: 0, duration: 1.1, ease: 'back.out(1.6)' }, 0.45)
      .to('.hero__cta', { opacity: 1, y: 0, duration: 0.9 }, 0.3);
    if (skipIntro) intro.progress(1);

    /* ---------- First view: ambient + parallax ---------- */
    if (!deterministic) {
      gsap.to('.hero__leaf', { rotate: -3, duration: 5, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: 3 });
      gsap.to('.price-badge', { y: -6, duration: 3.2, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: 3 });
    }
    var heroTl = gsap.timeline({
      defaults: { ease: 'none', duration: 1 },
      scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: SCRUB }
    });
    // 写真の2層：部屋（ゆっくり下へ）とリネンのカーテン（少し速く上へ）。枠より6%大きく置いているので端は見えない
    heroTl
      .to('.hero__art', { yPercent: 3 }, 0)
      .to('.hero__curtain', { yPercent: -4 }, 0)
      .to('.hero__frame', { y: 60 }, 0)
      .to('.hero__copy', { y: -50 }, 0)
      .to('.hero__vertical', { y: -70 }, 0)
      .to('.hero__scroll', { opacity: 0, duration: .3 }, 0);

    // マウス視差：細かいポインター（マウス）のみ。タッチ・視差効果を減らす設定・?static=1 ではここに来ない
    var heroWin = doc.querySelector('.hero__window');
    if (!deterministic && heroWin && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      var layersPx = [[doc.querySelector('.hero__art'), 4, 3], [doc.querySelector('.hero__curtain'), 12, 6]];
      var P = { tx: 0, ty: 0, x: 0, y: 0 }, raf = 0;
      var step = function () {
        raf = 0;
        P.x += (P.tx - P.x) * 0.08; P.y += (P.ty - P.y) * 0.08;
        if (Math.abs(P.tx - P.x) < 0.001 && Math.abs(P.ty - P.y) < 0.001) { P.x = P.tx; P.y = P.ty; }
        layersPx.forEach(function (l) { if (l[0]) l[0].style.translate = (P.x * l[1]).toFixed(2) + 'px ' + (P.y * l[2]).toFixed(2) + 'px'; });
        if (P.x !== P.tx || P.y !== P.ty) raf = requestAnimationFrame(step);
      };
      var kick = function () { if (!raf) raf = requestAnimationFrame(step); };
      window.addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') return;
        var r = heroWin.getBoundingClientRect();
        if (r.bottom < 0) { if (P.tx || P.ty) { P.tx = P.ty = 0; kick(); } return; }
        P.tx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        P.ty = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        kick();
      }, { passive: true });
      doc.documentElement.addEventListener('pointerleave', function () { P.tx = P.ty = 0; kick(); });
    }

    /* ---------- Section colour shifts (opacity crossfade) ---------- */
    var layers = {};
    gsap.utils.toArray('.backdrop__layer').forEach(function (l) { layers[l.dataset.layer] = l; });
    var currentTone = 'cream';
    function setTone(tone, instant) {
      if (!layers[tone] || tone === currentTone) return;
      currentTone = tone;
      Object.keys(layers).forEach(function (k) {
        if (k === 'cream') return; // 一番下のベース
        gsap.to(layers[k], { opacity: k === tone ? 1 : 0, duration: instant ? 0 : 1.6, ease: 'power2.inOut', overwrite: true });
      });
    }
    gsap.utils.toArray('[data-tone]').forEach(function (sec) {
      ScrollTrigger.create({
        trigger: sec,
        start: 'top 55%',
        end: 'bottom 55%',
        onToggle: function (self) { if (self.isActive) setTone(sec.dataset.tone); }
      });
    });

    /* ---------- Section headings ---------- */
    gsap.utils.toArray('.sec-head, .final-cta__card').forEach(function (head) {
      var title = head.querySelector('.js-split');
      var chars = title ? splitChars(title) : [];
      var others = head.querySelectorAll('.sec-head__en, .sec-head__desc, .final-cta__en');
      gsap.set(chars, { yPercent: 110 });
      gsap.set(others, { opacity: 0, y: 16 });
      var tl = gsap.timeline({ scrollTrigger: { trigger: head, start: 'top 82%', once: true } });
      tl.to(others, { opacity: 1, y: 0, duration: 1.2, stagger: .1 }, 0)
        .to(chars, { yPercent: 0, duration: 1.3, ease: EASE, stagger: .035 }, .1);
    });

    /* ---------- Generic reveals ---------- */
    var generic = gsap.utils.toArray('[data-reveal]').filter(function (el) {
      return !el.classList.contains('sec-head') && !el.classList.contains('final-cta__card') && !el.closest('.checklist');
    });
    generic.forEach(function (el) {
      gsap.from(el, { opacity: 0, y: 36, duration: 1.5, scrollTrigger: { trigger: el, start: 'top 86%', once: true } });
    });
    gsap.set('.checklist li', { opacity: 0, x: -14 });
    ScrollTrigger.batch('.checklist li', {
      start: 'top 90%',
      once: true,
      onEnter: function (batch) { gsap.to(batch, { opacity: 1, x: 0, duration: 1.1, stagger: .09 }); }
    });

    /* ---------- Statement: lines brighten as you read ---------- */
    var lines = gsap.utils.toArray('.statement__line');
    gsap.set(lines, { opacity: .14 });
    gsap.timeline({ scrollTrigger: { trigger: '.statement', start: 'top 78%', end: 'bottom 52%', scrub: SCRUB } })
      .to(lines, { opacity: 1, ease: 'none', stagger: .5, duration: 1 });

    /* ---------- Illustration mask reveals (transform only) ---------- */
    gsap.utils.toArray('.mask').forEach(function (m) {
      var panel = m.querySelector('.mask__inner');
      var art = panel.firstElementChild;
      gsap.set(panel, { yPercent: 100 });
      gsap.set(art, { yPercent: -100, scale: 1.18, transformOrigin: '50% 50%' });
      var tl = gsap.timeline({ defaults: { duration: 1.9, ease: 'expo.inOut' }, scrollTrigger: { trigger: m, start: 'top 82%', once: true } });
      tl.to(panel, { yPercent: 0 }, 0)
        .to(art, { yPercent: 0 }, 0)
        .to(art, { scale: 1, duration: 2.6, ease: 'expo.out' }, .5);
    });
    gsap.utils.toArray('.reason-row__no').forEach(function (n) {
      gsap.from(n, { opacity: 0, y: 40, duration: 1.6, scrollTrigger: { trigger: n, start: 'top 85%', once: true } });
      gsap.to(n, { y: -40, ease: 'none', scrollTrigger: { trigger: n.parentNode, start: 'top bottom', end: 'bottom top', scrub: SCRUB } });
    });

    /* ---------- Counters ---------- */
    gsap.utils.toArray('.js-count').forEach(function (el) {
      var target = parseInt(el.dataset.count, 10);
      var obj = { v: 0 };
      var fmt = function (v) { return Math.round(v).toLocaleString('ja-JP'); };
      el.textContent = fmt(0);
      gsap.to(obj, {
        v: target, duration: 2.4, ease: 'power2.out',
        onUpdate: function () { el.textContent = fmt(obj.v); },
        onComplete: function () { el.textContent = fmt(target); },
        scrollTrigger: { trigger: el, start: 'top 88%', once: true }
      });
    });

    /* ---------- Flow ---------- */
    var mm = gsap.matchMedia();
    var flow = doc.querySelector('.flow');
    var steps = gsap.utils.toArray('.flow-step');
    var nums = gsap.utils.toArray('.flow__nums span');

    mm.add('(min-width: 1080px)', function () {
      // 施術の流れ：ピン留めして、スクロールでステップが進む
      flow.classList.add('is-pinned');
      gsap.set(steps.slice(1), { opacity: 0, y: 32 });
      gsap.set(nums.slice(1), { opacity: 0, yPercent: 100 });
      gsap.set('.flow__bar', { scaleX: 1 / steps.length });
      var tl = gsap.timeline({
        defaults: { ease: 'power2.inOut', duration: .5 },
        scrollTrigger: {
          trigger: '.flow__pin',
          start: 'top top',
          end: '+=' + (steps.length - 1) * 85 + '%',
          pin: true,
          scrub: SCRUB,
          anticipatePin: 1,
          refreshPriority: 1,
          invalidateOnRefresh: true
        }
      });
      // 1枚のカードの中身だけを入れ替える（前のステップが消えてから次が現れる）
      for (var i = 1; i < steps.length; i++) {
        tl.to(steps[i - 1], { opacity: 0, y: -24, duration: .3, ease: 'power2.in' }, i)
          .to(steps[i], { opacity: 1, y: 0, duration: .45, ease: 'power2.out' }, i + .3)
          .to(nums[i - 1], { opacity: 0, yPercent: -100, duration: .35, ease: 'power2.in' }, i)
          .to(nums[i], { opacity: 1, yPercent: 0, duration: .45, ease: 'power3.out' }, i + .25)
          .to('.flow__bar', { scaleX: (i + 1) / steps.length, duration: .7 }, i);
      }
      tl.to({}, { duration: .5 });
      return function () {
        flow.classList.remove('is-pinned');
        gsap.set(steps.concat(nums, [doc.querySelector('.flow__bar')]), { clearProps: 'all' });
      };
    });

    mm.add('(max-width: 1079.98px)', function () {
      // モバイル：ピン留めせず、縦のタイムラインで進行を表示
      gsap.fromTo('.flow__track-fill', { scaleY: 0 }, {
        scaleY: 1, ease: 'none',
        scrollTrigger: { trigger: '.flow__list', start: 'top 70%', end: 'bottom 60%', scrub: SCRUB }
      });
      steps.forEach(function (s) {
        gsap.from(s, { opacity: 0, y: 32, duration: 1.3, scrollTrigger: { trigger: s, start: 'top 88%', once: true } });
      });
    });

    /* ---------- Voices: gentle parallax on desktop ---------- */
    mm.add('(min-width: 1080px)', function () {
      var speeds = [30, -40, 10];
      gsap.utils.toArray('.voice-card figure').forEach(function (f, i) {
        gsap.fromTo(f, { y: speeds[i] }, { y: -speeds[i], ease: 'none', scrollTrigger: { trigger: '.voice__list', start: 'top bottom', end: 'bottom top', scrub: SCRUB } });
      });
    });

    /* ---------- Finish / deterministic capture ---------- */
    var fontsReady = doc.fonts ? doc.fonts.ready : Promise.resolve();
    fontsReady.then(function () {
      // ピン留めより後に作ったトリガーも、ページ上の順序で計算し直す
      ScrollTrigger.sort();
      ScrollTrigger.refresh();
      if (DEBUG) {
        var sEl = scrollerEl || doc.documentElement;
        var max = sEl.scrollHeight - sEl.clientHeight;
        ScrollTrigger.getAll().forEach(function (st) {
          var t = st.trigger;
          console.log('[st]', t ? (t.className || t.tagName).toString().split(' ')[0] : '-', (st.start / max).toFixed(3), '→', (st.end / max).toFixed(3), st.pin ? 'PIN' : '');
        });
      }
      if (deterministic) {
        jumpTo(AT);
        ScrollTrigger.update();
        requestAnimationFrame(function () {
          ScrollTrigger.update();
          // 現在位置のトーンを即時反映
          var mid = window.innerHeight * 0.55;
          gsap.utils.toArray('[data-tone]').forEach(function (sec) {
            var r = sec.getBoundingClientRect();
            if (mid >= r.top && mid < r.bottom) setTone(sec.dataset.tone, true);
          });
          requestAnimationFrame(function () { requestAnimationFrame(markReady); });
        });
      } else {
        markReady();
      }
    });
  }
})();
