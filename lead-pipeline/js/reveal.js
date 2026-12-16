/*
 * Optional scroll reveals (GSAP + ScrollTrigger from the jsDelivr CDN).
 * Progressive enhancement only: without JS, without the CDN, with prefers-reduced-motion,
 * or in #autorun capture mode, nothing is hidden and nothing moves.
 */
(function () {
  'use strict';
  var gsap = window.gsap;
  var ScrollTrigger = window.ScrollTrigger;
  if (!gsap || !ScrollTrigger) return;
  if (document.documentElement.classList.contains('is-capture')) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  gsap.registerPlugin(ScrollTrigger);

  gsap.utils.toArray('.reveal').forEach(function (el) {
    gsap.from(el, {
      y: 16, autoAlpha: 0, duration: 0.55, ease: 'power2.out',
      scrollTrigger: { trigger: el, start: 'top 90%', once: true }
    });
  });

  // Draw the workflow edges left to right when the diagram enters the viewport.
  var edges = gsap.utils.toArray('.flow__edges path');
  edges.forEach(function (p) {
    var len = p.getTotalLength();
    p.style.strokeDasharray = len;
    p.style.strokeDashoffset = len;
  });
  var nodes = gsap.utils.toArray('.flow__nodes > g');
  var tl = gsap.timeline({ scrollTrigger: { trigger: '.flow', start: 'top 80%', once: true } });
  // Opacity only: the <g> nodes carry translate() transforms that GSAP would overwrite with x/y.
  tl.from(nodes, { autoAlpha: 0, duration: 0.3, stagger: 0.05, ease: 'power1.out' })
    .to(edges, { strokeDashoffset: 0, duration: 0.35, stagger: 0.05, ease: 'none' }, 0.15);
})();
