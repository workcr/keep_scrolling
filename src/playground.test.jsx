import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import PlaygroundExperimentPage from "./pages/PlaygroundExperimentPage";
import PlaygroundPage from "./pages/PlaygroundPage";
import { EXPERIMENTS, findExperiment, findRenamedExperiment, playgroundFeedItems, withPlaygroundItems } from "./playground";

const publicDir = path.resolve(__dirname, "../public");

describe("playground registry", () => {
  it("has unique slugs and ships every experiment's files", () => {
    const slugs = EXPERIMENTS.map((experiment) => experiment.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const experiment of EXPERIMENTS) {
      expect(experiment.slug).toMatch(/^[a-z0-9-]+$/);
      expect(fs.existsSync(path.join(publicDir, experiment.src))).toBe(true);
      expect(fs.existsSync(path.join(publicDir, experiment.poster))).toBe(true);
      if (experiment.posterVideo) {
        const video = path.join(publicDir, experiment.posterVideo);
        expect(fs.existsSync(video)).toBe(true);
        // It autoplays on /playground: keep it light.
        expect(fs.statSync(video).size).toBeLessThan(4 * 1024 * 1024);
      }
    }
  });

  // The production Content-Security-Policy allows scripts only from this site.
  it("loads no scripts or styles from other hosts", () => {
    for (const experiment of EXPERIMENTS) {
      const html = fs.readFileSync(path.join(publicDir, experiment.src), "utf8");
      expect(html).not.toMatch(/<script[^>]+src="(https?:)?\/\//i);
      expect(html).not.toMatch(/<link[^>]+rel="(stylesheet|preload)"[^>]+href="(https?:)?\/\//i);
      expect(html).not.toMatch(/<script>(?!\s*<\/script>)|<style/i);
    }
  });

  // style-src 'self' also blocks style="" attributes in markup, including markup
  // a script writes with innerHTML; set styles through element.style instead.
  it("writes no inline style attributes", () => {
    for (const experiment of EXPERIMENTS) {
      const dir = path.dirname(path.join(publicDir, experiment.src));
      const files = fs.readdirSync(dir).filter((name) => /\.(html|js)$/.test(name));
      for (const name of files) {
        expect(fs.readFileSync(path.join(dir, name), "utf8"), `${experiment.slug}/${name}`).not.toMatch(/\sstyle=["'`$]/);
      }
    }
  });

  it("ships light feed videos with their real sizes", () => {
    for (const experiment of EXPERIMENTS) {
      for (const video of experiment.feed || []) {
        const file = path.join(publicDir, video.file);
        expect(fs.existsSync(file)).toBe(true);
        // They play in the home page and gallery feeds.
        expect(fs.statSync(file).size).toBeLessThan(4 * 1024 * 1024);
        expect(video.width).toBeGreaterThan(0);
        expect(video.height).toBeGreaterThan(0);
        expect(video.alt).toBeTruthy();
      }
    }
  });

  it("spreads feed videos through a feed, linked to their experiment", () => {
    const sheet = Array.from({ length: 50 }, (_, index) => ({ id: `scroll-item-${index}` }));
    const mixed = withPlaygroundItems(sheet, "/staging/");
    const extras = playgroundFeedItems("/staging/");
    expect(mixed).toHaveLength(sheet.length + extras.length);
    const positions = mixed.map((item, index) => (item.href ? index : -1)).filter((index) => index >= 0);
    expect(positions).toHaveLength(extras.length);
    expect(positions[0]).toBeGreaterThan(0);
    positions.slice(1).forEach((position, index) => expect(position - positions[index]).toBeGreaterThan(5));
    // Sheet order is kept around them.
    expect(mixed.filter((item) => !item.href)).toEqual(sheet);
    // Each video links to its own experiment and lives in its folder.
    for (const item of extras) {
      const slug = item.href.replace("/playground/", "");
      expect(findExperiment(slug)).not.toBeNull();
      expect(item.src.startsWith(`/staging/experiments/${slug}/feed/`)).toBe(true);
      expect(item.linkLabel).toBe(findExperiment(slug).title);
      expect(item["data-media-type"]).toBe("video");
    }
    expect(new Set(extras.map((item) => item.href))).toEqual(
      new Set(["/playground/liquid-glass-strokes", "/playground/liquid-glass"])
    );
    expect(withPlaygroundItems([], "/")).toEqual([]);
  });

  it("finds experiments by slug", () => {
    expect(findExperiment("liquid-glass").title).toBe("Surface Refractive Metaballs");
    expect(findExperiment("nope")).toBeNull();
  });

  it("sends renamed slugs to the experiment's new address", () => {
    expect(findExperiment("kinetic-list")).toBeNull();
    expect(findRenamedExperiment("kinetic-list").slug).toBe("kinetic-type");
    expect(findRenamedExperiment("liquid-glass")).toBeNull();
    const slugs = EXPERIMENTS.map((experiment) => experiment.slug);
    EXPERIMENTS.flatMap((experiment) => experiment.previousSlugs || []).forEach((old) => expect(slugs).not.toContain(old));
  });
});

describe("playground pages", () => {
  it("lists every experiment as a poster linking to its page", () => {
    render(
      <MemoryRouter>
        <PlaygroundPage />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Playground" })).toBeInTheDocument();
    for (const experiment of EXPERIMENTS) {
      const link = screen.getByRole("link", { name: experiment.title });
      expect(link).toHaveAttribute("href", `/playground/${experiment.slug}`);
      // The header shows this name while the poster is hovered.
      expect(link).toHaveAttribute("data-project-name", experiment.title);
    }
  });

  function renderExperiment(slug) {
    return render(
      <MemoryRouter initialEntries={[`/playground/${slug}`]}>
        <Routes>
          <Route path="/playground/:slug" element={<PlaygroundExperimentPage />} />
        </Routes>
      </MemoryRouter>
    );
  }

  it("embeds the experiment in a titled frame", () => {
    renderExperiment("liquid-glass");
    const frame = screen.getByTitle(/Surface Refractive Metaballs/);
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("src")).toBe("/experiments/liquid-glass/index.html");
    expect(document.title).toMatch(/^Surface Refractive Metaballs — Playground/);
  });

  it("shows the not-found page for an unknown experiment", () => {
    renderExperiment("missing");
    expect(screen.getByText("Page not found")).toBeInTheDocument();
  });
});
