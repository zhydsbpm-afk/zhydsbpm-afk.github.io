/* Tidemark landing page — vanilla JS, no dependencies. Works from file:// */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Tell the motion layer (if running) that layout height changed, so ScrollTrigger can re-measure
  var layoutTimer;
  function layoutChanged(delay) {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(function () { document.dispatchEvent(new CustomEvent('tm:layout')); }, delay || 0);
  }
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ---------------------------------------------------------------
     1. Header: solid background once the page scrolls
  --------------------------------------------------------------- */
  var header = $('.site-header');
  function onScroll() {
    header.classList.toggle('is-scrolled', window.scrollY > 8);
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------------------------------------------------------------
     2. Mobile menu (disclosure pattern)
  --------------------------------------------------------------- */
  var toggle = $('.nav__toggle');
  var menu = $('#mobile-menu');
  var toggleLabel = $('.sr-only', toggle);
  var closeTimer;

  function openMenu() {
    clearTimeout(closeTimer);
    menu.hidden = false;
    // next frame so the transition runs
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { menu.classList.add('is-open'); });
    });
    toggle.setAttribute('aria-expanded', 'true');
    toggleLabel.textContent = 'Close menu';
    header.classList.add('is-open');
  }

  function closeMenu(returnFocus) {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    menu.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggleLabel.textContent = 'Open menu';
    header.classList.remove('is-open');
    closeTimer = setTimeout(function () { menu.hidden = true; }, reduceMotion.matches ? 0 : 300);
    if (returnFocus) toggle.focus();
  }

  toggle.addEventListener('click', function () {
    if (toggle.getAttribute('aria-expanded') === 'true') closeMenu(false);
    else openMenu();
  });

  menu.addEventListener('click', function (e) {
    if (e.target.closest('a')) closeMenu(false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') closeMenu(true);
  });

  document.addEventListener('click', function (e) {
    if (toggle.getAttribute('aria-expanded') === 'true' && !header.contains(e.target)) closeMenu(false);
  });

  window.matchMedia('(min-width: 900px)').addEventListener('change', function (mq) {
    if (mq.matches) closeMenu(false);
  });

  /* ---------------------------------------------------------------
     3. Active nav link while scrolling (scrollspy)
  --------------------------------------------------------------- */
  var navLinks = $$('.nav__links a');
  // Skipped for ?static=1: full-page captures use a page-tall viewport, which would mark a random link active
  if ('IntersectionObserver' in window && !document.documentElement.classList.contains('is-static')) {
    var sectionMap = {};
    navLinks.forEach(function (a) { sectionMap[a.getAttribute('href').slice(1)] = a; });
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var link = sectionMap[entry.target.id];
        if (!link) return;
        if (entry.isIntersecting) {
          navLinks.forEach(function (a) { a.classList.remove('is-active'); });
          link.classList.add('is-active');
        } else {
          link.classList.remove('is-active');
        }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(sectionMap).forEach(function (id) {
      var s = document.getElementById(id);
      if (s) spy.observe(s);
    });
  }

  /* ---------------------------------------------------------------
     4. Pricing: monthly / yearly toggle
  --------------------------------------------------------------- */
  var switchEl = $('.billing__switch');
  var thumb = $('.billing__thumb');
  var billingBtns = $$('.billing__opt');
  var amounts = $$('.plan__amount');
  var notes = $$('.plan__billed');
  var billingStatus = $('#billing-status');

  function placeThumb() {
    var active = $('.billing__opt[aria-pressed="true"]', switchEl);
    if (!active) return;
    switchEl.style.setProperty('--thumb-w', active.offsetWidth + 'px');
    switchEl.style.setProperty('--thumb-x', active.offsetLeft + 'px');
    switchEl.classList.add('is-ready');
  }

  function animateNumber(el, to) {
    var from = parseInt(el.textContent, 10) || 0;
    if (from === to || reduceMotion.matches) { el.textContent = to; return; }
    var start = null, dur = 450;
    function step(ts) {
      if (!start) start = ts;
      var p = Math.min((ts - start) / dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * eased);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function setBilling(period) {
    billingBtns.forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-billing') === period));
    });
    amounts.forEach(function (el) {
      animateNumber(el, parseInt(el.getAttribute('data-' + period), 10));
    });
    notes.forEach(function (el) {
      el.textContent = el.getAttribute('data-' + period + '-note');
    });
    billingStatus.textContent = period === 'yearly'
      ? 'Yearly billing selected. Prices shown per month, billed annually, saving 20%.'
      : 'Monthly billing selected.';
    placeThumb();
  }

  billingBtns.forEach(function (b) {
    b.addEventListener('click', function () { setBilling(b.getAttribute('data-billing')); });
  });

  placeThumb();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeThumb);
  window.addEventListener('resize', placeThumb);

  /* ---------------------------------------------------------------
     5. FAQ accordion (buttons + regions, arrow-key navigation)
  --------------------------------------------------------------- */
  var triggers = $$('.accordion__trigger');

  function setItem(trigger, open) {
    trigger.setAttribute('aria-expanded', String(open));
    trigger.closest('.accordion__item').classList.toggle('is-open', open);
  }

  triggers.forEach(function (trigger, i) {
    // Open the first question by default
    setItem(trigger, i === 0);

    trigger.addEventListener('click', function () {
      setItem(trigger, trigger.getAttribute('aria-expanded') !== 'true');
      layoutChanged(450);
    });

    trigger.addEventListener('keydown', function (e) {
      var idx = triggers.indexOf(trigger), next = null;
      if (e.key === 'ArrowDown') next = triggers[(idx + 1) % triggers.length];
      else if (e.key === 'ArrowUp') next = triggers[(idx - 1 + triggers.length) % triggers.length];
      else if (e.key === 'Home') next = triggers[0];
      else if (e.key === 'End') next = triggers[triggers.length - 1];
      if (next) { e.preventDefault(); next.focus(); }
    });
  });

  /* ---------------------------------------------------------------
     6. Email capture: client-side validation + success state
  --------------------------------------------------------------- */
  var form = $('#signup');
  var input = $('#email');
  var error = $('#email-error');
  var submitBtn = $('.signup__btn', form);
  var success = $('#signup-success');
  var successEmail = $('.signup-success__email');
  var resetBtn = $('#signup-reset');
  var EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;
  var touched = false;

  function validate() {
    var value = input.value.trim();
    if (!value) return 'Enter your work email to start your free trial.';
    if (!EMAIL_RE.test(value)) return 'That doesn’t look like a valid email. Try something like name@yourbrand.com.';
    return '';
  }

  function showError(msg) {
    if (msg) {
      error.textContent = msg;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'email-error email-hint');
    } else {
      error.textContent = '';
      error.hidden = true;
      input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby', 'email-hint');
    }
  }

  input.addEventListener('input', function () {
    // Once the user has tried to submit, re-validate live so the error clears as soon as it's fixed
    if (touched) showError(validate());
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    touched = true;
    var msg = validate();
    showError(msg);
    if (msg) { input.focus(); return; }

    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;
    submitBtn.setAttribute('aria-label', 'Sending…');

    // No backend: simulate a short request, then show the success state
    setTimeout(function () {
      submitBtn.classList.remove('is-loading');
      submitBtn.disabled = false;
      submitBtn.removeAttribute('aria-label');
      successEmail.textContent = input.value.trim();
      form.hidden = true;
      success.hidden = false;
      success.focus();
      layoutChanged(50);
    }, reduceMotion.matches ? 300 : 900);
  });

  resetBtn.addEventListener('click', function () {
    success.hidden = true;
    form.hidden = false;
    form.reset();
    touched = false;
    showError('');
    input.focus();
    layoutChanged(50);
  });
})();
