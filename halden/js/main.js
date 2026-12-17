/* ==========================================================================
   Halden H1 v2 — the scroll story
   One sticky stage. The pinned scroll is measured in units (1 unit = UNIT_H of the
   stage height). render(u) computes everything from the unit position: the frame
   (five clips chained into one list, from frames/story.json), the hold stills, the
   copy panels, the leader lines, the readout, the edge colours and the pan of the
   frame (the product sits right of centre in most frames, centred at the end).

   URL switches
     ?static=1   static layout (also used for reduced motion / no JS)
     ?at=0.42    open at 42 % of the pinned story (a real scroll, smoothing off)
     ?debug=1    unit position in <html data-u>, 10 % grid over the frame
     ?capture=1  no scroll smoothing, for frame-by-frame video capture (tools/record-scroll.mjs)
   ========================================================================== */
(() => {
  'use strict';

  const html = document.documentElement;
  const q = new URLSearchParams(location.search);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const atRaw = q.get('at');
  const AT = atRaw !== null && atRaw !== '' && isFinite(+atRaw) ? clamp(+atRaw, 0, 1) : null;
  const DEBUG = q.has('debug');
  // ?capture=1: frame-by-frame recording. Same picture as a visit, but no Lenis and no scrub lag
  const SMOOTH = AT === null && q.get('capture') !== '1';

  /* ------------------------------------------------------------------ the story, in units */
  const UNIT_H = 0.9;
  const STORY = {
    length: 13.8,
    clips: { C1: [1.0, 2.5], C2: [3.7, 5.2], C3: [6.6, 7.9], C4: [7.9, 9.5], C5: [11.0, 12.3] },
    // frame easing at the clip ends, [ease-in, ease-out] as fractions of the clip: the motion
    // accelerates out of a hold and settles into the next one (C3 -> C4 is one continuous move)
    ease: { C1: [0.25, 0.34], C2: [0.34, 0.34], C3: [0.34, 0.08], C4: [0.08, 0.34], C5: [0.34, 0.34] },
    // holds: [clip at rest, next clip starts]. The layered still crossfades in from `pre` before the
    // clip comes to rest to `post` after it, and out the mirror way, while the frames are all but still
    holds: { k2: [2.5, 3.7], k3: [5.2, 6.6], k4: [9.5, 11.0], k6: [12.3, 99] },
    xf: { pre: 0.06, post: 0.24 },
    // slow scroll drift through a hold (rise as a fraction of the frame height, and growth), carried
    // into the clip ends over `reach` units so the motion never stops at the hand-off; sepY / sepS:
    // how far the layers part by depth mid-hold (plate depth .25, product 1, K4 groups .55-1.3)
    drift: { y: 0.016, s: 0.024, sepY: 0.012, sepS: 0.012, plate: 0.25, reach: 0.45 },
    // mouse parallax (px at full pointer travel): [x, y] for the product, plate and copy
    mouse: { cut: [9, 5], plate: [2.5, 1.5], text: [-2.5, -1.2] },
    // copy panels: fade-in start, fade-out start
    copy: { profile: [2.45, 3.5], materials: [5.2, 6.42], anatomy: [9.42, 10.84], finishes: [12.3, null] },
    marks: { materials: 5.34, anatomy: 9.6 },
    fadeIn: 0.16, fadeOut: 0.14,
    go: { profile: 3.0, materials: 5.85, anatomy: 10.15, finishes: 12.95 },
    // pan of the frame: x focus (0 = left edge of the frame on the left of the window, 1 = right edge on the right)
    focus: {
      d: [[0, 0.75], [3.9, 0.75], [5.1, 1], [6.7, 1], [7.7, 0.75], [11.1, 0.75], [12.2, 0], [99, 0]],
      m: [[0, 1], [3.8, 1], [5.05, 0], [6.7, 0], [7.8, 1], [11.0, 1], [12.25, 0.5], [99, 0.5]],
    },
  };
  // hold stills: [fade-in start, fade-in end, fade-out start, fade-out end]
  STORY.stills = Object.fromEntries(Object.entries(STORY.holds).map(([k, [h0, h1]]) => [k, [h0 - STORY.xf.pre, h0 + STORY.xf.post, h1 - STORY.xf.post, h1 + STORY.xf.pre]]));
  const HOLD_COPY = { k2: 'profile', k3: 'materials', k4: 'anatomy', k6: 'finishes' };
  // velocity rises (half cosine) over the first a of the clip, stays flat, falls over the last b
  function easeClip(q, a, b) {
    const part = (x, r) => (r > 0 ? x / 2 - (r / (2 * Math.PI)) * Math.sin((Math.PI * x) / r) : x / 2);
    const total = 1 - (a + b) / 2;
    let s;
    if (q <= a) s = a > 0 ? part(q, a) : 0;
    else if (q < 1 - b) s = a / 2 + (q - a);
    else s = total - (b > 0 ? part(1 - q, b) : 0);
    return clamp(s / total, 0, 1);
  }
  // leader lines: anchor on the part, label point (frame fractions); align 'r' = text runs left of the point
  const MARKS = {
    materials: [
      // macro v2 (K3 at 1.86x of K1): measured on _assets/keys/K3-macro.png
      { id: 'knit', a: [0.300, 0.205], l: [0.26, 0.145] },
      { id: 'mics', a: [0.267, 0.621], l: [0.20, 0.89] },
      { id: 'keys', a: [0.355, 0.698], l: [0.42, 0.89] },
      { id: 'cap', a: [0.520, 0.580], l: [0.62, 0.80] },
    ],
    anatomy: [   // from v1 (video-scroll/main.js), measured on the last frame of the explode clip
      { id: 'battery', a: [0.397, 0.767], l: [0.20, 0.55], L: 'g2' },
      { id: 'driver', a: [0.474, 0.711], l: [0.474, 0.89], L: 'g2' },
      { id: 'cushion', a: [0.660, 0.757], l: [0.660, 0.89], L: 'g3' },
      { id: 'headband', a: [0.742, 0.320], l: [0.86, 0.17], L: 'g1' },
      { id: 'board', a: [0.830, 0.757], l: [0.86, 0.47], L: 'g4' },
    ],
  };
  const HOLD_U = { materials: 6.0, anatomy: 10.2 };
  // the macro's magnification vs the master (grille-to-rocker distance on the ring: 266 px in K3, 143 px in K1)
  const MACRO_ZOOM = 1.9;
  // the hold whose layers carry each set of marks (each mark rides its own layer, `L`, default 'cut')
  const MARK_HOLD = { materials: 'k3', anatomy: 'k4' };
  // left contour of the headphones in the hero (frame fractions [y, x]), from the cutout's alpha (img/stills.json)
  let CONTOUR = [[0.1, 0.6136], [0.12, 0.582], [0.14, 0.5625], [0.16, 0.5482], [0.18, 0.536], [0.2, 0.5261], [0.22, 0.518], [0.24, 0.5107], [0.26, 0.5044], [0.28, 0.4989], [0.3, 0.4938], [0.32, 0.4897], [0.34, 0.4857], [0.36, 0.4824], [0.38, 0.4798], [0.4, 0.4772], [0.42, 0.4761], [0.44, 0.479], [0.46, 0.4875], [0.48, 0.4853], [0.5, 0.4853]];
  const FW = 2720, FH = 1530;
  // the product's extent in every hold and clip (frame fractions, top / bottom), measured from the
  // cutouts' alpha (img/stills.json: tops .094-.099, bottoms .847, exploded board .914) plus the
  // hold drift (rise .008, growth .006)
  const PRODUCT = [0.08, 0.925];

  const stage = document.querySelector('.stage');
  const story = document.querySelector('.story');
  if (!stage || !story) return;

  let staticDone = false;
  numberMarks();
  navBar();
  // ?finish=sand|sage preselects a finish (screenshots, shared links)
  const fin = document.getElementById(`fin-${q.get('finish')}`);
  if (fin) fin.checked = true;
  // the reserve chips are labels for the picker's radios, which live up in the finishes hold:
  // a plain label click would focus that radio and scroll the page back up there
  // With JS the chips become their own radio group (roving tabindex, arrows / Space / Enter), kept
  // in step with the picker's radios; nothing on either moves the page.
  const chipBox = document.querySelector('.reserve__chips');
  const chips = [...document.querySelectorAll('.reserve__chips label[for]')];
  const radioOf = (l) => document.getElementById(l.htmlFor);
  const choose = (l) => {
    const r = radioOf(l);
    if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
    syncChips();
  };
  function syncChips() {
    chips.forEach((l) => { const on = !!(radioOf(l) && radioOf(l).checked); l.setAttribute('aria-checked', String(on)); l.tabIndex = on ? 0 : -1; });
  }
  if (chipBox && chips.length) {
    chipBox.setAttribute('role', 'radiogroup');
    chipBox.setAttribute('aria-label', 'Finish');
    chips.forEach((l) => l.setAttribute('role', 'radio'));
    syncChips();
    document.addEventListener('change', (e) => { if (e.target && e.target.name === 'finish') syncChips(); });
    chips.forEach((l, i) => {
      l.addEventListener('click', (e) => { e.preventDefault(); choose(l); });
      l.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (step) {
          e.preventDefault();
          const n = chips[(i + step + chips.length) % chips.length];
          choose(n); n.focus({ preventScroll: true });
        } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); choose(l); }
      });
    });
  }
  // the picker's own radios: arrow keys and focus never scroll the page
  document.querySelectorAll('.picker input').forEach((inp) => inp.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key.startsWith('Arrow')) {
      const list = [...document.querySelectorAll('.picker input')];
      const i = list.indexOf(inp);
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      e.preventDefault();
      const n = step ? list[(i + step + list.length) % list.length] : inp;
      if (!n.checked) { n.checked = true; n.dispatchEvent(new Event('change', { bubbles: true })); }
      n.focus({ preventScroll: true });
    }
  }));
  if (!html.classList.contains('is-scrub')) { staticMode(); return; }
  if (!window.gsap || !window.ScrollTrigger) { fail(); return; }
  Promise.all([
    fetch('frames/story.json').then((r) => r.json()),
    fetch('img/stills.json').then((r) => r.json()),
  ]).then(([S, M]) => init(S, M)).catch((e) => { console.warn(e); fail(); });

  function fail() {
    html.classList.replace('is-scrub', 'is-static');
    html.classList.add('scrub-failed');
    staticMode();
  }
  html.addEventListener('scrubfailed', () => staticMode());

  function numberMarks() {
    document.querySelectorAll('.marks').forEach((ol) => ol.querySelectorAll('.mark').forEach((li, i) => { li.dataset.n = String(i + 1).padStart(2, '0'); }));
  }

  /* ------------------------------------------------------------------ nav bar over page content */
  function navBar() {
    const nav = document.querySelector('.nav');
    const reserve = document.querySelector('.reserve');
    let raf = 0;
    const check = () => {
      raf = 0;
      const scrub = html.classList.contains('is-scrub');
      const solid = scrub ? story.getBoundingClientRect().bottom <= nav.offsetHeight : window.scrollY > 8;
      const b = solid ? 'solid' : 'clear';
      // while the pinned stage scrolls away, its copy passes under the nav: frost the bar
      const exit = scrub && !solid && story.getBoundingClientRect().bottom < innerHeight - 2 ? '1' : '0';
      if (html.dataset.navexit !== exit) html.dataset.navexit = exit;
      const dark = reserve && reserve.getBoundingClientRect().top <= nav.offsetHeight * 0.5 ? 'dark' : 'light';
      if (html.dataset.navtone !== dark) html.dataset.navtone = dark;
      if (html.dataset.navbar !== b) { html.dataset.navbar = b; if (window.__story) window.__story.render(window.__story.tl.time()); }
    };
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(check); }, { passive: true });
    addEventListener('resize', check);
    check();
  }

  /* ------------------------------------------------------------------ static mode (with JS) */
  function staticMode() {
    if (staticDone) return;
    staticDone = true;
    // ?eager=1: load every picture now (full-page screenshots render beyond the viewport)
    if (q.has('eager')) document.querySelectorAll('img[loading="lazy"]').forEach((i) => { i.loading = 'eager'; });
    // numbered dots on the static figures; the list below carries the words
    const NS = 'http://www.w3.org/2000/svg';
    for (const [key, items] of Object.entries(MARKS)) {
      const fig = document.querySelector(`.ch--${key} .ch__still`);
      if (!fig) continue;
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'leaders-static');
      svg.setAttribute('viewBox', `0 0 ${FW} ${FH}`);
      svg.setAttribute('aria-hidden', 'true');
      items.forEach((it, i) => {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', it.a[0] * FW); c.setAttribute('cy', it.a[1] * FH); c.setAttribute('r', '10');
        const t = document.createElementNS(NS, 'text');
        t.setAttribute('x', it.a[0] * FW + 22); t.setAttribute('y', it.a[1] * FH - 16);
        t.textContent = String(i + 1).padStart(2, '0');
        svg.append(c, t);
      });
      fig.append(svg);
      fitStaticSvg(fig, svg);
    }
    const settle = () => {
      const imgs = [...document.querySelectorAll('img')].filter((i) => i.loading !== 'lazy' && i.getAttribute('src') && getComputedStyle(i).display !== 'none');
      return Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))));
    };
    Promise.all([document.fonts ? document.fonts.ready : null, new Promise((r) => (document.readyState === 'complete' ? r() : addEventListener('load', r, { once: true })))])
      .then(settle).then(() => { html.dataset.captured = '1'; });
  }
  // the static figure crops its 16:9 image with object-fit: cover; keep the dots on the same pixels
  function fitStaticSvg(fig, svg) {
    const img = fig.querySelector('img');
    const place = () => {
      const W = fig.clientWidth, H = fig.clientHeight;
      if (!W || !H) return;
      const s = Math.max(W / 16, H / 9);
      const fw = 16 * s, fh = 9 * s;
      const pos = getComputedStyle(img).objectPosition.split(' ').map(parseFloat);
      const x = (W - fw) * (pos[0] / 100), y = (H - fh) * (pos[1] / 100);
      Object.assign(svg.style, { left: `${x}px`, top: `${y}px`, width: `${fw}px`, height: `${fh}px` });
    };
    place();
    if ('ResizeObserver' in window) new ResizeObserver(place).observe(fig);
  }

  /* ================================================================== scroll mode */
  function init(S, M) {
    const { gsap, ScrollTrigger } = window;
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({ ignoreMobileResize: true });
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    if (M.contour) CONTOUR = M.contour;

    const mqPhone = matchMedia('(max-width: 767px)');
    const $ = (s) => stage.querySelector(s);
    const els = {
      box: $('.box'), frame: $('.frame'), plate: $('.lyr--plate'), cut: $('.lyr--cut'), canvas: $('.lyr--canvas'),
      title: $('.hero__title'), lines: [...stage.querySelectorAll('.hl')], eyebrow: $('.hero__eyebrow'), foot: $('.hero__foot'), cue: $('.hero__cue'),
      stills: Object.fromEntries([...stage.querySelectorAll('[data-still]')].map((el) => [el.dataset.still, el])),
      copy: Object.fromEntries(['profile', 'materials', 'anatomy', 'finishes'].map((k) => [k, $(`.ch--${k} .ch__copy`)])),
      marks: Object.fromEntries(['materials', 'anatomy'].map((k) => [k, [...stage.querySelectorAll(`.ch--${k} .mark`)]])),
      markLists: Object.fromEntries(['materials', 'anatomy'].map((k) => [k, $(`.ch--${k} .marks`)])),
      leaders: $('.leaders'),
      hud: $('.hud'), hudK: $('.hud__k'), hudN: $('.hud__n'), hudU: $('.hud__u'), hudBar: $('.hud__bar'),
      navLinks: [...document.querySelectorAll('.nav__links a[data-go]')],
      meta: document.querySelector('meta[name="theme-color"]'),
    };

    const SETS = S.sets;
    const HOLDS = {};                  // built from M.holds below: layered hold stills
    const rgb = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    for (const set of Object.values(SETS)) set.frames.forEach((f) => { f.ee = f.e.map((row) => row.map(rgb)); });
    const PLATE = M.stills.plate.map((row) => row.map(rgb));

    stage.style.setProperty('--units', STORY.length);
    story.style.setProperty('--units', STORY.length);
    story.style.setProperty('--unit-h', `${UNIT_H * 100}svh`);

    /* -------------------------------------------------------------- geometry */
    let G = null;
    const gutter = () => parseFloat(getComputedStyle(els.eyebrow).left) || 24;
    function geometry() {
      const W = stage.clientWidth, H = stage.clientHeight;
      const set = mqPhone.matches ? 'm' : 'd';
      const band = set === 'm' || W / H < 1.2;
      const navH = parseFloat(getComputedStyle(html).getPropertyValue('--nav-h')) || 64;
      let box, fw, fh, fy, byHero = 0, byStory = 0, fs, cover = null;
      if (!band) {
        const s = Math.max(W / 16, Math.min(H / 9, (W * 1.12) / 16));
        fw = 16 * s; fh = 9 * s;
        fy = fh >= H ? clamp((H - fh) * 0.5, H - fh, 0) : (H - fh) * 0.5;
        // The whole product must stay in view below the nav in every hold and clip (PRODUCT: its
        // top and bottom as frame fractions, drift included). Wide, short windows (1920x900,
        // 1536x730) would crop it at width-cover: move the frame down first, and if that is not
        // enough, size the frame to the product's height; the sides then continue the frame's
        // own edge colours (applySides) behind a soft horizontal feather.
        // The macro hold is a close crop by design: there the frame zooms back up to cover the
        // width (zoomTo), so no side fill ever has to continue the knit or the metal.
        const [pT, pB] = PRODUCT;
        const fyMin = navH + 4 - pT * fh, fyMax = H - 4 - pB * fh;
        if (fy < fyMin || fy > fyMax) {
          if (fyMin <= fyMax) fy = clamp(fy, fyMin, fyMax);
          else {
            cover = { fw, fh, fy };
            fh = (H - navH - 8) / (pB - pT); fw = (fh * 16) / 9;
            fy = navH + 4 - pT * fh;
          }
        }
        box = { x: 0, y: 0, w: W, h: H };
      } else {
        const bh = Math.round(Math.min(set === 'm' ? W * 0.75 : W * 0.62, H * (set === 'm' ? 0.37 : 0.44)));
        const s = Math.max(W / 16, bh / 9);
        fw = 16 * s; fh = 9 * s; fy = (bh - fh) * 0.5;
        fs = heroFsBand(W);
        byHero = Math.round(navH + 14 + 22 + 10 + 1.88 * fs + 6);
        byStory = Math.round(navH + 46);
        box = { x: 0, y: byHero, w: W, h: bh };
      }
      return { W, H, set, band, navH, box, fw, fh, fy, byHero, byStory, fs, cover, base: { fw, fh, fy }, m: 0 };
    }
    // phone hero: the headline fills the width above the band, clear of the product
    function heroFsBand(W) {
      const g = gutter();
      els.title.style.setProperty('--h1-size', '100px');
      const w = Math.max(...els.lines.map((l) => l.offsetWidth));
      return clamp((100 * (W - 2 * g)) / w, 30, 76);
    }

    function applyGeometry() {
      G = geometry();
      const st = stage.style;
      const px = (v) => `${Math.round(v * 100) / 100}px`;
      st.setProperty('--bx', px(G.box.x)); st.setProperty('--bw', px(G.box.w)); st.setProperty('--bh', px(G.box.h));
      html.classList.toggle('is-band', G.band);
      html.classList.toggle('is-compact', !G.band && G.W < 1200);
      setFrame();
      placeHeadline();
      player && player.resize();
      sizeHolds();
      layoutMarks();
    }

    // frame size + its feathered edges, from G (applyGeometry, and zoomTo through the macro)
    function setFrame() {
      const st = stage.style;
      const px = (v) => `${Math.round(v * 100) / 100}px`;
      st.setProperty('--fy', px(G.fy)); st.setProperty('--fw', px(G.fw)); st.setProperty('--fh', px(G.fh));
      // feather: band edges (top + bottom of the visible band) or a letterboxed frame's edges.
      // featherAt(ox, oy): the same mask for a layer that overhangs the frame by ox / oy px (the canvas)
      const vf = G.band
        ? ((d) => { const top = d - G.fy, ft = G.box.h * 0.12, fb = G.box.h * 0.1; return `linear-gradient(to bottom, transparent ${px(top)}, #000 ${px(top + ft)}, #000 ${px(top + G.box.h - fb)}, transparent ${px(top + G.box.h)})`; })
        : G.fy > 0.5 ? ((d) => `linear-gradient(to bottom, transparent ${px(d)}, #000 ${px(d + 0.07 * G.fh)}, #000 ${px(d + 0.92 * G.fh)}, transparent ${px(d + G.fh)})`) : null;
      // a frame narrower than the window: its side edges melt into the side fills
      G.gap = !G.band && G.fw < G.W - 1;
      const f = G.gap ? 0.04 * Math.min(1, (G.W - G.fw) / (0.05 * G.W)) : 0;
      const hf = G.gap ? ((d) => `linear-gradient(to right, transparent ${px(d)}, #000 ${px(d + f * G.fw)}, #000 ${px(d + G.fw - f * G.fw)}, transparent ${px(d + G.fw)})`) : null;
      G.featherAt = (ox, oy) => [vf && vf(oy), hf && hf(ox)].filter(Boolean).join(', ') || 'none';
      const feather = G.featherAt(0, 0);
      st.setProperty('--feather', feather);
      placeCanvas();
      st.setProperty('--mask-comp', feather.includes('), linear') ? 'intersect' : 'add');
      st.setProperty('--wmask-comp', feather.includes('), linear') ? 'source-in' : 'source-over');
      sides.el.forEach((el) => { el.style.display = G.gap ? 'block' : 'none'; });
      G.feather = f;
      sides.key = '';
      lastBy = null; lastPan = null; lastExt = '';
    }
    // The canvas overhangs the frame on every side (its pixel margin: player.resize), so that leaning
    // and drifting with a hold never brings its edges inside the stage. Its CSS box is derived from
    // the pixel layout, so the frame part lands exactly on the frame (the stills stay on its pixels).
    function placeCanvas() {
      const b = player && player.box;
      if (!G) return;
      if (!b || !b.w) { G.ovx = G.ovy = 0; return; }
      const sx = G.fw / b.w, sy = G.fh / b.h;
      G.ovx = b.x * sx; G.ovy = b.y * sy;
      const c = els.canvas.style, px = (v) => `${v.toFixed(3)}px`;
      c.left = px(-G.ovx); c.top = px(-G.ovy);
      c.width = px(els.canvas.width * sx); c.height = px(els.canvas.height * sy);
      c.transformOrigin = `${px(G.ovx)} ${px(G.ovy)}`;
      stage.style.setProperty('--feather-c', G.featherAt(G.ovx, G.ovy));
    }
    // wide, short windows: the frame fits the product (geometry) except through the macro, where
    // it zooms back up to cover the width while the camera itself is zooming in and out (C2, C3)
    function zoomTo(u) {
      if (!G.cover) return;
      const m = Math.round(sstep(3.9, 5.1, u) * (1 - sstep(6.7, 7.7, u)) * 1000) / 1000;
      if (m === G.m) return;
      G.m = m;
      G.fw = lerp(G.base.fw, G.cover.fw, m); G.fh = lerp(G.base.fh, G.cover.fh, m); G.fy = lerp(G.base.fy, G.cover.fy, m);
      setFrame();
      // the marks are only on screen at m = 0 (anatomy) or m = 1 (materials)
      if (m === 0 || m === 1) layoutMarks();
    }

    // Headline: line 1 ends tucked .12em behind the band's left edge (partial overlap of its last
    // letter), line 2 ends just clear of the product, so no letter is ever fully hidden.
    function contourX(y0, y1) {
      let x = 1;
      for (const [y, cx] of CONTOUR) if (y >= y0 - 0.011 && y <= y1 + 0.011) x = Math.min(x, cx);
      return x === 1 ? 0.5 : x;
    }
    const TUCK = [0.12, -0.12];       // em behind (+) or clear of (-) the contour, per line
    const LINE_TOP = 0.155;            // frame fraction, line 1 box top
    function placeHeadline() {
      const g = gutter();
      if (G.band) {
        els.title.style.setProperty('--h1-size', `${G.fs}px`);
        const top0 = G.navH + 14 + 22 + 10;
        els.lines.forEach((el, i) => {
          els.title.style.setProperty(`--l${i + 1}-x`, `${g}px`);
          els.title.style.setProperty(`--l${i + 1}-y`, `${Math.round(top0 + i * 0.94 * G.fs)}px`);
        });
        stage.style.setProperty('--eyebrow-y', `${G.navH + 14}px`);
        return;
      }
      let fs = G.fh * 0.13;
      for (let pass = 0; pass < 4; pass += 1) {
        const lefts = layoutLines(fs);
        const worst = Math.min(...lefts);
        if (worst >= g - 0.5) break;
        const i = lefts.indexOf(worst);
        const w = els.lines[i].offsetWidth;
        fs *= Math.max(0.6, (w - (g - worst)) / w);
      }
      layoutLines(fs);
      const fx0 = (G.W - G.fw) * focusAt(0);
      const topPx = heroTop();
      stage.style.setProperty('--eyebrow-y', `${Math.max(G.navH + 12, Math.round(topPx - 44))}px`);
      void fx0;
    }
    // line 1 box top: on its spot in the frame, but never so high that the eyebrow (44 px above it)
    // runs into the nav or the headline (wide, short windows such as 1366x657 crop the frame's top)
    const heroTop = () => Math.max(G.fy + LINE_TOP * G.fh, G.navH + 12 + 44 + 6);
    function layoutLines(fs) {
      els.title.style.setProperty('--h1-size', `${fs}px`);
      const fx0 = (G.W - G.fw) * focusAt(0);
      const X = (fx) => fx0 + fx * G.fw;
      const lefts = [];
      els.lines.forEach((el, i) => {
        const top = heroTop() + i * 0.94 * fs;
        // the x-height band of the line (Supreme: x-height ~.5em, line box 1em, baseline ~.8em)
        const y0 = (top + 0.3 * fs - G.fy) / G.fh, y1 = (top + 0.8 * fs - G.fy) / G.fh;
        const right = X(contourX(y0, y1)) + TUCK[i] * fs;
        const left = right - el.offsetWidth;
        els.title.style.setProperty(`--l${i + 1}-x`, `${Math.round(left)}px`);
        els.title.style.setProperty(`--l${i + 1}-y`, `${Math.round(top)}px`);
        lefts.push(left);
      });
      return lefts;
    }

    const focusAt = (u) => {
      const K = STORY.focus[G ? G.set : 'd'];
      for (let i = 1; i < K.length; i += 1) {
        if (u <= K[i][0]) { const [u0, f0] = K[i - 1], [u1, f1] = K[i]; return lerp(f0, f1, sstep(u0, u1, u)); }
      }
      return K[K.length - 1][1];
    };

    /* -------------------------------------------------------------- leader lines + labels */
    const NS = 'http://www.w3.org/2000/svg';
    const markGroups = {};
    for (const [key, items] of Object.entries(MARKS)) {
      const g = document.createElementNS(NS, 'g');
      g.dataset.set = key;
      markGroups[key] = items.map((it, i) => {
        const gg = document.createElementNS(NS, 'g');
        const path = document.createElementNS(NS, 'path');
        const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('r', '4');
        const num = document.createElementNS(NS, 'text'); num.textContent = String(i + 1).padStart(2, '0');
        gg.append(path, dot, num);
        g.append(gg);
        return { it, g: gg, path, dot, num, el: els.marks[key][i] };
      });
      els.leaders.append(g);
    }
    function layoutMarks() {
      if (!G) return;
      const { W, H, fw, fh, band } = G;
      els.leaders.setAttribute('viewBox', `0 0 ${fw} ${fh}`);
      const margin = Math.min(40, W * 0.04);
      for (const [key, list] of Object.entries(markGroups)) {
        const u = HOLD_U[key];
        const fxAbs = (W - fw) * focusAt(u);
        const by = band ? G.byStory : G.box.y;
        const fyAbs = by + G.fy;
        for (const m of list) {
          const ax = m.it.a[0] * fw, ay = m.it.a[1] * fh;             // frame coords
          m.dot.setAttribute('cx', ax); m.dot.setAttribute('cy', ay);
          if (band) {
            m.dot.setAttribute('r', '5');
            m.path.setAttribute('d', '');
            m.num.setAttribute('x', ax + 8); m.num.setAttribute('y', ay - 7);
            m.num.style.display = '';
            m.el.style.left = ''; m.el.style.top = '';
            m.base = { ax, ay, band: true }; m.last = '';
            continue;
          }
          m.dot.setAttribute('r', '5');
          m.num.style.display = 'none';
          const el = m.el;
          const w = el.offsetWidth, h = el.offsetHeight;
          const AX = fxAbs + ax, AY = fyAbs + ay;                        // stage coords
          const LX = fxAbs + m.it.l[0] * fw, LY = fyAbs + m.it.l[1] * fh;
          const right = LX > AX + 2 ? false : LX < AX - 2;
          const left = clamp(right ? LX - w : LX, margin, W - margin - w);
          const above = m.it.l[1] < m.it.a[1];
          const top = clamp(above ? LY - 8 - h : LY + 8, G.navH + 8, H - 10 - h);
          const lineY = above ? top + h + 6 : top - 6;
          const far = Math.abs(left - AX) > Math.abs(left + w - AX) ? left : left + w;
          el.classList.toggle('is-r', far === left && left + w <= AX + 1);
          el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`;
          m.path.setAttribute('d', `M${ax},${ay} V${lineY - fyAbs} H${far - fxAbs}`);
          m.base = { ax, ay, lineY: lineY - fyAbs, far: far - fxAbs }; m.last = '';
        }
      }
      lastMarkKey = '';
      updateMarks();
      // band: the numbered list goes under the copy panel
      if (band) for (const key of Object.keys(markGroups)) {
        const c = els.copy[key];
        els.markLists[key].style.setProperty('--marks-y', `${Math.round(G.byStory + G.box.h + 16 + c.offsetHeight + 12)}px`);
      }
    }

    // the dots ride the layer their part is on (drift + mouse); labels stay put, the line bends to meet them
    let lastMarkKey = '';
    function updateMarks() {
      if (!G) return;
      const parts = [];
      for (const [key, list] of Object.entries(markGroups)) {
        const H = HOLDS[MARK_HOLD[key]];
        for (const m of list) {
          if (!m.base) continue;
          const T = H && (H.T[m.it.L || 'cut'] || H.T.cut);
          let { ax, ay } = m.base;
          if (T) { ax = T.ox + (ax - T.ox) * T.s + T.tx; ay = T.oy + (ay - T.oy) * T.s + T.ty; }
          const k = `${ax.toFixed(1)},${ay.toFixed(1)}`;
          parts.push(k);
          if (m.last === k) continue;
          m.last = k;
          m.dot.setAttribute('cx', ax.toFixed(2)); m.dot.setAttribute('cy', ay.toFixed(2));
          if (m.base.band) { m.num.setAttribute('x', (ax + 8).toFixed(1)); m.num.setAttribute('y', (ay - 7).toFixed(1)); }
          else m.path.setAttribute('d', `M${ax.toFixed(2)},${ay.toFixed(2)} V${m.base.lineY} H${m.base.far}`);
        }
      }
      lastMarkKey = parts.join('|');
    }

    /* -------------------------------------------------------------- frame player */
    let player = null;
    let lastExt = '', lastBy = null, lastPan = null;
    // canvas overhang on every side, as a fraction of the frame's larger side (> the largest lean +
    // drift of the canvas near a hold, ~2.5 %)
    const OVERSCAN = 0.04;

    /* -------------------------------------------------------------- side fills (frame narrower than the window) */
    // The picture's own left and right edge columns, averaged into bands and stretched outwards,
    // so the feathered side edges melt into exactly the colours they fade from (like ext__t/b).
    const sides = { el: ['l', 'r'].map((s) => { const i = document.createElement('i'); i.className = `ext__${s}`; stage.querySelector('.ext').append(i); return i; }), F: null, P: null, fi: -1, key: '' };
    const probe = document.createElement('canvas');
    probe.width = 2; probe.height = 24;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    function sampleCols(img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (!iw || !ih) return null;
      const n = probe.height, sw = Math.max(2, Math.round(iw * 0.006));
      pctx.imageSmoothingEnabled = true; pctx.imageSmoothingQuality = 'high';
      pctx.drawImage(img, 0, 0, sw, ih, 0, 0, 1, n);
      pctx.drawImage(img, iw - sw, 0, sw, ih, 1, 0, 1, n);
      const d = pctx.getImageData(0, 0, 2, n).data;
      const col = (x) => Array.from({ length: n }, (_, k) => [d[(k * 2 + x) * 4], d[(k * 2 + x) * 4 + 1], d[(k * 2 + x) * 4 + 2]]);
      return { L: col(0), R: col(1) };
    }
    function applySides() {
      if (!G || !G.gap) return;
      if (!sides.P && els.plate.complete && els.plate.naturalWidth) sides.P = sampleCols(els.plate);
      const S = curU < 0.9 || !sides.F ? sides.P : sides.F;
      if (!S) return;
      // the fills reach OV past the feather, under the frame: when the canvas leans or drifts with a
      // hold, its feathered edge moves by up to that much and must still melt into the same colours
      const fxAbs = lastPan || 0, fyAbs = (lastBy || 0) + G.fy, feather = G.feather * G.fw + (G.ovx || 0);
      const wl = Math.max(0, fxAbs) + feather, wr = Math.max(0, G.W - fxAbs - G.fw) + feather;
      const n = S.L.length;
      const grad = (cols) => {
        const stops = cols.map((c, k) => `${hex(c)} ${(fyAbs + ((k + 0.5) / n) * G.fh).toFixed(0)}px`);
        // a letterboxed top fades in like the frame does (its 7 % feather), over ext__t
        if (G.fy > 0.5) stops.unshift(`${hex(cols[0])}00 ${fyAbs.toFixed(0)}px`, `${hex(cols[0])} ${(fyAbs + 0.07 * G.fh).toFixed(0)}px`);
        return `linear-gradient(to bottom, ${stops.join(', ')})`;
      };
      const key = `${S === sides.P}|${sides.fi}|${wl.toFixed(1)}|${wr.toFixed(1)}|${fyAbs}|${G.fh}`;
      if (key === sides.key) return;
      sides.key = key;
      Object.assign(sides.el[0].style, { width: `${wl.toFixed(1)}px`, background: grad(S.L) });
      Object.assign(sides.el[1].style, { width: `${wr.toFixed(1)}px`, background: grad(S.R) });
    }

    function createPlayer() {
      const canvas = els.canvas;
      const ctx = canvas.getContext('2d', { alpha: false });
      const enabled = new Map();         // clip id -> finest step allowed so far (1 = every frame)
      let setName = null, SET = null, F = [], CL = {}, IDS = [], imgs = [], ready = new Uint8Array(0), queue = [], inflight = 0, gen = 0;
      let want = { clip: 'C1', a: 0, b: 0, w: 0 }, drawnKey = '', dirty = true, raf = 0;
      const exact = { ok: false };
      const url = (i) => `frames/${setName}/${String(i + 1).padStart(4, '0')}.webp`;
      const ci = (id) => IDS.indexOf(id);
      function use(s) {
        if (s === setName) return;
        setName = s; SET = SETS[s]; F = SET.frames; CL = {}; SET.clips.forEach((c) => { CL[c.id] = c; }); IDS = SET.clips.map((c) => c.id);
        gen += 1; imgs = new Array(SET.count); ready = new Uint8Array(SET.count); inflight = 0; drawnKey = ''; dirty = true;
        const a = clamp(want.a, 0, SET.count - 1);
        want = { ...want, a, b: a };
        requeue();
      }
      function allow(id, step = 1) { if (!enabled.has(id) || enabled.get(id) > step) { enabled.set(id, step); requeue(); } }
      // a clip loads once its chapter approaches: endpoints first, then coarse to fine
      function requeue() {
        if (!SET) return;
        const out = []; const seen = new Uint8Array(SET.count);
        const add = (i) => { if (!seen[i]) { seen[i] = 1; if (!imgs[i]) out.push(i); } };
        const cur = ci(want.clip);
        for (const i of [want.a, want.b]) if (F[i] && enabled.has(F[i].c)) add(i);
        const order = [...enabled.keys()].sort((x, y) => Math.abs(ci(x) - cur) - Math.abs(ci(y) - cur) || ci(x) - ci(y));
        for (const id of order) { add(CL[id].from); add(CL[id].to); }
        for (const id of order) {
          const { from, to } = CL[id];
          for (let step = 8; step >= enabled.get(id); step >>= 1) for (let i = from; i <= to; i += step) add(i);
        }
        queue = out; pump();
      }
      function pump() { while (inflight < 6 && queue.length) { const i = queue.shift(); if (!imgs[i]) load(i); } }
      function load(i) {
        const g = gen;
        const img = new Image();
        img.decoding = 'async';
        imgs[i] = img; inflight += 1;
        img.src = url(i);
        img.decode().then(() => {
          if (g !== gen) return;
          inflight -= 1; ready[i] = 1;
          if (F[i].c === want.clip) schedule();
          pump();
        }, () => { if (g !== gen) return; inflight -= 1; pump(); });
      }
      function nearestIn(id, i) {
        const { from, to } = CL[id];
        if (ready[i]) return i;
        for (let d = 1; d <= to - from; d += 1) {
          if (i - d >= from && ready[i - d]) return i - d;
          if (i + d <= to && ready[i + d]) return i + d;
        }
        return -1;
      }
      function schedule() { if (!raf) raf = requestAnimationFrame(draw); }
      function draw() {
        raf = 0;
        if (!canvas.width || !SET) return;
        const { clip, a, b, w } = want;
        const A = nearestIn(clip, a);
        if (A < 0) { exact.ok = false; readyCheck(); return; }
        const blend = A === a && w > 0.004 && ready[b] ? Math.round(w * 64) / 64 : 0;
        const key = `${A}:${blend ? b : -1}:${blend}`;
        exact.ok = A === a && (w <= 0.004 || !!ready[b]);
        if (key === drawnKey && !dirty) { readyCheck(); return; }
        const { x: ox, y: oy, w: fw, h: fh } = box;
        ctx.globalAlpha = 1;
        ctx.drawImage(imgs[A], ox, oy, fw, fh);
        if (blend) { ctx.globalAlpha = blend; ctx.drawImage(imgs[b], ox, oy, fw, fh); ctx.globalAlpha = 1; }
        overscan();
        if (DEBUG) grid();
        drawnKey = key; dirty = false;
        if (G && G.gap && sides.fi !== A) { const S = sampleCols(imgs[A]); if (S) { sides.F = S; sides.fi = A; applySides(); } }
        stage.classList.add('has-frame');
        html.dataset.frame = String(A + 1);
        readyCheck();
      }
      // the overscan margin: the frame's edges mirrored outwards (sides first, then top and bottom
      // over the full width, which fills the corners); only seen when the canvas leans or drifts
      function overscan() {
        const { x: ox, y: oy, w: fw, h: fh } = box;
        const cw = canvas.width, ch = canvas.height;
        if (!ox && !oy) return;
        ctx.save();
        if (ox) {
          ctx.setTransform(-1, 0, 0, 1, 2 * ox, 0); ctx.drawImage(canvas, ox, oy, ox, fh, ox, oy, ox, fh);
          ctx.setTransform(-1, 0, 0, 1, 2 * (ox + fw), 0); ctx.drawImage(canvas, fw, oy, ox, fh, fw, oy, ox, fh);
        }
        if (oy) {
          ctx.setTransform(1, 0, 0, -1, 0, 2 * oy); ctx.drawImage(canvas, 0, oy, cw, oy, 0, oy, cw, oy);
          ctx.setTransform(1, 0, 0, -1, 0, 2 * (oy + fh)); ctx.drawImage(canvas, 0, fh, cw, oy, 0, fh, cw, oy);
        }
        ctx.restore();
      }
      function grid() {
        const { x: ox, y: oy, w: fw, h: fh } = box;
        ctx.save(); ctx.translate(ox, oy); ctx.strokeStyle = 'rgba(160,60,30,.6)'; ctx.fillStyle = 'rgba(140,40,10,.95)';
        ctx.font = `${Math.round(fw / 90)}px monospace`;
        for (let i = 1; i < 20; i += 1) {
          const x = Math.round((fw * i) / 20) + 0.5, y = Math.round((fh * i) / 20) + 0.5;
          ctx.lineWidth = i % 2 ? 0.5 : 1.2;
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, fh); ctx.moveTo(0, y); ctx.lineTo(fw, y); ctx.stroke();
          if (!(i % 2)) { ctx.fillText((i / 20).toFixed(1), x + 3, fh * 0.5); ctx.fillText((i / 20).toFixed(1), fw * 0.3, y - 3); }
        }
        ctx.restore();
      }
      function seek(clip, a, b, w) {
        const moved = clip !== want.clip;
        want = { clip, a, b, w };
        if (moved) requeue();
        else if ((!imgs[a] || !imgs[b]) && enabled.has(clip)) {
          for (const i of [b, a]) { const k = queue.indexOf(i); if (k > 0) { queue.splice(k, 1); queue.unshift(i); } }
          pump();
        }
        schedule();
      }
      // the canvas element is the frame plus G.ov on every side (CSS: .lyr--canvas); box = the frame inside it, in canvas px
      const box = { x: 0, y: 0, w: 0, h: 0 };
      function resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const ov = Math.ceil(OVERSCAN * Math.max(G.fw, G.fh));
        const ew = G.fw + 2 * ov, eh = G.fh + 2 * ov;
        let k = dpr;
        const cap = G.set === 'm' ? 1600 : 2560;
        if (ew * k > cap) k = cap / ew;
        const w = Math.round(ew * k), h = Math.round(eh * k);
        if (w !== canvas.width || h !== canvas.height) {
          canvas.width = w; canvas.height = h;
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        }
        box.x = Math.round(ov * k); box.y = Math.round(ov * k); box.w = w - 2 * box.x; box.h = h - 2 * box.y;
        placeCanvas();
        dirty = true; draw();
      }
      return { use, allow, seek, resize, exact, box, get set() { return SET; } };
    }

    /* -------------------------------------------------------------- per-unit state */
    const CLIP_IDS = Object.keys(STORY.clips);
    // between two clips (a hold) the canvas keeps the nearer clip end: the clip that just came to
    // rest for the first half of the hold, the next one's first frame for the second half
    const clipAt = (u) => {
      for (let i = 0; i < CLIP_IDS.length; i += 1) {
        const id = CLIP_IDS[i]; const [a, b] = STORY.clips[id];
        if (u <= b) return { id, q: clamp((u - a) / (b - a), 0, 1) };
        const next = CLIP_IDS[i + 1];
        if (next && u < STORY.clips[next][0] && u - b < STORY.clips[next][0] - u) return { id, q: 1 };
      }
      return { id: CLIP_IDS[CLIP_IDS.length - 1], q: 1 };
    };
    function framePos(id, qq) {
      const SET = player.set; const F = SET.frames;
      const c = SET.clips.find((x) => x.id === id);
      let lo = c.from, hi = c.to;
      if (qq <= F[lo].u) return { a: lo, b: lo, w: 0 };
      if (qq >= F[hi].u) return { a: hi, b: hi, w: 0 };
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (F[mid].u <= qq) lo = mid; else hi = mid; }
      return { a: lo, b: hi, w: (qq - F[lo].u) / (F[hi].u - F[lo].u) };
    }
    const mix = (A, B, w) => A.map((row, r) => row.map((c, j) => c.map((v, k) => v + (B[r][j][k] - v) * w)));
    const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    const vis = new Map();
    function setAlpha(el, a) {
      const v = a < 0.002 ? 0 : a > 0.998 ? 1 : Math.round(a * 1000) / 1000;
      if (vis.get(el) === v) return;
      vis.set(el, v);
      el.style.opacity = String(v);
      el.style.visibility = v === 0 ? 'hidden' : 'visible';
    }
    const ramp = (u, a, b, c, d) => sstep(a, b, u) * (1 - sstep(c, d, u));
    const sstep5 = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
    const ramp5 = (u, a, b, c, d) => sstep5(a, b, u) * (1 - sstep5(c, d, u));

    function loadStill(el) {
      const imgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
      for (const i of imgs) if (i.dataset.src && !i.getAttribute('src')) {
        if (i.dataset.srcset) i.srcset = i.dataset.srcset;
        i.src = i.dataset.src;
        i.addEventListener('load', () => { readyCheck(); if (stillReady(el)) render(curU); }, { once: true });
      }
    }
    // a hold only fades in once all its layers have arrived; until then the canvas (whose clip
    // ends are the same picture) stays visible, so a slow connection never shows an empty plate
    const stillOk = new WeakSet();
    const stillReady = (el) => { if (!stillOk.has(el) && imgOk(el)) stillOk.add(el); return stillOk.has(el); };

    /* -------------------------------------------------------------- edge cover */
    // Every layer that reaches the stage's edges (hero plate, hold plates, canvas) must keep covering
    // them while it leans with the pointer and drifts / scales with the scroll. The hold plates and
    // the canvas overhang the frame (stills.json plate boxes, OVERSCAN); as a last guard, and for the
    // hero plate (which has no overhang), cover() gives the least extra scale that brings a layer's
    // edges back over the stage's edges, pivoting on the far side of the gap so the picture barely
    // moves (2 px of lean -> ~.1 % scale). It is { k: 1 } whenever the edges are already outside.
    // visible part of the frame, in frame px: the box (stage or band) clipped to the frame. Where that
    // is a hard stage edge (not the frame's own feathered edge, nor the band's soft top and bottom),
    // a layer must overhang it by EDGE px: an edge that only just reaches it (a pan at its end stop,
    // 390.0 of 390) is antialiased into a faint light line.
    const EDGE = 0.75;
    const visRect = () => {
      const pan = lastPan || 0, m = EDGE, mv = G.band ? 0 : EDGE;
      return [
        pan <= 0 ? -pan - m : 0, G.fy <= 0 ? -G.fy - mv : 0,
        G.W - pan <= G.fw ? G.W - pan + m : G.fw, G.box.h - G.fy <= G.fh ? G.box.h - G.fy + mv : G.fh,
      ];
    };
    // rect: the layer's box on screen [x0, y0, x1, y1] (frame px); returns the scale k about the point p
    function cover(rect, R) {
      const e = 1e-3;
      const axis = (a0, a1, r0, r1) => {
        const lo = a0 > r0 + e, hi = a1 < r1 - e;
        if (lo && hi) { const k = (r1 - r0) / (a1 - a0); return { k, p: (r0 - k * a0) / (1 - k) }; }
        if (lo) return { k: (a1 - r0) / (a1 - a0), p: a1 };
        if (hi) return { k: (r1 - a0) / (a1 - a0), p: a0 };
        return { k: 1, p: (a0 + a1) / 2 };
      };
      const x = axis(rect[0], rect[2], R[0], R[2]), y = axis(rect[1], rect[3], R[1], R[3]);
      return { k: Math.max(x.k, y.k), p: [x.p, y.p] };
    }
    // a layer placed by `translate(t) scale(s)` about the frame point O, over the frame box L (frame
    // px): the extra translate d and scale k that keep it over the stage (`translate(t + d) scale(k s)`)
    const coverOf = (L, O, t, s) => {
      const c = [O[0] + t[0], O[1] + t[1]];
      const { k, p } = cover([c[0] + s * (L[0] - O[0]), c[1] + s * (L[1] - O[1]), c[0] + s * (L[2] - O[0]), c[1] + s * (L[3] - O[1])], visRect());
      return { k, d: k > 1 ? [(k - 1) * (c[0] - p[0]), (k - 1) * (c[1] - p[1])] : [0, 0] };
    };
    // hero plate: lift growth (render) + pointer lean (parallax step), scaled about 63% 80% (CSS)
    let heroLift = 0;
    const heroShift = [0, 0];
    function heroPlate() {
      if (!G) return;
      const s = 1 + 0.012 * heroLift;
      const { k, d } = coverOf([0, 0, G.fw, G.fh], [0.63 * G.fw, 0.8 * G.fh], heroShift, s);
      els.plate.style.transform = k > 1 ? `translate(${d[0].toFixed(3)}px, ${d[1].toFixed(3)}px) scale(${(s * k).toFixed(5)})` : `scale(${s.toFixed(4)})`;
    }

    let lastHud = '', lastNav = '', lastFrost = '';
    function render(u) {
      if (!G) return;
      zoomTo(u);
      const { id, q: qLin } = clipAt(u);
      const qq = easeClip(qLin, ...STORY.ease[id]);
      // lazy-load: the clip on screen and the next one within 2 units (C1 only coarsely until the
      // first scroll, which keeps the first load small)
      CLIP_IDS.forEach((cid) => { if (STORY.clips[cid][0] <= u + 2) player.allow(cid, cid === 'C1' && u < 0.01 ? 8 : 1); });
      const fp = framePos(id, qq);
      player.seek(id, fp.a, fp.b, fp.w);
      for (const [k, t] of Object.entries(STORY.stills)) if (u > t[0] - 2.4 && els.stills[k]) loadStill(els.stills[k]);

      // band position (phones): the band rises once the hero headline has gone
      if (G.band) {
        const by = Math.round(lerp(G.byHero, G.byStory, sstep(0.3, 0.9, u)));
        if (by !== lastBy) {
          lastBy = by;
          stage.style.setProperty('--by', `${by}px`);
          stage.style.setProperty('--below', `${by + G.box.h}px`);
          stage.style.setProperty('--fy-abs', `${by + G.fy}px`);
          lastExt = '';
        }
      } else if (lastBy === null) {
        lastBy = 0;
        stage.style.setProperty('--by', '0px');
        stage.style.setProperty('--below', `${G.H}px`);
        stage.style.setProperty('--fy-abs', `${G.fy}px`);
      }
      // pan
      const fx = (G.W - G.fw) * focusAt(u);
      const pan = clamp(Math.round(fx * 4) / 4, Math.min(0, G.W - G.fw), Math.max(0, G.W - G.fw));
      if (pan !== lastPan) { lastPan = pan; stage.style.setProperty('--fx', `${pan}px`); lastExt = ''; }

      // hero: the type lifts away faster than the headphones; the headphones come forward a
      // little, then settle back onto the exact pixels of the first frame before it takes over
      const lift = sstep(0, 0.45, u) * (1 - sstep(0.45, 0.82, u));
      els.cut.style.transform = `translate3d(0, ${(-0.022 * lift * G.fh).toFixed(2)}px, 0) scale(${(1 + 0.03 * lift).toFixed(4)})`;
      heroLift = lift;
      heroPlate();
      const H = G.H;
      const tl0 = clamp(u / 0.9, 0, 1);
      els.lines[0].style.transform = `translate3d(0, ${(-0.34 * H * tl0).toFixed(1)}px, 0)`;
      els.lines[1].style.transform = `translate3d(0, ${(-0.26 * H * tl0).toFixed(1)}px, 0)`;
      setAlpha(els.lines[0], 1 - sstep(0.12, 0.42, u));
      setAlpha(els.lines[1], 1 - sstep(0.17, 0.47, u));
      setAlpha(els.eyebrow, 1 - sstep(0.02, 0.22, u));
      setAlpha(els.foot, 1 - sstep(0.02, 0.3, u));
      setAlpha(els.cue, 1 - sstep(0, 0.12, u));
      els.foot.style.transform = `translate3d(0, ${(-0.05 * H * sstep(0, 0.3, u)).toFixed(1)}px, 0)`;
      const heroOn = u < 1.02;
      setAlpha(els.plate, heroOn ? 1 : 0);
      setAlpha(els.cut, heroOn ? 1 : 0);
      setAlpha(els.canvas, sstep(0.84, 1.0, u));
      if (u > 0.8) parallaxOff();

      // hold stills
      for (const [k, t] of Object.entries(STORY.stills)) { const v = ramp5(u, ...t); setAlpha(els.stills[k], v > 0 && !stillReady(els.stills[k]) ? 0 : v); }
      curU = u; curClip = id; curQ = qq;
      holdFx();

      // copy panels
      for (const [k, [tin, tout]] of Object.entries(STORY.copy)) {
        const a = sstep(tin, tin + STORY.fadeIn, u) * (tout === null ? 1 : 1 - sstep(tout, tout + STORY.fadeOut, u));
        const el = els.copy[k];
        setAlpha(el, a);
        const y = u < tin + STORY.fadeIn ? 22 * (1 - sstep(tin, tin + STORY.fadeIn, u)) : tout !== null && u > tout ? -16 * sstep(tout, tout + STORY.fadeOut, u) : 0;
        el.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
        if (k === 'finishes') el.classList.toggle('is-live', a > 0.6);
      }
      // marks: dots + lines + labels, one after another
      for (const [k, list] of Object.entries(markGroups)) {
        const t0 = STORY.marks[k], tout = STORY.copy[k][1];
        const out = 1 - sstep(tout, tout + STORY.fadeOut, u);
        list.forEach((m, i) => {
          const a = sstep(t0 + i * 0.07, t0 + i * 0.07 + 0.12, u) * out;
          setAlpha(m.g, a);
          setAlpha(m.el, G.band ? sstep(t0, t0 + 0.14, u) * out : sstep(t0 + i * 0.07 + 0.04, t0 + i * 0.07 + 0.14, u) * out);
        });
      }

      // readout
      hud(u);
      // nav: the chapter on screen
      const ch = html.dataset.navbar === 'solid' ? '' : u >= 11.9 ? 'finishes' : u >= 8.6 ? 'anatomy' : u >= 4.6 ? 'materials' : u >= 1.6 ? 'profile' : '';
      // over the dark macro the nav gets a frosted bar
      const frost = (u > 4.5 && u < 7.3) || (!G.band && G.fy + 0.1 * G.fh < G.navH) ? '1' : '0';
      if (frost !== lastFrost) { lastFrost = frost; html.dataset.navfrost = frost; }
      if (ch !== lastNav) { lastNav = ch; els.navLinks.forEach((a) => a.classList.toggle('is-on', a.dataset.go === ch)); }
      // end of the pin: the floor melts into the page
      stage.style.setProperty('--endfade', sstep(STORY.length - 0.9, STORY.length - 0.05, u).toFixed(3));

      // edge colours, from the frame on screen (the hero plate before the frames take over)
      let strips;
      if (u < 0.9) strips = PLATE;
      else { const F = player.set.frames; strips = mix(F[fp.a].ee, F[fp.b].ee, fp.w); }
      applyExt(strips);
      if (DEBUG) html.dataset.u = u.toFixed(3);
      readyCheck();
    }

    function hud(u) {
      const c = STORY.clips;
      const qn = (id) => clamp((u - c[id][0]) / (c[id][1] - c[id][0]), 0, 1);
      let k, n, unit, p;
      if (u < c.C2[0]) { p = qn('C1'); k = 'Yaw'; n = String(Math.round(lerp(35, 90, p))); unit = '°'; }
      else if (u < c.C3[0]) { p = qn('C2'); k = 'Zoom'; n = lerp(1, MACRO_ZOOM, p).toFixed(1); unit = '×'; }
      else if (u < c.C4[0]) { p = qn('C3'); k = 'Zoom'; n = lerp(MACRO_ZOOM, 1, p).toFixed(1); unit = '×'; }
      else if (u < c.C5[0]) { p = qn('C4'); k = 'Parts loose'; n = String(Math.round(lerp(1, 41, p))); unit = '/41'; }
      else { p = qn('C5'); k = 'Screws in'; n = String(Math.round(lerp(0, 12, p))); unit = '/12'; }
      const key = `${k}|${n}|${unit}`;
      if (key !== lastHud) { lastHud = key; els.hudK.textContent = k; els.hudN.textContent = n; els.hudU.textContent = unit; }
      els.hudBar.style.setProperty('--p', p.toFixed(3));
      setAlpha(els.hud, sstep(0.95, 1.12, u) * (1 - sstep(12.05, 12.25, u)));
    }

    // Edge colours: the frame's top and bottom rows, stretched outwards, so the feathered edges
    // melt into exactly the colours they fade from. Away from the frame (band / letterbox) they
    // settle to one quiet tone, never lighter-than-paper or darker than the backdrop's wall.
    const WALL = [188, 184, 177];
    const avgOf = (row) => row.reduce((acc, c) => acc.map((v, i) => v + c[i] / row.length), [0, 0, 0]);
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    function applyExt(strips) {
      applySides();
      const { W, fw } = G;
      const n = strips[0].length;
      const sx = (j) => (lastPan + ((j + 0.5) / n) * fw) / W;
      const grad = (row) => `linear-gradient(90deg, ${row.map((c, j) => `${hex(c)} ${(sx(j) * 100).toFixed(1)}%`).join(', ')})`;
      const lift = (c) => { const L = lum(c), Lw = lum(WALL); return L >= Lw ? c : c.map((v, i) => v + (WALL[i] - v) * Math.min(1, (Lw - L) / Lw * 1.6)); };
      let t = grad(strips[0].map(lift)), b = grad(strips[1]);
      const by = lastBy || 0;
      const yT = by + G.fy;                                      // frame top, inside ext__t
      const yB = G.fh / 2;                                       // frame bottom, inside ext__b
      if (yT > 1) {
        let at = avgOf(strips[0]);
        if (lum(at) < lum(WALL)) at = WALL;
        t = `linear-gradient(to bottom, ${hex(at)} ${Math.max(0, yT - 70).toFixed(0)}px, ${hex(at)}00 ${yT.toFixed(0)}px), ${t}`;
      }
      if (by + G.fy + G.fh < G.H - 1) {
        b = `linear-gradient(to bottom, #e3e0db00 ${yB.toFixed(0)}px, #e3e0db ${(yB + 70).toFixed(0)}px), ${b}`;
      }
      const key = t + b;
      if (key === lastExt) return;
      lastExt = key;
      stage.style.setProperty('--ext-t', t);
      stage.style.setProperty('--ext-b', b);
      const avg = avgOf(strips[0]);
      if (els.meta) els.meta.setAttribute('content', hex(lum(avg) < lum(WALL) ? WALL : avg));
    }

    /* -------------------------------------------------------------- readiness (for screenshots) */
    let fontsOk = false, tl = null;
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { fontsOk = true; applyGeometry(); ScrollTrigger.refresh(); render(tl ? tl.time() : 0); });
    const imgOk = (el) => { const list = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')]; return list.every((i) => i.complete && i.naturalWidth > 0); };
    function readyCheck() {
      if (!G || !fontsOk || !tl) return;
      const u = tl.time();
      let ok = true;
      if (u < 1.02) ok = imgOk(els.plate) && imgOk(els.cut);
      if (u > 0.84) ok = ok && player.exact.ok;
      for (const [k, t] of Object.entries(STORY.stills)) if (u > t[0] && u < t[3]) ok = ok && imgOk(els.stills[k]);
      if (ok) { if (html.dataset.captured !== '1') html.dataset.captured = '1'; } else if (html.dataset.captured) delete html.dataset.captured;
    }
    [els.plate, els.cut].forEach((el) => el.addEventListener('load', readyCheck));

    /* -------------------------------------------------------------- layered holds */
    // Each hold = a plate + product cutout(s) on the frame's own coordinates (img/stills.json).
    // Through a hold the layers drift with the scroll (product more than plate) and, with a mouse,
    // lean towards the pointer; the canvas carries the same product transform into and out of the
    // hold, so the crossfade between the last frame and the still never shows two edges.
    let curU = 0, curClip = 'C1', curQ = 0;
    for (const [k, H] of Object.entries(M.holds || {})) {
      const el = els.stills[k];
      if (!el) continue;
      const mk = (L, cls) => {
        const i = new Image();
        i.className = cls; i.alt = ''; i.decoding = 'async'; i.draggable = false;
        i.dataset.srcset = L.srcset.map(([url, w]) => `${url} ${w}w`).join(', ');
        i.dataset.src = L.srcset[Math.min(1, L.srcset.length - 1)][0];
        const [x, y, w, h] = L.box;
        Object.assign(i.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
        // transforms pivot on the product centre, so every layer scales about the same point
        i.style.transformOrigin = `${(((H.c[0] - x) / w) * 100).toFixed(3)}% ${(((H.c[1] - y) / h) * 100).toFixed(3)}%`;
        el.append(i);
        return { img: i, box: L.box };
      };
      HOLDS[k] = {
        el, c: H.c, t: STORY.holds[k],
        plate: mk(H.plate, 'hold__plate'),
        layers: H.layers.map((L) => ({ id: L.id, d: L.d, ...mk(L, k === 'k6' ? `hold__cut fin fin--${L.id}` : 'hold__cut') })),
        T: {}, last: '',
      };
    }
    function sizeHolds() {
      for (const H of Object.values(HOLDS)) for (const L of [H.plate, ...H.layers]) L.img.sizes = `${Math.ceil(G.fw * L.box[2])}px`;
    }

    // pointer (fine pointers only; static / reduced motion never get here; touch never moves it)
    const FINE = matchMedia('(hover: hover) and (pointer: fine)').matches;
    const P = { tx: 0, ty: 0, x: 0, y: 0 };
    let pRaf = 0;

    const holdSpan = (k) => { const [h0, h1] = STORY.holds[k]; return [h0, Math.min(h1, STORY.length)]; };
    // 1 inside the hold, easing to 0 across the neighbouring clip ends
    const holdEnv = (k, u) => {
      const [h0, h1] = holdSpan(k), r = STORY.drift.reach;
      return u < h0 ? sstep(h0 - r, h0, u) : u > h1 ? 1 - sstep(h1, h1 + r, u) : 1;
    };
    // Layer transform in a hold. One common move (the drift + the product's mouse lean) that the
    // canvas shares, plus a depth part (layer depth d vs the product's 1) that swells in the middle
    // of the hold and is zero at both ends: the layers separate as the hold settles and join up
    // again before the frames take over, so the crossfades always meet a single picture.
    function layerT(H, k, u, d, mouse) {
      const [h0, h1] = holdSpan(k);
      const t = clamp((u - h0) / (h1 - h0), -0.6, 1.6);
      const inside = clamp(t, 0, 1);
      const bump = Math.sin(Math.PI * inside);
      const w = sstep(0, 0.3, inside) * (1 - sstep(0.7, 1, inside));
      const D = STORY.drift, C = STORY.mouse.cut, pc = t - 0.5;
      return {
        s: 1 + D.s * pc + (d - 1) * D.sepS * bump,
        tx: (C[0] + (mouse[0] - C[0]) * w) * P.x,
        ty: -D.y * G.fh * pc - (d - 1) * D.sepY * G.fh * bump + (C[1] + (mouse[1] - C[1]) * w) * P.y,
        ox: H.c[0] * G.fw, oy: H.c[1] * G.fh,
      };
    }
    const css = (T) => `translate3d(${T.tx.toFixed(2)}px, ${T.ty.toFixed(2)}px, 0) scale(${T.s.toFixed(5)})`;
    let lastCanvas = '';
    function holdFx() {
      if (!G) return;
      const u = curU;
      const Mo = STORY.mouse;
      let canvasT = null, canvasEnv = 0;
      for (const [k, H] of Object.entries(HOLDS)) {
        const env = holdEnv(k, u);
        if (env > canvasEnv) { canvasEnv = env; canvasT = layerT(H, k, u, 1, Mo.cut); }
        const vis = vis_(H.el);
        if (!vis && env === 0) continue;
        const key = `${u.toFixed(4)}|${P.x.toFixed(4)}|${P.y.toFixed(4)}|${G.fw}`;
        if (key === H.last) continue;
        H.last = key;
        const tp = layerT(H, k, u, STORY.drift.plate, Mo.plate);
        const pb = H.plate.box;
        const pc = coverOf([pb[0] * G.fw, pb[1] * G.fh, (pb[0] + pb[2]) * G.fw, (pb[1] + pb[3]) * G.fh], [tp.ox, tp.oy], [tp.tx, tp.ty], tp.s);
        if (pc.k > 1) { tp.s *= pc.k; tp.tx += pc.d[0]; tp.ty += pc.d[1]; }
        H.plate.img.style.transform = css(tp);
        H.T.plate = tp;
        for (const L of H.layers) {
          const t = layerT(H, k, u, L.d, Mo.cut.map((v) => v * L.d));
          L.img.style.transform = css(t);
          H.T[L.id] = t;
        }
        const copy = els.copy[HOLD_COPY[k]];
        if (copy) copy.style.translate = FINE && (P.x || P.y) ? `${(Mo.text[0] * P.x * env).toFixed(2)}px ${(Mo.text[1] * P.y * env).toFixed(2)}px` : '';
      }
      // the canvas: frame-to-still alignment for the clip on screen, then the nearest hold's product transform
      const clip = player.set && player.set.clips.find((c) => c.id === curClip);
      let S = 1, Tx = 0, Ty = 0;
      if (clip && clip.align) {
        const [a0, a1] = clip.align;
        const s = lerp(a0[0], a1[0], curQ), ax = lerp(a0[1], a1[1], curQ) * G.fw, ay = lerp(a0[2], a1[2], curQ) * G.fh;
        // the build measured still -> frame; the canvas needs frame -> still
        S = 1 / s; Tx = (G.fw / 2) * (1 - S) - ax * S; Ty = (G.fh / 2) * (1 - S) - ay * S;
      }
      if (canvasT && canvasEnv > 0) {
        const sh = 1 + (canvasT.s - 1) * canvasEnv, th = [canvasT.tx * canvasEnv, canvasT.ty * canvasEnv];
        Tx = canvasT.ox * (1 - sh) + sh * Tx + th[0];
        Ty = canvasT.oy * (1 - sh) + sh * Ty + th[1];
        S *= sh;
      }
      // last guard (the overhang normally covers it)
      const ox = G.ovx || 0, oy = G.ovy || 0;
      const cv = cover([Tx - S * ox, Ty - S * oy, Tx + S * (G.fw + ox), Ty + S * (G.fh + oy)], visRect());
      if (cv.k > 1) { Tx = cv.p[0] * (1 - cv.k) + cv.k * Tx; Ty = cv.p[1] * (1 - cv.k) + cv.k * Ty; S *= cv.k; }      const ct = Math.abs(S - 1) < 1e-5 && Math.abs(Tx) < 0.01 && Math.abs(Ty) < 0.01 ? '' : `matrix(${S.toFixed(5)}, 0, 0, ${S.toFixed(5)}, ${Tx.toFixed(2)}, ${Ty.toFixed(2)})`;
      if (ct !== lastCanvas) { lastCanvas = ct; els.canvas.style.transform = ct; }
      updateMarks();
    }
    const vis_ = (el) => vis.get(el) > 0;

    /* -------------------------------------------------------------- mouse parallax (hero + holds) */
    let parallaxOff = () => {};
    if (FINE) {
      // hero: cutout most, plate a little, headline the other way: the headphones read as standing
      // in front of the type. Fades out with scroll (gone by unit .4), so the hand-off to the first
      // frame shows no double image. Holds: see holdFx (product, plate, copy; the canvas follows the
      // product near a hold, so the crossfades stay single-edged).
      const depth = [[els.cut, 6, 3], [els.plate, 2, 1.5], [els.title, -2, -1]];
      let hx = 0, hy = 0;
      const k = () => Math.max(0, 1 - curU / 0.4);
      const step = () => {
        pRaf = 0;
        const kk = k();
        hx += (P.tx * kk - hx) * 0.08; hy += (P.ty * kk - hy) * 0.08;
        if (kk === 0 && Math.abs(hx) < 0.01 && Math.abs(hy) < 0.01) { hx = hy = 0; }
        for (const [el, ax, ay] of depth) el.style.translate = hx || hy ? `${(hx * ax).toFixed(2)}px ${(hy * ay).toFixed(2)}px` : '';
        heroShift[0] = hx || hy ? +(hx * depth[1][1]).toFixed(2) : 0; heroShift[1] = hx || hy ? +(hy * depth[1][2]).toFixed(2) : 0;
        heroPlate();
        // holds: the pointer eases the same way; holdFx scales it by each hold's envelope
        P.x += (P.tx - P.x) * 0.07; P.y += (P.ty - P.y) * 0.07;
        if (Math.abs(P.tx - P.x) < 0.0005 && Math.abs(P.ty - P.y) < 0.0005) { P.x = P.tx; P.y = P.ty; }
        holdFx();
        const busy = Math.abs(P.tx * kk - hx) > 0.002 || Math.abs(P.ty * kk - hy) > 0.002 || P.x !== P.tx || P.y !== P.ty;
        if (busy) pRaf = requestAnimationFrame(step);
      };
      const kick = () => { if (!pRaf) pRaf = requestAnimationFrame(step); };
      addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        P.tx = (e.clientX / innerWidth) * 2 - 1; P.ty = (e.clientY / innerHeight) * 2 - 1;
        kick();
      }, { passive: true });
      html.addEventListener('pointerleave', () => { P.tx = P.ty = 0; kick(); });
      addEventListener('scroll', kick, { passive: true });
      parallaxOff = () => { if (hx || hy) { hx = hy = 0; for (const [el] of depth) el.style.translate = ''; heroShift[0] = heroShift[1] = 0; heroPlate(); } };
    }

    /* -------------------------------------------------------------- timeline */
    player = createPlayer();
    applyGeometry();
    player.use(G.set);
    player.allow('C1', 8);

    tl = gsap.timeline({
      defaults: { ease: 'none' },
      // scrub: the story glides to rest ~.6 s after the scroll stops (off for ?at= captures)
      scrollTrigger: { trigger: story, start: 'top top', end: 'bottom bottom', scrub: SMOOTH ? 0.6 : true, invalidateOnRefresh: true },
      onUpdate: () => render(tl.time()),
    });
    tl.set({}, {}, STORY.length);

    /* -------------------------------------------------------------- smooth scroll + links */
    let lenis = null;
    if (window.Lenis && SMOOTH && !q.get('to')) {
      lenis = new window.Lenis({ lerp: 0.1, smoothWheel: true, wheelMultiplier: 0.9 });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((t) => lenis.raf(t * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    const unitToY = (u) => { const st = tl.scrollTrigger; return st.start + (st.end - st.start) * clamp(u / STORY.length, 0, 1); };
    const scrollToY = (y) => (lenis ? lenis.scrollTo(y, { duration: 1.6 }) : window.scrollTo({ top: y, behavior: 'smooth' }));
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const hash = a.getAttribute('href');
      const go = a.dataset.go;
      let y = null, focusEl = null;
      if (go && STORY.go[go] !== undefined) { y = unitToY(STORY.go[go]); focusEl = els.copy[go].querySelector('h2'); }
      else if (hash === '#main' || hash === '#top') { y = 0; focusEl = document.getElementById('hero-title'); }
      else { const t = document.querySelector(hash); if (!t) return; y = t.getBoundingClientRect().top + window.scrollY; focusEl = t; }
      e.preventDefault();
      scrollToY(y);
      if (focusEl) { focusEl.setAttribute('tabindex', '-1'); focusEl.focus({ preventScroll: true }); }
    });
    // keyboard users reaching the picker: bring its hold onto the screen
    document.querySelectorAll('.picker input').forEach((inp) => inp.addEventListener('focus', () => {
      const u = tl.time();
      if (u < STORY.copy.finishes[0] + 0.2) scrollToY(unitToY(STORY.go.finishes));
    }));

    /* -------------------------------------------------------------- resize */
    let rq = 0;
    const onResize = () => {
      cancelAnimationFrame(rq);
      rq = requestAnimationFrame(() => { applyGeometry(); player.use(G.set); render(tl.time()); });
    };
    if ('ResizeObserver' in window) new ResizeObserver(onResize).observe(stage);
    else addEventListener('resize', onResize);
    ScrollTrigger.addEventListener('refresh', () => render(tl.time()));

    if (AT !== null) {
      ScrollTrigger.refresh();
      window.scrollTo(0, unitToY(AT * STORY.length));
      ScrollTrigger.update();
      html.dataset.at = String(AT);
    }
    // ?to=specs opens scrolled to a section below the pin (screenshots)
    const toEl = q.get('to') && document.getElementById(q.get('to'));
    if (toEl) {
      ScrollTrigger.refresh();
      window.scrollTo(0, toEl.getBoundingClientRect().top + window.scrollY - (q.get('to') === 'reserve' ? 0 : G.navH));
      ScrollTrigger.update();
    }
    render(tl.time());
    html.classList.add('scrub-ready');
    window.__story = { STORY, G: () => G, tl, player, lenis, render, unitToY, layoutMarks };
  }
})();
