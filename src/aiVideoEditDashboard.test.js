// AI Video Edit Dashboard (public/experiments/ai-video-edit-dashboard) opens on a sample project whose
// footage ships with the site: every clip it uses has to be there.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(__dirname, "../public/experiments/ai-video-edit-dashboard");
const project = JSON.parse(fs.readFileSync(path.join(dir, "sample/project.json"), "utf8"));

describe("AI Video Edit Dashboard sample", () => {
  it("is a AI Video Edit Dashboard project that adds up to its target", () => {
    expect(project.tool).toBe("AI Video Edit Dashboard");
    expect(project.shots.length).toBeGreaterThan(0);
    const total = project.shots.reduce((sum, shot) => sum + shot.duration, 0);
    expect(total).toBeCloseTo(project.targetSeconds, 5);
  });

  it("ships every clip and filmstrip its shots use, and keeps them light", () => {
    let bytes = 0;
    for (const shot of project.shots) {
      expect(shot.panels.length).toBeGreaterThanOrEqual(1);
      expect(shot.panels.length).toBeLessThanOrEqual(3);
      for (const panel of shot.panels) {
        const clip = project.clips[panel.clip];
        expect(clip, `${shot.id} uses ${panel.clip}`).toBeTruthy();
        expect(clip.sample).toBe(true);
      }
    }
    for (const clip of Object.values(project.clips)) {
      const file = path.join(dir, "sample/clips", clip.file);
      expect(fs.existsSync(file), clip.file).toBe(true);
      bytes += fs.statSync(file).size;
      if (!clip.image) expect(fs.existsSync(path.join(dir, "sample/strips", clip.file.replace(/\.[^.]+$/, ".jpg")))).toBe(true);
    }
    // All of it loads when the tool opens.
    expect(bytes).toBeLessThan(6 * 1024 * 1024);
  });
});
