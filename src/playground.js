// Playground experiments: interactive tools shown at /playground/<slug>.
// Used by the browser (src/pages/Playground*.jsx) and by the build-time SEO
// generator (seo/build-plugin.js), so keep it free of browser-only APIs.
//
// To add an experiment: put its static files in public/experiments/<slug>/
// (index.html plus everything it loads, all served from this site; see
// docs/PLAYGROUND.md) and add an entry here. The newest goes first.
export const EXPERIMENTS = [
  {
    slug: "ai-video-edit-dashboard",
    title: "AI Video Edit Dashboard",
    year: "2026",
    summary: "A storyboard for editing video with an AI agent: play the cut, change it, leave notes.",
    description:
      "A storyboard for a video edit made with an AI agent. Open the cut the agent wrote, add the footage it names and play it; reorder shots, change their length, in-points, speed, rotation and framing, split the frame into stacked panels, and write a note on anything to change. Then export the file for the agent or copy the notes into the chat. It opens on the cut of the keep-scrolling.com launch reel.",
    tags: ["Video", "Editing", "AI agents"],
    src: "experiments/ai-video-edit-dashboard/index.html",
    poster: "experiments/ai-video-edit-dashboard/poster.webp",
    shareImage: "experiments/ai-video-edit-dashboard/poster.jpg",
    posterAlt: "A contact sheet of twelve numbered shots from the keep-scrolling.com launch reel, each with its length and start time: website screens, split screens, a rotated gallery, and a portrait under liquid glass"
  },
  {
    slug: "hypnotic-scaling",
    title: "Hypnotic Scaling",
    year: "2026",
    summary: "The home page animation with your own images and videos, exported as a video.",
    description:
      "The keep-scrolling.com home page animation as a tool: your images and videos grow from the centre of the frame one after another, each over the last. Set the speed, timing, easing and length, pick a format, a background colour, image or video, or a transparent background, add a soundtrack, then export an MP4, a WebM or PNG frames that keep the transparency, or a PNG.",
    tags: ["Canvas", "Motion", "Video", "WebCodecs"],
    src: "experiments/hypnotic-scaling/index.html",
    poster: "experiments/hypnotic-scaling/poster.webp",
    posterVideo: "experiments/hypnotic-scaling/poster.mp4",
    shareImage: "experiments/hypnotic-scaling/poster.jpg",
    posterAlt: "Work from the Playground growing from the centre of a white square, one card over the last: a black and white portrait under liquid glass in front of the words Affirmation, Detectably, Mysterious, Affiliations, Goldfishes"
  },
  {
    slug: "kinetic-type",
    // Old addresses that still lead here.
    previousSlugs: ["kinetic-list"],
    title: "Kinetic Type Animation",
    year: "2026",
    summary: "Pick a kinetic type template, type any text and export it as a video.",
    description:
      "Kinetic typography templates: lines that grow into a stack and scroll away, or an endless column where each line turns in and out in 3D. Type your own text, pick a font, tune size, timing, format and colours, add your own image or video as the background, then export an MP4 or a PNG, or copy a prompt that lets an AI agent rebuild the animation in code.",
    tags: ["Canvas", "WebGL", "Typography", "Motion"],
    src: "experiments/kinetic-type/index.html",
    poster: "experiments/kinetic-type/poster.webp",
    posterVideo: "experiments/kinetic-type/poster.mp4",
    shareImage: "experiments/kinetic-type/poster.jpg",
    posterAlt: "Books of the New Testament in black italic serif on white, stacked tight from Matthew to Galatians; the poster video cuts back and forth between this template and its white-on-black turning column"
  },
  {
    slug: "liquid-glass-strokes",
    title: "Liquid Glass Strokes",
    year: "2026",
    summary: "Draw with liquid glass that swells, drips and catches the light.",
    description:
      "A drawing prototype: every line you draw becomes a tube of liquid glass. It keeps its shape while swells, droplets and light flow along it, and strokes that cross melt into each other.",
    tags: ["WebGL", "p5.js", "Shader", "Drawing"],
    src: "experiments/liquid-glass-strokes/index.html",
    poster: "experiments/liquid-glass-strokes/poster.webp",
    posterVideo: "experiments/liquid-glass-strokes/poster.mp4",
    shareImage: "experiments/liquid-glass-strokes/poster.jpg",
    posterAlt: "A looping scribble of liquid glass with a long drop hanging from it, drawn over the white serif words Liquid Stroke on black",
    feed: [
      {
        file: "experiments/liquid-glass-strokes/feed/liquid-glass-strokes-03.mp4",
        width: 1080,
        height: 1350,
        alt: "The white serif words Liquid Stroke on black, with liquid glass strokes drawn over them, dissolving away and drawn again"
      }
    ]
  },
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
    posterAlt: "Merged glass blobs refracting the white Octagrid words Affirmation, Detectably, Mysterious, Affiliations, Goldfishes on black",
    // Videos made with the tool, mixed into the home page and gallery feeds
    // and linked to it: muted MP4 loops, a few MB at most.
    feed: [
      {
        file: "experiments/liquid-glass/feed/liquid-glass-01.mp4",
        width: 864,
        height: 1080,
        alt: "Glass blobs drifting over a black sculpted head wearing orange visor goggles"
      },
      {
        file: "experiments/liquid-glass/feed/liquid-glass-03.mp4",
        width: 864,
        height: 1080,
        alt: "Glass blobs refracting a black and white portrait of a bearded man"
      },
      {
        file: "experiments/liquid-glass/feed/liquid-glass-05.mp4",
        width: 1080,
        height: 1080,
        alt: "Frosted glass blobs blurring black letters and numbers, with a red 3, on white"
      }
    ]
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

// The experiment a renamed slug now belongs to, if any.
export function findRenamedExperiment(slug) {
  return EXPERIMENTS.find((experiment) => (experiment.previousSlugs || []).includes(slug)) || null;
}

// Feed items in the shape the home page and gallery use for sheet rows, with
// `href` pointing at the experiment instead of a project page. `base` is the
// site's base path ("/" or "/staging/").
export function playgroundFeedItems(base = "/") {
  return EXPERIMENTS.flatMap((experiment) =>
    (experiment.feed || []).map((video, index) => ({
      id: `playground-${experiment.slug}-${index + 1}`,
      class: "scroll-item",
      "data-media-type": "video",
      mediaType: "video",
      src: `${base}${video.file}`,
      alt: video.alt,
      "data-width": String(video.width),
      "data-height": String(video.height),
      "data-aspect-ratio": `aspect-ratio: ${video.width} / ${video.height};`,
      href: `/playground/${experiment.slug}`,
      linkLabel: experiment.title
    }))
  );
}

// Spread the experiment videos through a feed at fixed, evenly spaced
// positions (the same on every visit), never first.
export function withPlaygroundItems(items, base = "/") {
  const extras = playgroundFeedItems(base);
  if (!items.length || !extras.length) return items;
  const result = [...items];
  const spacing = items.length / extras.length;
  for (let index = extras.length - 1; index >= 0; index -= 1) {
    const position = Math.max(1, Math.round(spacing * (index + 0.5)));
    result.splice(Math.min(position, items.length), 0, extras[index]);
  }
  return result;
}
