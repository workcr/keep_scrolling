/* Hypnotic Scaling — the home page's card motion as a pure function of time.
 *
 * Mirrors src/pages/Home.jsx: a new card starts every `stagger` seconds at the
 * centre of the frame and grows from nothing to its full size over `grow`
 * seconds on cubic-bezier(0, 0, 0, 1). Its full size is the largest box with the
 * media's own proportions that fits `size` of the frame (times a per-card
 * jitter of ±`variation`, the site's 0.92–1.08) and stays `padding` inside the
 * edges. The site scrolls instead of using a clock; at its default pace one
 * card every 0.35 s, each growing over 1.5 s, is what this reproduces.
 *
 * No DOM here: app.js draws the cards, and src/hypnoticMotion.test.js checks
 * the numbers against Home.jsx. Keep the two in step by hand.
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    stagger: 0.35, // seconds between card starts (Home.jsx: ITEM_STEP_PX at a steady scroll)
    grow: 1.5, // seconds a card takes to reach full size (ITEM_GROW_PX)
    speed: 1, // multiplies both
    easing: 'glide',
    size: 0.84, // DEFAULT_MAX_WIDTH_RATIO / DEFAULT_MAX_HEIGHT_RATIO
    variation: 0.08, // jitterFactor: 0.92 + fract * 0.16
    padding: 0.05, // EDGE_PADDING_RATIO
    mode: 'loop', // 'loop': seamless, already in motion at 0 s; 'build': starts on an empty frame
    duration: 10,
  };

  // Cards older than this many steps are no longer drawn (most are covered long before).
  const MAX_BEHIND = 24;

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  // cubic-bezier(0, 0, 0, 1): x(s) = s^3 and y(s) = 3s^2 - 2s^3, solved in closed form.
  function easeGlide(v) {
    const s = Math.cbrt(clamp(v, 0, 1));
    return s * s * (3 - 2 * s);
  }
  // The site's earlier curve, kept as an option.
  function easeSmooth(v) {
    const x = clamp(v, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
  const EASINGS = { glide: easeGlide, smooth: easeSmooth, linear: (v) => clamp(v, 0, 1) };

  // Home.jsx jitterFactor, with the spread as a setting (0.08 gives the site's 0.92–1.08).
  function jitter(seed, variation) {
    const s = Math.sin(seed * 12.9898) * 43758.5453;
    const fract = s - Math.floor(s);
    return 1 - variation + fract * variation * 2;
  }

  // Full size of a card with this aspect (width / height) in a W × H frame.
  function cardSize(W, H, aspect, seed, o) {
    const r = jitter(seed, o.variation);
    const maxW = Math.min(W * o.size * r, W * (1 - o.padding * 2));
    const maxH = Math.min(Math.max(0, H * o.size * r), H * (1 - o.padding * 2));
    const w = Math.min(maxW, maxH * aspect);
    return { w, h: w / aspect };
  }

  // Seconds between cards, grow time and the length of the clip.
  // A seamless loop lasts a whole number of passes through the media list, so
  // the frame at its end is the frame at its start.
  function timing(o, count) {
    const speed = Math.max(0.05, o.speed || 1);
    const step = Math.max(0.02, o.stagger / speed);
    const grow = Math.max(0.02, o.grow / speed);
    const n = Math.max(1, count || 1);
    const cycle = n * step;
    const duration = o.mode === 'loop'
      ? Math.max(1, Math.round(o.duration / cycle)) * cycle
      : Math.max(0.1, o.duration);
    return { step, grow, cycle, duration };
  }

  const mod = (a, n) => ((a % n) + n) % n;

  /* The cards on screen at time t, oldest first:
   *   { k, item, age, progress, scale, w, h }
   * k is the card's place in the endless sequence (negative before 0 s in a loop),
   * item its index in the media list, age the seconds since it started,
   * w × h its full size and scale the current one (0–1).
   * `items` is a list of { aspect }. A card hidden behind a newer, full-size card
   * that is at least as wide and as tall is skipped. */
  function cardsAt(o, items, W, H, t) {
    const n = items.length;
    if (!n) return [];
    const { step, grow } = timing(o, n);
    const ease = EASINGS[o.easing] || easeGlide;
    const newest = Math.floor(t / step + 1e-9);
    const oldest = o.mode === 'loop' ? newest - MAX_BEHIND : Math.max(0, newest - MAX_BEHIND);
    const shown = [];
    const covers = []; // full-size cards drawn above the ones still to check
    for (let k = newest; k >= oldest; k--) {
      const item = mod(k, n);
      const age = t - k * step;
      const progress = clamp(age / grow, 0, 1);
      // Seeded by the card's place in the list, so every pass repeats exactly.
      const { w, h } = cardSize(W, H, items[item].aspect || 1, item + 1, o);
      if (covers.some((c) => c.w >= w - 0.5 && c.h >= h - 0.5)) continue;
      const scale = ease(progress);
      shown.push({ k, item, age, progress, scale, w, h });
      if (progress >= 1) covers.push({ w, h });
    }
    return shown.reverse();
  }

  const api = { DEFAULTS, MAX_BEHIND, easeGlide, easeSmooth, EASINGS, jitter, cardSize, timing, cardsAt };
  root.HypnoticMotion = api;
})(typeof window !== 'undefined' ? window : globalThis);
