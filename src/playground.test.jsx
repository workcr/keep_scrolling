import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import PlaygroundExperimentPage from "./pages/PlaygroundExperimentPage";
import PlaygroundPage from "./pages/PlaygroundPage";
import { EXPERIMENTS, findExperiment } from "./playground";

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

  it("finds experiments by slug", () => {
    expect(findExperiment("liquid-glass").title).toBe("Surface Refractive Metaballs");
    expect(findExperiment("nope")).toBeNull();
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
