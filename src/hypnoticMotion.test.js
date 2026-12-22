// Hypnotic Scaling (public/experiments/hypnotic-scaling/motion.js) reproduces the
// home page's card motion. These tests tie its defaults to Home.jsx, so a change
// to one without the other fails here.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// motion.js is a classic browser script; run it the way the page does.
const sandbox = {};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../public/experiments/hypnotic-scaling/motion.js"), "utf8"), { window: sandbox, Math });
const M = sandbox.HypnoticMotion;
const home = fs.readFileSync(path.resolve(__dirname, "pages/Home.jsx"), "utf8");
const constant = (name) => {
  const match = home.match(new RegExp(`const ${name} = ([^;]+);`));
  expect(match, `${name} in Home.jsx`).not.toBeNull();
  return match[1];
};

describe("Hypnotic Scaling motion", () => {
  it("uses the home page's timing, sizes and margins", () => {
    const step = Number(constant("ITEM_STEP_PX"));
    // ITEM_GROW_PX = Math.round((ITEM_STEP_PX * 1.5) / 0.35): grow / step = 1.5 s / 0.35 s.
    const grow = Math.round((step * M.DEFAULTS.grow) / M.DEFAULTS.stagger);
    expect(constant("ITEM_GROW_PX")).toBe("Math.round((ITEM_STEP_PX * 1.5) / 0.35)");
    expect(grow).toBe(Math.round((step * 1.5) / 0.35));
    expect(M.DEFAULTS.stagger).toBe(0.35);
    expect(M.DEFAULTS.grow).toBe(1.5);
    expect(M.DEFAULTS.size).toBe(Number(constant("DEFAULT_MAX_WIDTH_RATIO")));
    expect(M.DEFAULTS.size).toBe(Number(constant("DEFAULT_MAX_HEIGHT_RATIO")));
    expect(M.DEFAULTS.padding).toBe(Number(constant("EDGE_PADDING_RATIO")));
    // Home.jsx: 0.92 + fract * 0.16, the same as 1 - 0.08 + fract * 0.08 * 2.
    expect(home).toContain("return 0.92 + fract * 0.16;");
    for (const seed of [1, 2, 3, 17, 240]) {
      const s = Math.sin(seed * 12.9898) * 43758.5453;
      expect(M.jitter(seed, M.DEFAULTS.variation)).toBeCloseTo(0.92 + (s - Math.floor(s)) * 0.16, 12);
    }
  });

  it("eases on cubic-bezier(0, 0, 0, 1) like the home page", () => {
    expect(home).toContain("return s * s * (3 - 2 * s);");
    expect(M.easeGlide(0)).toBe(0);
    expect(M.easeGlide(1)).toBe(1);
    // On the curve: x = s^3, y = 3s^2 - 2s^3.
    for (const s of [0.1, 0.3, 0.5, 0.8]) expect(M.easeGlide(s ** 3)).toBeCloseTo(3 * s * s - 2 * s ** 3, 10);
    let previous = 0;
    for (let i = 1; i <= 100; i++) {
      const v = M.easeGlide(i / 100);
      expect(v).toBeGreaterThanOrEqual(previous);
      previous = v;
    }
  });

  const items = [{ aspect: 4 / 5 }, { aspect: 1 }, { aspect: 16 / 9 }, { aspect: 9 / 16 }, { aspect: 2.4 }];

  it("makes a seamless loop of whole passes through the list", () => {
    const o = { ...M.DEFAULTS, mode: "loop", duration: 10 };
    const { duration, cycle } = M.timing(o, items.length);
    expect(duration / cycle).toBeCloseTo(Math.round(duration / cycle), 10);
    for (const t of [0, 0.2, 1.37, 3]) {
      const a = M.cardsAt(o, items, 1080, 1350, t);
      const b = M.cardsAt(o, items, 1080, 1350, t + duration);
      const key = (c) => [c.item, ...[c.age, c.scale, c.w, c.h].map((v) => +v.toFixed(9))];
      expect(b.map(key)).toEqual(a.map(key));
    }
    // Already in motion at 0 s: earlier cards are on screen.
    expect(M.cardsAt(o, items, 1080, 1350, 0).length).toBeGreaterThan(1);
  });

  it("builds up from an empty frame", () => {
    const o = { ...M.DEFAULTS, mode: "build", duration: 4 };
    expect(M.timing(o, items.length).duration).toBe(4);
    const start = M.cardsAt(o, items, 1080, 1350, 0);
    expect(start).toHaveLength(1);
    expect(start[0].scale).toBe(0);
    const later = M.cardsAt(o, items, 1080, 1350, 1);
    expect(later.map((c) => c.k)).toEqual([0, 1, 2]);
    expect(later[0].scale).toBeGreaterThan(later[2].scale);
  });

  it("keeps every card inside the frame's margins, in its own proportions", () => {
    const o = { ...M.DEFAULTS, size: 1, variation: 0.3 };
    for (const [W, H] of [[1080, 1350], [1920, 1080], [1080, 1920]]) {
      for (const item of items) {
        for (let seed = 1; seed < 40; seed++) {
          const { w, h } = M.cardSize(W, H, item.aspect, seed, o);
          expect(w).toBeLessThanOrEqual(W * 0.9 + 1e-9);
          expect(h).toBeLessThanOrEqual(H * 0.9 + 1e-9);
          expect(w / h).toBeCloseTo(item.aspect, 10);
        }
      }
    }
  });

  it("speeds both the stagger and the grow", () => {
    const fast = M.timing({ ...M.DEFAULTS, speed: 2, mode: "build" }, 3);
    expect(fast.step).toBeCloseTo(0.175, 10);
    expect(fast.grow).toBeCloseTo(0.75, 10);
  });

  it("skips cards hidden behind a newer full-size card", () => {
    // One file: every card is the same size, so a grown card hides all the older ones.
    const o = { ...M.DEFAULTS, mode: "loop", duration: 10 };
    const cards = M.cardsAt(o, [{ aspect: 1 }], 1080, 1350, 5);
    expect(cards.filter((c) => c.progress >= 1)).toHaveLength(1);
    expect(cards.length).toBeLessThanOrEqual(Math.ceil(M.DEFAULTS.grow / M.DEFAULTS.stagger) + 1);
  });
});
