// Playground experiments: interactive tools shown at /playground/<slug>.
// Used by the browser (src/pages/Playground*.jsx) and by the build-time SEO
// generator (seo/build-plugin.js), so keep it free of browser-only APIs.
//
// To add an experiment: put its static files in public/experiments/<slug>/
// (index.html plus everything it loads, all served from this site; see
// docs/PLAYGROUND.md) and add an entry here. The newest goes first.
export const EXPERIMENTS = [
  {
    slug: "liquid-glass",
    title: "Surface Refractive Metaballs",
    year: "2026",
    summary: "Liquid glass sliding over type, an image or a video.",
    description:
      "An interactive liquid glass tool: refractive metaballs that merge, split and drift over typography, your own image or a video. Tune motion, refraction, dispersion and frost, then export a PNG, MP4 or GIF.",
    tags: ["WebGL", "p5.js", "Shader"],
    src: "experiments/liquid-glass/index.html",
    poster: "experiments/liquid-glass/poster.webp",
    // Optional looping video shown over the poster: muted, about 720px,
    // a few MB at most (it autoplays on /playground).
    posterVideo: "experiments/liquid-glass/poster.mp4",
    // Share previews (LinkedIn and others handle JPG best).
    shareImage: "experiments/liquid-glass/poster.jpg",
    posterAlt: "Merged glass blobs refracting the white Octagrid words Affirmation, Detectably, Mysterious, Affiliations, Goldfishes on black"
  }
];

export const PLAYGROUND = {
  title: "Playground",
  description:
    "Interactive graphics experiments by Rodrigo Mendes: tools to play with in the browser, then export as images and video."
};

export function findExperiment(slug) {
  return EXPERIMENTS.find((experiment) => experiment.slug === slug) || null;
}
