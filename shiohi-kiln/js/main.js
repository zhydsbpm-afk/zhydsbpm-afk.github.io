/* ==========================================================================
   Shiohi Kiln v2 — the scroll story
   One sticky stage. The pinned scroll is measured in units (1 unit = UNIT_H of
   the stage height). Copy panels and stills are tweens on one GSAP timeline
   scrubbed by ScrollTrigger; the frame canvas, the kiln gauge, the chapter rail,
   the page tone and the edge colours are computed from the unit position in
   render(u). Frames come from frames/story.json (built by _tools/build_assets.py):
   five clips chained into one list (C0, the "rewind" from the finished vase back to the
   lump, then C1-C4 forward), each frame with its clip-local position `u`,
   its luminance and its top/bottom edge colours.

   URL switches
     ?static=1   static layout, final states (also used for reduced motion / no JS)
     ?at=0.42    open at 42 % of the pinned story (a real scroll, smoothing off)
     ?debug=1    the unit position in <html data-u> (the drawn frame is always in data-frame)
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
  // ?capture=1: frame-by-frame recording (tools/record-scroll.mjs). Same picture as a visit, but
  // no scroll smoothing (no Lenis, rail scrub without lag), so each frame shows its scroll position.
  const SMOOTH = AT === null && q.get('capture') !== '1';

  /* ------------------------------------------------------------------ the story, in units */
  const UNIT_H = 0.9;                         // one unit = 0.9 × stage height of scroll
  // Units 0-0.9: the hero. 0.86-0.98: the hero layers hand over to C0's first frame (the same
  // picture). 0.95-2.45: C0 rewinds the pot to the lump; 2.4: it dissolves into the K1 still and
  // the clay chapter holds. Everything from the clay chapter on is the v2 chain moved by +1.5.
  const STORY = {
    length: 11.9,
    clips: { C0: [0.95, 2.45], C1: [2.95, 4.45], C2: [4.45, 5.85], C3: [5.85, 7.85], C4: [7.85, 9.4] },
    // chapter shown by the rail and the gauge, from this unit on
    chapters: [['clay', 0], ['throw', 3.8], ['glaze', 5.0], ['fire', 6.4], ['open', 8.8], ['cut', 10.0]],
    // copy panels: unit where the fade-in starts, unit where the fade-out starts.
    // Timed to the frames: no copy over the mid-tone ramps of C3/C4 (AA fails for both inks there).
    // cross-blend between neighbouring frames: 1 = linear, smaller = a quicker dissolve around the
    // midpoint (shape changes in C1 ghost if blended for long; flames and colour ramps don't)
    blend: { C0: 0.3, C1: 0.3, C2: 0.55, C3: 1, C4: 1 },
    copy: { rewind: [1.22, 2.02], clay: [2.4, 3.55], throw: [3.85, 4.8], glaze: [5.05, 5.95], fire: [6.7, 8.22], open: [8.95, 9.8], cut: [10.1, null] },
    fadeIn: 0.16,
    fadeOut: 0.14,
    // where the nav and the rail jump to
    go: { clay: 2.62, throw: 4.12, glaze: 5.3, fire: 6.95, open: 9.2, cut: 10.85 },
  };
  const LABEL_NAMES = { lip: 'Lip', wall: 'Wall', belly: 'Belly', floor: 'Floor', foot: 'Foot ring' };
  // left contour of the pot (frame fractions: [y, x]), from the cutout's alpha
  const CONTOUR = [[.11, .624], [.13, .624], [.16, .630], [.19, .636], [.22, .639], [.25, .636], [.28, .633], [.31, .626],
    [.34, .616], [.37, .606], [.40, .597], [.43, .591], [.46, .588], [.49, .585], [.52, .585], [.55, .586], [.58, .587],
    [.61, .590], [.64, .593], [.67, .596], [.70, .599], [.73, .603], [.76, .607], [.79, .612], [.82, .616], [.85, .621]];
  const LIP = { x: .624, y: .108 };
  const POT = { y0: .085, y1: .955 };        // frame band that must stay visible (lip ... cast shadow)
  const PAPER = '#e5e1dd';                    // = --paper in style.css

  // [ax, ay, lx, ly, side] in frame fractions; band = phones/portrait, where the right of the pot has no room
  const LABEL_GEO = {
    wide: { lip: [.628, .137, .53, .215, 'l'], wall: [.594, .47, .505, .405, 'l'], belly: [.781, .505, .822, .43, 'r'],
            floor: [.662, .874, .52, .80, 'l'], foot: [.728, .893, .822, .83, 'r'] },
    band: { lip: [.628, .137, .545, .19, 'l'], wall: [.594, .47, .535, .40, 'l'], belly: [.589, .545, .535, .615, 'l'],
            floor: [.662, .874, .535, .80, 'l'], foot: [.613, .876, .548, .965, 'l'] },
  };
  const stage = document.querySelector('.stage');
  const story = document.querySelector('.story');
  if (!stage || !story) return;

  buildLabels();
  navTone();
  if (!html.classList.contains('is-scrub')) return;            // static flow: CSS does the rest
  if (!window.gsap || !window.ScrollTrigger) { fail(); return; }
  Promise.all([
    fetch('frames/story.json').then((r) => r.json()),
    fetch('img/stills.json').then((r) => r.json()),
  ]).then(([S, M]) => init(S, M)).catch((e) => { console.warn(e); fail(); });

  function fail() {
    html.classList.replace('is-scrub', 'is-static');
    html.classList.add('scrub-failed');
  }

  /* ------------------------------------------------------------------ nav ink over the dark visit band */
  function navTone() {
    const dark = document.querySelector('.visit');
    const nav = document.querySelector('.nav');
    if (!dark || !nav) return;
    let raf = 0;
    const story = document.querySelector('.story');
    const check = () => {
      raf = 0;
      const h = nav.offsetHeight;
      const v = dark.getBoundingClientRect().top <= h / 2 ? 'dark' : 'light';
      if (html.dataset.navtone !== v) html.dataset.navtone = v;
      // a solid bar wherever the nav floats over ordinary page content: below the story in the
      // scroll layout, anywhere past the top in the static flow
      const scrub = html.classList.contains('is-scrub');
      const solid = scrub ? story.getBoundingClientRect().bottom <= h : window.scrollY > 8;
      const b = solid ? 'solid' : 'clear';
      if (html.dataset.navbar !== b) html.dataset.navbar = b;
    };
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(check); }, { passive: true });
    addEventListener('resize', check);
    check();
  }

  /* ------------------------------------------------------------------ section labels (both modes) */
  function placeLabels(kind) {
    const FW = 2720, FH = 1530;
    document.querySelectorAll('.cut__fig .lbl__lines g').forEach((g) => {
      const geo = LABEL_GEO[kind][g.dataset.part];
      if (!geo) return;
      const [ax, ay, lx, ly, side] = geo;
      g.querySelector('path').setAttribute('d', `M${ax * FW},${ay * FH} L${lx * FW},${ly * FH}`);
      const dot = g.querySelector('circle'); dot.setAttribute('cx', ax * FW); dot.setAttribute('cy', ay * FH);
      const t = document.querySelector(`.cut__fig .lbl__t[data-part="${g.dataset.part}"]`);
      if (t) { t.style.setProperty('--lx', lx); t.style.setProperty('--ly', ly); t.dataset.side = side; }
    });
  }
  function buildLabels() {
    const ov = document.querySelector('.cut__fig .lbl');
    if (!ov) return;
    const svg = ov.querySelector('.lbl__lines');
    const NS = 'http://www.w3.org/2000/svg';
    const FW = 2720, FH = 1530;
    document.querySelectorAll('.part').forEach((li) => {
      const v = (k) => parseFloat(li.style.getPropertyValue(k));
      const ax = v('--ax'), ay = v('--ay'), lx = v('--lx'), ly = v('--ly');
      const side = li.dataset.side;
      const g = document.createElementNS(NS, 'g');
      g.dataset.part = li.dataset.part;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', `M${ax * FW},${ay * FH} L${lx * FW},${ly * FH}`);
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('class', 'lbl__dot');
      dot.setAttribute('cx', ax * FW); dot.setAttribute('cy', ay * FH); dot.setAttribute('r', '9');
      g.append(path, dot);
      svg.append(g);
      const t = document.createElement('p');
      t.className = 'lbl__t';
      t.dataset.side = side;
      t.dataset.part = li.dataset.part;
      t.style.setProperty('--lx', lx);
      t.style.setProperty('--ly', ly);
      const b = document.createElement('b'); b.textContent = LABEL_NAMES[li.dataset.part] || li.dataset.part;
      const s = document.createElement('span'); s.textContent = li.dataset.short || '';
      const d = document.createElement('em'); d.textContent = li.dataset.note || '';
      t.append(b, s, d);
      ov.append(t);
    });
    placeLabels('wide');
  }

  /* ================================================================== collection: the shelf as a rail
     Wide screens: the section sticks for one screen and the five pots travel sideways while the page
     scrolls down (CSS sticky, so no pin spacer; the section's height = 100svh + the travel). An index
     (01 - 05) and a progress line count along; each photo drifts a little inside its frame.
     Phones: the row is a native sideways swipe with snap; the same index, line and drift follow it.
     Static flow (no JS, reduced motion, ?static=1): none of this, the plain grid. */
  function shelfRail(gsap, ScrollTrigger) {
    const shelf = document.querySelector('.shelf');
    const track = shelf && shelf.querySelector('.shelf__track');
    const row = shelf && shelf.querySelector('.shelf__row');
    if (!track || !row) return;
    const pieces = [...row.querySelectorAll('.piece')];
    const imgs = pieces.map((p) => p.querySelector('.piece__pic img'));
    const idx = shelf.querySelector('.shelf__idx');
    const bar = shelf.querySelector('.shelf__progress b');
    // the index names the pot nearest the reading point (the rail's centre, or the swipe's left edge)
    const count = (p, at) => {
      let n = 1, best = Infinity;
      pieces.forEach((pc, i) => {
        const r = pc.getBoundingClientRect();
        const d = Math.abs((at < 0 ? r.left : r.left + r.width / 2) - Math.abs(at));
        if (d < best) { best = d; n = i + 1; }
      });
      if (p > 0.985) n = pieces.length;                        // the end of the travel is the last pot
      const t = String(n).padStart(2, '0');
      if (idx.textContent !== t) idx.textContent = t;
      bar.style.transform = `scaleX(${(0.12 + p * 0.88).toFixed(4)})`;
    };
    // inner drift: the photo sits 10 % larger than its frame (grown from the foot, so the feet stay on
    // one line) and slides 4 % across it, against the direction of travel
    gsap.set(imgs, { scale: 1.1, transformOrigin: '50% 100%' });
    const mm = gsap.matchMedia();
    mm.add('(min-width: 768px) and (min-height: 560px)', () => {
      html.classList.add('shelf-rail');
      // travel = right edge of the last item + the track's end padding - viewport. Not track.scrollWidth:
      // WebKit and Firefox size the width:max-content track ~384 px wider than its items at 1440 px
      // (an empty tail at the end of the rail and a longer hold); Chromium does not.
      const dist = () => {
        const last = track.lastElementChild;
        const end = last.offsetLeft - track.offsetLeft + last.offsetWidth + (parseFloat(getComputedStyle(track).paddingRight) || 0);
        return Math.max(0, Math.ceil(end - document.documentElement.clientWidth));
      };
      // to scale: one px-per-cm (--k) for all five, as large as the tallest pot (Shio, 32.74 cm with its
      // margins) allows once the tallest caption and some air are taken off the rail's height
      const fitK = () => {
        row.style.removeProperty('--k');
        for (let pass = 0; pass < 2; pass += 1) {
          const capH = Math.max(...pieces.map((p) => p.querySelector('.piece__cap').offsetHeight));
          const k = clamp((track.clientHeight - capH - Math.max(28, innerHeight * 0.07)) / 32.74, 7, 19);
          row.style.setProperty('--k', `${k.toFixed(2)}px`);
        }
      };
      const setH = () => { fitK(); shelf.style.setProperty('--travel', `${dist()}px`); };
      setH();
      // the index follows the (smoothed) track itself, not the scroll position
      const h = gsap.to(track, {
        x: () => -dist(), ease: 'none',
        onUpdate() { count(this.progress(), innerWidth * 0.5); },
        scrollTrigger: {
          trigger: shelf, start: 'top top', end: () => `+=${dist()}`, scrub: SMOOTH ? 0.6 : true,
          invalidateOnRefresh: true, onRefreshInit: setH,
        },
      });
      pieces.forEach((pc, i) => {
        gsap.fromTo(imgs[i], { xPercent: 4 }, {
          xPercent: -4, ease: 'none',
          scrollTrigger: { trigger: pc, containerAnimation: h, start: 'left right', end: 'right left', scrub: true },
        });
      });
      count(0, innerWidth * 0.5);
      // keyboard: a link focused on the rail scrolls the page to where the track shows its pot
      // (the browser alone only scrolls vertically, which can leave the link off to the side)
      const onFocus = (e) => {
        const pc = e.target.closest && e.target.closest('.piece');
        const st = h.scrollTrigger;
        if (!pc || !st) return;
        const d = dist();
        const p = d ? clamp((pc.offsetLeft + pc.offsetWidth / 2 - innerWidth / 2) / d, 0, 1) : 0;
        requestAnimationFrame(() => {
          const y = Math.round(st.start + (st.end - st.start) * p);
          const lenis = window.__story && window.__story.lenis;
          if (lenis) lenis.scrollTo(y, { immediate: true }); else window.scrollTo(0, y);
        });
      };
      track.addEventListener('focusin', onFocus);
      return () => { track.removeEventListener('focusin', onFocus); html.classList.remove('shelf-rail'); shelf.style.removeProperty('--travel'); row.style.removeProperty('--k'); gsap.set(track, { clearProps: 'transform' }); };
    });
    mm.add('(max-width: 767px), (max-height: 559px)', () => {
      html.classList.add('shelf-swipe');
      let raf = 0;
      const upd = () => {
        raf = 0;
        const max = row.scrollWidth - row.clientWidth;
        count(max > 0 ? row.scrollLeft / max : 0, -parseFloat(getComputedStyle(row).scrollPaddingLeft || 0) || -0.0001);
        const vw = row.clientWidth;
        pieces.forEach((pc, i) => {
          const r = pc.getBoundingClientRect();
          const c = (r.left + r.width / 2) / vw - 0.5;
          gsap.set(imgs[i], { xPercent: clamp(-c * 8, -4, 4) });
        });
      };
      const on = () => { if (!raf) raf = requestAnimationFrame(upd); };
      row.addEventListener('scroll', on, { passive: true });
      upd();
      return () => { html.classList.remove('shelf-swipe'); row.removeEventListener('scroll', on); };
    });
  }

  /* ================================================================== text entrances below the story
     Headings rise line by line out of a mask; body copy and details fade up 18 px with a small
     stagger. Each group plays once, when it enters the viewport (IntersectionObserver, which also
     sees the pots arriving sideways on the rail). Scroll mode only: nothing is hidden before this
     runs, and a group already above the viewport is shown at once, never left hidden. */
  function entrances(gsap) {
    if (!('IntersectionObserver' in window)) return;
    const Split = window.SplitText;
    if (Split) gsap.registerPlugin(Split);
    const groups = [];
    const add = (trigger, head, fades) => {
      const t = typeof trigger === 'string' ? document.querySelector(trigger) : trigger;
      if (!t || !t.nodeType) return;
      const f = (typeof fades === 'string' ? [...document.querySelectorAll(fades)] : fades).filter(Boolean);
      groups.push({ t, head: head ? document.querySelector(head) : null, fades: f });
    };
    add('.shelf__head', '.shelf__title', '.shelf__intro');
    add('.shelf__bar', null, '.shelf__bar');                 // its own trigger: it stays at the top of the rail
    document.querySelectorAll('.shelf .piece').forEach((pc) => add(pc, null, [...pc.querySelectorAll('.piece__cap > *')]));
    add('.shelf__ship', null, '.shelf__ship');
    add('.visit__title', '.visit__title', '.visit__lede, .visit__cta > *, .visit__info > div');
    add('.foot', null, '.foot > *');

    const splitHead = (g) => {
      if (!g.head) return;
      if (g.split) g.split.revert();
      g.split = null;
      try { if (Split) g.split = Split.create(g.head, { type: 'lines', mask: 'lines', linesClass: 'sl' }); } catch (e) { g.split = null; }
      gsap.set(g.split ? g.split.lines : g.head, g.split ? { yPercent: 110 } : { autoAlpha: 0, y: 18 });
    };
    const play = (g, instant) => {
      if (g.done) return;
      g.done = true;
      io.unobserve(g.t);
      const tl = gsap.timeline({ onComplete: () => { if (g.split) { g.split.revert(); g.split = null; } gsap.set(g.fades, { clearProps: 'opacity,visibility,transform' }); } });
      if (g.head) tl.to(g.split ? g.split.lines : g.head, g.split ? { yPercent: 0, duration: 1.1, stagger: 0.1, ease: 'expo.out' } : { autoAlpha: 1, y: 0, duration: 0.9, ease: 'power3.out' }, 0);
      if (g.fades.length) tl.to(g.fades, { opacity: 1, y: 0, duration: 0.9, stagger: 0.07, ease: 'power3.out' }, g.head ? 0.18 : 0);
      if (instant) tl.progress(1);
    };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const g = groups.find((x) => x.t === e.target);
        if (!g) return;
        if (e.isIntersecting) play(g, false);
        else if (e.boundingClientRect.bottom < 0) play(g, true);         // already scrolled past
      });
    }, { rootMargin: '0px -4% -8% 0px' });
    // opacity only (not visibility): a link waiting for its entrance stays reachable by Tab, and
    // focusing it plays its group at once
    document.addEventListener('focusin', (e) => {
      const g = groups.find((x) => !x.done && (x.t.contains(e.target) || x.fades.some((f) => f.contains(e.target))));
      if (g) play(g, true);
    });
    groups.forEach((g) => {
      gsap.set(g.fades, { opacity: 0, y: 18 });
      splitHead(g);
      io.observe(g.t);
    });
    // a heading not yet played is re-split when the width changes (its lines move)
    let rw = innerWidth, rt = 0;
    addEventListener('resize', () => {
      if (innerWidth === rw) return;
      rw = innerWidth; clearTimeout(rt);
      rt = setTimeout(() => groups.forEach((g) => { if (!g.done && g.split) splitHead(g); }), 200);
    });
  }

  /* ================================================================== scroll mode */
  function init(S, M) {
    const { gsap, ScrollTrigger } = window;
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({ ignoreMobileResize: true });
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    const mqPhone = matchMedia('(max-width: 767px)');
    const mqBand = matchMedia('(max-width: 767px), (max-aspect-ratio: 6/5)');
    const $ = (s) => stage.querySelector(s);
    const els = {
      plate: $('.lyr--plate'), vase: $('.lyr--vase'), title: $('.hero__title'), lines: [...stage.querySelectorAll('.hl')],
      foot: $('.hero__foot'), cue: $('.hero__cue'),
      k1: $('.ch--clay .ch__still'), k1Fig: $('.ch--clay .ch__still'), k5: $('.ch--open .ch__still'), k6: $('.cut__fig'),
      canvasWrap: $('.frame-canvas'), canvas: $('.lyr--canvas'), scrim: $('.scrim'),
      gauge: $('.gauge'), gaugeJp: $('.gauge__jp'), gaugeEn: $('.gauge__en'), gaugeNum: $('.gauge__num'), gaugeNote: $('.gauge__note'),
      rail: $('.rail'), railLinks: [...stage.querySelectorAll('.rail a')],
      copy: Object.fromEntries(['clay', 'throw', 'glaze', 'fire', 'open'].map((k) => [k, $(`.ch--${k} .ch__copy`)]).concat([['cut', $('.cut__copy')], ['rewind', $('.rewind')]])),
      cutCopy: $('.cut__copy'), labels: [...stage.querySelectorAll('.lbl__t')], labelLines: [...stage.querySelectorAll('.lbl__lines g')],
      meta: document.querySelector('meta[name="theme-color"]'),
    };
    const CHAPTER_TEXT = {};
    stage.querySelectorAll('.ch, .cut').forEach((a) => {
      const id = a.dataset.ch || 'cut';
      CHAPTER_TEXT[id] = { jp: a.querySelector('.mark__jp').textContent, en: a.querySelector('.mark__en').textContent };
    });

    // frames: clip index ranges
    const CLIPS = {};
    S.clips.forEach((c) => { CLIPS[c.id] = { from: c.from, to: c.to }; });
    const CLIP_IDS = S.clips.map((c) => c.id);
    const F = S.frames;
    const rgb = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    F.forEach((f) => { f.dd = f.d.map((row) => row.map(rgb)); f.mm = f.m.map((row) => row.map(rgb)); });
    const STILL = {};
    for (const [k, v] of Object.entries(M.stills)) STILL[k] = { L: v.L, zn: v.zn, zg: v.zg, dd: v.d.map((r) => r.map(rgb)), mm: v.m.map((r) => r.map(rgb)) };

    stage.style.setProperty('--units', STORY.length);
    story.style.setProperty('--units', STORY.length);
    story.style.setProperty('--unit-h', `${UNIT_H * 100}svh`);

    /* -------------------------------------------------------------- geometry */
    let G = null;
    function geometry() {
      const W = stage.clientWidth, H = stage.clientHeight;
      const band = mqBand.matches;
      const set = mqPhone.matches ? 'm' : 'd';
      const navH = parseFloat(getComputedStyle(html).getPropertyValue('--nav-h')) || 64;
      const crop = set === 'm' ? S.crop.m : [0, 0, 1, 1];
      let box, Fr, fs;
      if (!band) {
        box = { x: 0, y: 0, w: W, h: H };
        let s = Math.max(W / 16, H / 9);
        s = Math.min(s, H / (9 * (POT.y1 - POT.y0)));        // never crop the pot vertically (ultra-wide)
        const fw = 16 * s, fh = 9 * s;
        const fy = clamp((H - fh) * 0.5, Math.max(H - fh, -POT.y0 * fh), Math.min(0, H - POT.y1 * fh));
        Fr = { x: (W - fw) * 0.75, y: fy, w: fw, h: fh };
        fs = fh * 0.158;
      } else {
        fs = clamp(W * 0.122, 34, 78);
        const bw = W;
        const bh = Math.round(Math.min(set === 'm' ? W : W * 0.62, H * (set === 'm' ? 0.43 : 0.5)));
        const by = Math.round(navH + 10 + 2.54 * fs - LIP.y * bh);   // headline: two lines above the band, the third meets the lip
        box = { x: 0, y: Math.max(navH + 8, by), w: bw, h: bh };
        const s = Math.max(bw / (crop[2] * 16), bh / (crop[3] * 9));
        const fw = 16 * s, fh = 9 * s;
        const cw = crop[2] * fw, chh = crop[3] * fh;
        const cx = (bw - cw) * (set === 'm' ? 0.16 : 0.72);
        const cy = (bh - chh) * 0.5;
        Fr = { x: cx - crop[0] * fw, y: cy - crop[1] * fh, w: fw, h: fh };
      }
      const C = set === 'm'
        ? { x: Fr.x + crop[0] * Fr.w, y: Fr.y + crop[1] * Fr.h, w: crop[2] * Fr.w, h: crop[3] * Fr.h }
        : { ...Fr };
      return { W, H, band, set, navH, box, F: Fr, C, fs, crop };
    }

    function applyGeometry() {
      G = geometry();
      const { box, F: Fr, C, band } = G;
      const st = stage.style;
      const px = (v) => `${Math.round(v * 100) / 100}px`;
      st.setProperty('--bx', px(box.x)); st.setProperty('--by', px(box.y)); st.setProperty('--bw', px(box.w)); st.setProperty('--bh', px(box.h));
      st.setProperty('--fx', px(Fr.x)); st.setProperty('--fy', px(Fr.y)); st.setProperty('--fw', px(Fr.w)); st.setProperty('--fh', px(Fr.h));
      st.setProperty('--cx', px(C.x)); st.setProperty('--cy', px(C.y)); st.setProperty('--cw', px(C.w)); st.setProperty('--ch', px(C.h));
      st.setProperty('--below', px(box.y + box.h));
      html.classList.toggle('is-band', band);
      // full callouts (name, measure, note) need the room of a wide stage; otherwise name + measure
      html.classList.toggle('is-compact-labels', band || G.W / G.H < 1.5);
      placeLabels(band ? 'band' : 'wide');
      // feather the band's top and bottom into the edge colours (none on the full-bleed stage)
      if (band) {
        const ft = box.h * 0.1, fb = box.h * 0.06;
        const fade = (top) => `linear-gradient(to bottom, transparent ${px(top)}, #000 ${px(top + ft)}, #000 ${px(top + box.h - fb)}, transparent ${px(top + box.h)})`;
        st.setProperty('--feather', fade(-Fr.y));
        st.setProperty('--feather-c', fade(-C.y));
      } else {
        st.setProperty('--feather', 'none');
        st.setProperty('--feather-c', 'none');
      }
      placeHeadline();
      player && player.resize();
      lastExt = '';
    }

    // Headline: every line ends tucked behind the pot's left contour.
    function contourX(y0, y1) {
      let x = 1;
      for (const [y, cx] of CONTOUR) if (y >= y0 && y <= y1) x = Math.min(x, cx);
      return x === 1 ? CONTOUR[0][1] : x;
    }
    function placeHeadline() {
      const { box, F: Fr, band } = G;
      let fs = G.fs;
      const gutter = clamp(G.W * 0.046, 20, 76);
      for (let pass = 0; pass < 3; pass += 1) {
        const lefts = layoutLines(fs);
        const worst = Math.min(...lefts);
        if (worst >= gutter - 0.5) break;
        // shrink so the longest line starts on the gutter (its right end moves with the size, so iterate)
        const i = lefts.indexOf(worst);
        const w = els.lines[i].offsetWidth;
        fs *= Math.max(0.6, (w - (gutter - worst)) / w);
      }
    }
    function layoutLines(fs) {
      const { box, F: Fr, band } = G;
      els.title.style.setProperty('--h1-size', `${fs}px`);
      const X = (fx) => box.x + Fr.x + fx * Fr.w;
      const Y = (fy) => box.y + Fr.y + fy * Fr.h;
      const set = (i, top, right) => {
        els.title.style.setProperty(`--l${i}-y`, `${Math.round(top)}px`);
        els.title.style.setProperty(`--l${i}-r`, `${Math.round(right)}px`);
      };
      if (!band) {
        let top = 0.14;                                   // frame fraction; pitch .93 em
        for (let i = 1; i <= 3; i += 1) {
          const capTop = top + (0.2 * fs) / Fr.h, capBot = top + (0.86 * fs) / Fr.h;
          set(i, Y(top), X(contourX(capTop, capBot)) + 0.27 * fs);
          top += (0.93 * fs) / Fr.h;
        }
      } else {
        const lipTop = Y(LIP.y);
        const t3 = lipTop - 0.64 * fs;
        const right = X(LIP.x) + 0.32 * fs;
        set(3, t3, right); set(2, t3 - 0.95 * fs, right); set(1, t3 - 1.9 * fs, right);
      }
      // left edge of every line at this size (white-space: nowrap, so offsetWidth is the text)
      return els.lines.map((el, i) => parseFloat(els.title.style.getPropertyValue(`--l${i + 1}-r`)) - el.offsetWidth);
    }

    /* -------------------------------------------------------------- frame player */
    let player = null;
    let lastExt = '';
    function createPlayer() {
      const canvas = els.canvas;
      const ctx = canvas.getContext('2d', { alpha: false });
      const N = S.count;
      const enabled = new Set();
      let set = null, imgs = [], ready = new Uint8Array(N), queue = [], inflight = 0, gen = 0;
      let want = { clip: CLIP_IDS[0], a: 0, b: 0, w: 0 }, drawnKey = '', dirty = true, raf = 0;
      const exact = { ok: false };
      const url = (i) => `frames/${set}/${String(i + 1).padStart(4, '0')}.webp`;
      const ci = (id) => CLIP_IDS.indexOf(id);

      function use(s) {
        if (s === set) return;
        set = s; gen += 1;
        imgs = new Array(N); ready = new Uint8Array(N); inflight = 0; drawnKey = ''; dirty = true;
        requeue();
      }
      function allow(id) { if (!enabled.has(id)) { enabled.add(id); requeue(); } }
      // A clip loads once its chapter approaches (render() allows it ~1.2 units ahead): endpoints
      // first, then its other frames, nearest clip first, coarse to fine. Up front only C0 loads.
      function requeue() {
        if (!set) return;
        const out = []; const seen = new Uint8Array(N);
        const add = (i) => { if (!seen[i]) { seen[i] = 1; if (!imgs[i]) out.push(i); } };
        const cur = ci(want.clip);
        for (const i of [want.a, want.b]) if (enabled.has(F[i].c)) add(i);
        for (const id of CLIP_IDS) if (enabled.has(id)) { add(CLIPS[id].from); add(CLIPS[id].to); }
        const order = [...enabled].sort((x, y) => Math.abs(ci(x) - cur) - Math.abs(ci(y) - cur) || ci(x) - ci(y));
        for (const id of order) {
          const { from, to } = CLIPS[id];
          for (let step = 8; step >= 1; step >>= 1) for (let i = from; i <= to; i += step) add(i);
        }
        queue = out;
        pump();
      }
      function pump() {
        while (inflight < 6 && queue.length) {
          const i = queue.shift();
          if (!imgs[i]) load(i);
        }
      }
      function load(i) {
        const g = gen;
        const img = new Image();
        img.decoding = 'async';
        imgs[i] = img;
        inflight += 1;
        img.src = url(i);
        img.decode().then(() => {
          if (g !== gen) return;
          inflight -= 1; ready[i] = 1;
          const near = F[i].c === want.clip && (i === want.a || i === want.b || !exact.ok);
          if (near) schedule();
          pump();
        }, () => {
          if (g !== gen) return;
          inflight -= 1; pump();
        });
      }
      function nearestIn(id, i) {
        const { from, to } = CLIPS[id];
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
        if (!canvas.width) return;
        const { clip, a, b, w } = want;
        const A = nearestIn(clip, a);
        if (A < 0) { exact.ok = false; return; }
        const blend = A === a && w > 0.004 && ready[b] ? Math.round(w * 96) / 96 : 0;
        const key = `${A}:${blend ? b : -1}:${blend}`;
        exact.ok = A === a && (w <= 0.004 || !!ready[b]);
        if (key === drawnKey && !dirty) { readyCheck(); return; }
        ctx.globalAlpha = 1;
        ctx.drawImage(imgs[A], 0, 0, canvas.width, canvas.height);
        if (blend) { ctx.globalAlpha = blend; ctx.drawImage(imgs[b], 0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
        drawnKey = key; dirty = false;
        stage.classList.add('has-frame');
        html.dataset.frame = String(A + 1);
        readyCheck();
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
      function resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        let w = Math.round(G.C.w * dpr), h = Math.round(G.C.h * dpr);
        if (w > 2560) { h = Math.round(h * 2560 / w); w = 2560; }
        if (w !== canvas.width || h !== canvas.height) {
          canvas.width = w; canvas.height = h;
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        }
        dirty = true; draw();
      }
      return { use, allow, seek, resize, exact, get set() { return set; } };
    }

    /* -------------------------------------------------------------- per-unit state */
    const clipAt = (u) => {
      for (const id of CLIP_IDS) { const [a, b] = STORY.clips[id]; if (u <= b) return { id, q: clamp((u - a) / (b - a), 0, 1) }; }
      return { id: CLIP_IDS[CLIP_IDS.length - 1], q: 1 };
    };
    function framePos(id, qq) {
      const { from, to } = CLIPS[id];
      let lo = from, hi = to;
      if (qq <= F[from].u) return { a: from, b: from, w: 0 };
      if (qq >= F[to].u) return { a: to, b: to, w: 0 };
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (F[mid].u <= qq) lo = mid; else hi = mid; }
      return { a: lo, b: hi, w: (qq - F[lo].u) / (F[hi].u - F[lo].u) };
    }
    // what is on top at unit u: 'plate' | 'canvas' (C0) | 'k1' | 'canvas' (C1-C4) | 'k5' | 'k6'
    const topLayer = (u) => (u < 0.92 ? 'plate' : u < 2.48 ? 'canvas' : u < 2.97 ? 'k1' : u < 9.37 ? 'canvas' : u < 10.1 ? 'k5' : 'k6');   // for colours only
    const chapterAt = (u) => { let c = STORY.chapters[0][0]; for (const [id, from] of STORY.chapters) if (u >= from) c = id; return c; };

    function gaugeAt(u) {
      const c3 = STORY.clips.C3, c4 = STORY.clips.C4;
      const q3 = (u - c3[0]) / (c3[1] - c3[0]), q4 = (u - c4[0]) / (c4[1] - c4[0]);
      if (q3 < 0.08) return { t: 9, note: q3 < 0 ? 'kiln cold since October' : 'loading seventy pots' };
      if (q3 < 0.58) { const k = (q3 - 0.08) / 0.5; return { t: lerp(9, 1050, k * k * (1.6 - 0.6 * k)), note: `hour ${Math.round(lerp(1, 40, k))} of 62` }; }
      if (q3 <= 1 && q4 < 0) { const k = (q3 - 0.58) / 0.42; return { t: lerp(1050, 1280, k), note: `hour ${Math.round(lerp(40, 62, k))}, dampers closed` }; }
      if (q4 < 0.3) { const k = q4 / 0.3; return { t: lerp(1280, 1236, k), note: 'cone 10 down, door bricked up' }; }
      if (q4 < 0.88) { const k = (q4 - 0.3) / 0.58; return { t: lerp(1236, 90, 1 - (1 - k) * (1 - k)), note: `day ${Math.min(4, 1 + Math.floor(k * 4))} of cooling` }; }
      return { t: lerp(90, 38, clamp((q4 - 0.88) / 0.12, 0, 1)), note: 'door down, fifth morning' };
    }

    let navTone = 'light', gaugeTone = 'light', lastChapter = '', lastNum = '', lastNote = '', lastMeta = '';
    // relative luminance (WCAG) of an sRGB triple 0-255
    const relLum = (c) => { const l = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
    // ink flips where both inks have the same contrast (Y ~ .19), with a little hysteresis
    const flip = (cur, Y) => (cur === 'light' && Y < 0.165 ? 'dark' : cur === 'dark' && Y > 0.215 ? 'light' : cur);
    const mix = (A, B, w) => A.map((row, r) => row.map((c, j) => c.map((v, k) => v + (B[r][j][k] - v) * w)));
    const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

    function render(u) {
      const { id, q: qq } = clipAt(u);
      const fp = framePos(id, qq);
      // lazy-load: the clip on screen and the next one
      const k = CLIP_IDS.indexOf(clipAt(u + 1.2).id);
      for (let i = 0; i <= k; i += 1) player.allow(CLIP_IDS[i]);
      const k2 = STORY.blend[id];
      const wb = k2 >= 1 ? fp.w : sstep(0.5 - k2 / 2, 0.5 + k2 / 2, fp.w);
      player.seek(id, fp.a, fp.b, wb);
      // which stills may load: K1 once the hero is scrolled, K5 and K6 only from the kiln on
      if (u > 0.4) els.k1Fig.classList.add('is-near');
      if (u > 5.7) { els.k5.classList.add('is-near'); els.k6.classList.add('is-near'); }

      // colours + tone from whatever is on top
      const layer = topLayer(u);
      const setKey = G.set === 'm' ? 'mm' : 'dd';
      let strips, L, zn, zg;                                     // zn/zg: luminance under the nav / the gauge
      if (layer === 'canvas') {
        const A = F[fp.a], B = F[fp.b];
        strips = mix(A[setKey], B[setKey], fp.w); L = lerp(A.L, B.L, fp.w);
        zn = lerp(A.zn[0], B.zn[0], fp.w); zg = lerp(A.zg[0], B.zg[0], fp.w);
      } else {
        const s = STILL[layer === 'plate' ? 'plate' : layer];
        strips = s[setKey]; L = s.L; zn = s.zn[0]; zg = s.zg[0];
      }
      els.scrim.style.opacity = G.band ? 0 : String(sstep(0.62, 0.36, L));
      // each ink follows the colour it actually sits on: the nav (and, on phones, the gauge)
      // the top of the picture or the zone above the band; the desktop gauge the floor, bottom right
      const z = applyExt(strips, L);
      navTone = flip(navTone, G.band ? z.top : zn);
      gaugeTone = flip(gaugeTone, G.band ? z.top : zg);
      if (html.dataset.tone !== navTone) html.dataset.tone = navTone;
      if (stage.dataset.gtone !== gaugeTone) stage.dataset.gtone = gaugeTone;

      // gauge + rail
      const ch = chapterAt(u);
      if (ch !== lastChapter) {
        lastChapter = ch;
        const t = CHAPTER_TEXT[ch];
        if (t) { els.gaugeJp.textContent = t.jp; els.gaugeEn.textContent = t.en; }
        els.railLinks.forEach((a) => a.classList.toggle('is-on', a.dataset.go === ch));
      }
      const gg = gaugeAt(u);
      const num = Math.round(gg.t).toLocaleString('en-US');
      if (num !== lastNum) { els.gaugeNum.textContent = num; lastNum = num; }
      if (gg.note !== lastNote) { els.gaugeNote.textContent = gg.note; lastNote = gg.note; }

      if (DEBUG) { html.dataset.u = u.toFixed(3); }
      readyCheck();
    }

    // Edge colours: the band's (or the stage's) top and bottom rows, so the feathered
    // edges melt into exactly the colours they fade from.
    function applyExt(strips, L) {
      const { box, F: Fr, set, crop } = G;
      const n = strips[0].length;
      const sx = (j) => {                                       // sample j's centre on screen, 0-1 of the box
        const fx = set === 'm' ? crop[0] + ((j + 0.5) / n) * crop[2] : (j + 0.5) / n;
        return (Fr.x + fx * Fr.w) / box.w;
      };
      const grad = (row) => `linear-gradient(90deg, ${row.map((c, j) => `${hex(c)} ${(sx(j) * 100).toFixed(1)}%`).join(', ')})`;
      const avgOf = (row) => row.reduce((acc, c) => acc.map((v, i) => v + c[i] / row.length), [0, 0, 0]);
      const avgWhere = (row, test) => { const r = row.filter((c, j) => test(sx(j))); return avgOf(r.length ? r : row); };
      const PAPER_RGB = [0xe5, 0xe1, 0xdd];
      const mixC = (a, b, w) => a.map((v, i) => v + (b[i] - v) * w);
      let t = grad(strips[0]), b = grad(strips[1]);
      const zones = { top: relLum(avgWhere(strips[0], (x) => x > -0.02 && x < 1.02)) };
      if (G.band) {
        // Away from the band the edge colours settle to one tone: the paper on paper frames, a shade
        // darker than the floor on the kiln, and in between a blend, so the zone always matches its band.
        const at = avgOf(strips[0]);
        const dark = 1 - sstep(0.3, 0.55, L);
        const base = mixC(avgOf(strips[1]), avgOf(strips[1]).map((v) => v * 0.62), dark);
        const ab = mixC(base, PAPER_RGB, sstep(0.62, 0.74, L));
        const yT = box.y, yB = box.h / 2;                       // band edges inside ext__t / ext__b
        t = `linear-gradient(to bottom, ${hex(at)} ${Math.max(0, yT - 64)}px, transparent ${yT}px), ${t}`;
        b = `linear-gradient(to bottom, transparent ${yB}px, ${hex(ab)} ${yB + 72}px), ${b}`;
        zones.top = relLum(at); zones.bottom = relLum(ab);
      }
      const key = t + b;
      if (key === lastExt) return zones;
      lastExt = key;
      stage.style.setProperty('--ext-t', t);
      stage.style.setProperty('--ext-b', b);
      const avg = strips[0].reduce((s, c) => s.map((v, i) => v + c[i] / n), [0, 0, 0]);
      const m = hex(avg);
      if (m !== lastMeta && els.meta) { els.meta.setAttribute('content', m); lastMeta = m; }
      return zones;
    }

    /* -------------------------------------------------------------- readiness (for screenshots) */
    let fontsOk = false;
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => {
      fontsOk = true; applyGeometry(); ScrollTrigger.refresh(); readyCheck();
      entrances(gsap);
    });
    const imgOk = (el) => { const i = el && (el.tagName === 'IMG' ? el : el.querySelector('img')); return !i || (i.complete && i.naturalWidth > 0); };
    function readyCheck() {
      if (!G || !fontsOk) return;
      const u = tl ? tl.time() : 0;
      const layer = topLayer(u);
      let ok = imgOk(els.plate) && imgOk(els.vase);
      if (u > 2.0) ok = ok && imgOk(els.k1);
      if (layer === 'canvas' || (u > 0.84 && u < 2.58) || (u > 2.9 && u < 9.47)) ok = ok && player.exact.ok;
      if (u > 9.2) ok = ok && imgOk(els.k5);
      if (u > 9.85) ok = ok && imgOk(els.k6);
      const v = ok ? '1' : '0';
      if (html.dataset.ready !== v) html.dataset.ready = v;
    }
    [els.plate, els.vase, els.k1, els.k5, els.k6].forEach((el) => {
      const i = el.tagName === 'IMG' ? el : el.querySelector('img');
      i && i.addEventListener('load', readyCheck);
    });

    /* -------------------------------------------------------------- timeline */
    player = createPlayer();
    applyGeometry();
    player.use(G.set);

    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: { trigger: story, start: 'top top', end: 'bottom bottom', scrub: true, invalidateOnRefresh: true },
      onUpdate: () => render(tl.time()),
    });
    tl.set({}, {}, STORY.length);                                   // timeline length == story length

    // hero: the type lifts away faster than the pot; the pot comes forward a little
    const vh = () => stage.clientHeight;
    tl.to(els.lines[0], { y: () => -0.34 * vh(), duration: 1 }, 0)
      .to(els.lines[1], { y: () => -0.27 * vh(), duration: 1 }, 0)
      .to(els.lines[2], { y: () => -0.2 * vh(), duration: 1 }, 0)
      .to(els.lines, { opacity: 0, duration: 0.36, stagger: 0.05, ease: 'power1.in' }, 0.22)
      .to(els.foot, { opacity: 0, y: () => -0.05 * vh(), duration: 0.3, ease: 'power1.in' }, 0.04)
      .to(els.cue, { opacity: 0, duration: 0.12 }, 0)
      // the pot comes forward a little and settles back by 0.85, so C0's first frame (the same
      // picture at scale 1) takes over without a jump
      .fromTo(els.vase, { scale: 1 }, { scale: 1.03, duration: 0.45, ease: 'sine.out' }, 0)
      .to(els.vase, { scale: 1, duration: 0.4, ease: 'sine.inOut' }, 0.45)
      .fromTo(els.plate, { scale: 1 }, { scale: 1.016, duration: 0.45, ease: 'sine.out' }, 0)
      .to(els.plate, { scale: 1, duration: 0.4, ease: 'sine.inOut' }, 0.45);

    // hero: the layers lean a few px with the mouse (pot most, type the other way), so the pot
    // reads as standing in front of the headline. Uses the `translate` property, which leaves
    // GSAP's transforms alone. Fades out with scroll so K1 can take over without a double image.
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
      const depth = [[els.vase, 7, 3], [els.plate, 2, 1], [els.title, -4, -2]];
      let tx = 0, ty = 0, cx = 0, cy = 0, lean = 0;
      const step = () => {
        lean = 0;
        const k = Math.max(0, 1 - tl.time() / 0.45);
        cx += (tx * k - cx) * 0.08; cy += (ty * k - cy) * 0.08;
        for (const [el, ax, ay] of depth) el.style.translate = `${(cx * ax).toFixed(2)}px ${(cy * ay).toFixed(2)}px`;
        if (Math.abs(tx * k - cx) > 0.002 || Math.abs(ty * k - cy) > 0.002) lean = requestAnimationFrame(step);
      };
      const kick = () => { if (!lean) lean = requestAnimationFrame(step); };
      addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1;
        kick();
      }, { passive: true });
      document.documentElement.addEventListener('pointerleave', () => { tx = ty = 0; kick(); });
      addEventListener('scroll', kick, { passive: true });
    }

    // stills: the backdrop never changes, so each picture simply fades in over the last.
    // Hero -> C0: C0's first frame is the hero picture (35.8 dB vs K5, 0 px offset), so a short
    // dissolve over the still hero hides only the change from 2720 px layers to a 720p frame.
    // C0 -> K1: the canvas (above K1) dissolves away over the K1 still, then C1 takes over as before.
    tl.fromTo(els.canvasWrap, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.12, ease: 'power1.inOut' }, 0.86)
      .set([els.plate, els.vase], { autoAlpha: 0 }, 1.0)
      .fromTo(els.k1, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01 }, 2.3)
      .to(els.canvasWrap, { autoAlpha: 0, duration: 0.16, ease: 'power1.inOut' }, 2.4)
      .fromTo(els.canvasWrap, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.1, immediateRender: false }, 2.92)
      .set(els.k1, { autoAlpha: 0 }, 3.03)
      .fromTo(els.k5, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.18, ease: 'power1.inOut' }, 9.28)
      .set(els.canvasWrap, { autoAlpha: 0 }, 9.47)
      .fromTo(els.k6, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.36, ease: 'power1.inOut' }, 9.92)
      .set(els.k5, { autoAlpha: 0 }, 10.29);

    // copy panels (opacity only: hidden panels stay readable for screen readers)
    for (const [key, [tin, tout]] of Object.entries(STORY.copy)) {
      const el = els.copy[key];
      if (!el) continue;
      tl.fromTo(el, { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: STORY.fadeIn, ease: 'power2.out' }, tin);
      if (tout !== null) tl.to(el, { opacity: 0, y: -16, duration: STORY.fadeOut, ease: 'power2.in' }, tout);
    }
    // cut: the callouts arrive one after another (opacity only)
    els.labelLines.forEach((g, i) => {
      const t = 10.32 + i * 0.07;
      tl.fromTo(g, { opacity: 0 }, { opacity: 1, duration: 0.12, ease: 'power1.out' }, t);
    });
    els.labels.forEach((el, i) => tl.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.1 }, 10.4 + i * 0.07));
    // gauge + rail
    tl.fromTo([els.gauge, els.rail], { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.15 }, 2.45)
      .to([els.gauge, els.rail], { autoAlpha: 0, duration: 0.14 }, 9.92);

    shelfRail(gsap, ScrollTrigger);

    /* -------------------------------------------------------------- smooth scroll + links */
    let lenis = null;
    if (window.Lenis && SMOOTH) {
      lenis = new window.Lenis({ lerp: 0.1, smoothWheel: true, wheelMultiplier: 0.9 });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((t) => lenis.raf(t * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    const unitToY = (u) => { const st = tl.scrollTrigger; return st.start + (st.end - st.start) * clamp(u / STORY.length, 0, 1); };
    const scrollToY = (y) => (lenis ? lenis.scrollTo(y, { duration: 1.6 }) : window.scrollTo({ top: y, behavior: 'smooth' }));
    // K5 and K6 (54 kB each on phones) are fetched a few seconds after the opening instead of only
    // when the kiln comes up, so a jump straight to the cut doesn't land on an empty stage on 3G
    const near = () => { els.k5.classList.add('is-near'); els.k6.classList.add('is-near'); };
    setTimeout(near, 6000);
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const hash = a.getAttribute('href');
      const go = a.dataset.go || (hash === '#making' ? 'clay' : hash === '#cut' ? 'cut' : null);
      let y = null, focusEl = null;
      if (go) {
        if (go === 'open' || go === 'cut') near();
        y = unitToY(STORY.go[go]);
        focusEl = go === 'cut' ? els.cutCopy.querySelector('h2') : els.copy[go] && els.copy[go].querySelector('h3');
      } else if (hash === '#main' || hash === '#top') {
        y = 0; focusEl = document.getElementById('hero-title');
      } else {
        const t = document.querySelector(hash);
        if (!t) return;
        y = t.getBoundingClientRect().top + window.scrollY;
        focusEl = t;
      }
      e.preventDefault();
      scrollToY(y);
      if (focusEl) { focusEl.setAttribute('tabindex', '-1'); focusEl.focus({ preventScroll: true }); }
    });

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
    render(tl.time());
    html.classList.add('scrub-ready');
    window.__story = { STORY, G: () => G, tl, player, lenis, render, unitToY };
  }
})();
