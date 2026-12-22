# Playground

`/playground` uses the project-page layout: each experiment's square poster
sits in the media rail (`src/components/MediaRail.jsx`, shared with project
pages), newest first, and hovering one shows its title in the header.
Interactive experiments live at `/playground/<slug>`. Each one is a static
page in `public/experiments/<slug>/`, shown in a full-height frame under the
site header (`src/pages/PlaygroundExperimentPage.jsx`). The frame keeps an
experiment's globals, WebGL context and timers out of the site, and unloads
them when the visitor leaves.

## Add an experiment

1. Put its files in `public/experiments/<slug>/`, with `index.html` as the entry
   point. Everything it loads must be served from this site: the production
   Content-Security-Policy (`public/.htaccess`) blocks scripts, styles and
   workers from other hosts, and inline `<script>`/`<style>`. Download
   libraries into a `vendor/` folder; use the site font with
   `url("../../assets/fonts/OctagridCR-Regular.woff")`.
2. Add a square poster (`poster.webp`, plus `poster.jpg` for share previews).
   Optionally a looping `poster.mp4` (`posterVideo`): it autoplays muted over
   the still, so keep it about 720px and under 4 MB (a test checks). Make the
   loop seamless (for example a boomerang that skips the repeated end frames)
   and use its first frame as the still, so the swap does not jump.
3. Add an entry at the top of `EXPERIMENTS` in `src/playground.js`.
4. `npm test` checks the files exist and nothing loads from another host.
   The build writes its SEO page, sitemap and llms.txt entries.

## Feed videos

An experiment's `feed` list in `src/playground.js` adds videos made with it to the home page and the unfiltered gallery, linked to the experiment. They are spread evenly through the feed, the same on every visit and never first, and do not appear in Projects or Filters. Encode them as short muted loops, at most 1080px and under 4 MB (a test checks). For example, a seamless 12-second boomerang from the first 6 seconds of a 30 fps clip:

```bash
ffmpeg -i in.mp4 -filter_complex "[0:v]trim=0:6,setpts=PTS-STARTPTS,split[f][r];[r]reverse,trim=start_frame=1:end_frame=179,setpts=PTS-STARTPTS[rv];[f][rv]concat=n=2:v=1[out]" -map "[out]" -an -c:v libx264 -preset slow -crf 24 -pix_fmt yuv420p -g 60 -movflags +faststart out.mp4
```

## Surface Refractive Metaballs (`liquid-glass`)

Copied from `workcr/Graphic-Experiments` (`experiments/liquid-glass`,
commit 0f1bc45). The shader, motion and frost code are unchanged. Changes for
the site:

- Interface restyled and regrouped (Canvas, Background, Motion, Glass,
  Export) in `tool.css`; controls work from the keyboard.
- Bug fixes: the typography background asked for "Octagrid CR", which only
  exists on computers with the font installed (others saw Times); PNG export
  crashed under p5.js 2.x.
- CSP: mp4-muxer and gif.js are vendored; uploads use object URLs;
  `boot.js` stops p5.js fetching translations from jsDelivr.

The two copies are now separate. Port fixes in either direction by hand.

## Kinetic Type Animation (`kinetic-type`)

Formerly Kinetic List (`kinetic-list`, which redirects here). Started from
`workcr/Graphic-Experiments` (`experiments/kinetic-list`). A set of kinetic
typography templates with one shared panel, no libraries of their own. Each
template in `templates/` registers itself in `window.KineticTemplates` with its
defaults, `plan()`, a deterministic `renderAt(ctx, plan, t)`, `prompt()` and a list of its
panel sections and controls (the contract is at the top of `app.js`);
`app.js` builds the panel, playback, local autosave (per template) and export.
To add a template, write `templates/<id>.js` and load it in `index.html`.

- `stack.js`, Grow & scroll: lines grow into a centred stack, then scroll
  away; the insert, glyph and scroll curves are tables measured frame by frame
  from a 30 fps reference.
- `turning-loop.js`, Turning loop: an endless column where each line turns in
  at the bottom and out at the top; a seamless loop. Ported from a CSS 3D
  version; the lines are textured quads in WebGL with the same matrices, so
  exports match it, with an affine 2D fallback without WebGL.

Shared by all templates: a background image or video the visitor uploads (a
blob: URL, never uploaded or saved; `app.js` hands templates a
`paintBackground(ctx, w, h)` to call after filling the background colour, and
a video is seeked to each frame's time on export), and "Copy prompt for your
AI agent", a brief built from the current settings plus the template's own
`prompt(o, plan)` with its motion formulas, for rebuilding the animation in
code. The defaults of the two templates share text, font, size, line height
(1.00) and tracking (0), with inverted colours; the poster video runs both on one clock at
1080 × 1080 and cuts between them mid-motion every 0.7–1.5 s (9.2 s,
the length of one Grow & scroll run).

MP4 is encoded frame by frame with WebCodecs and the vendored mp4-muxer from
`../liquid-glass/vendor/`; browsers without an H.264 encoder record WebM in
real time. `?render` hides the interface and `?s=<url-encoded JSON>` sets any
option (`template` picks the template), for offline frame capture through
`window.KINETIC.renderAt(t)`.

The Graphic-Experiments copy has only Grow & scroll and is no longer synced.

Fonts: Octagrid (Thin to Medium, from the site's `assets/fonts`), eleven
Google Fonts in `fonts/`, or an upload. The Google Fonts come with every
weight and italic they have, Latin subset, woff2 (one variable file per style
where the font is variable), and each family's `-OFL.txt` licence. The CSP
blocks fonts.googleapis.com, so they are served from here, and a file loads
only when its weight or italic is first used. To add a Google Font, save its
Latin woff2 files and OFL.txt in `fonts/` and add its faces to `LIBRARY` in
`app.js`.

## Hypnotic Scaling (`hypnotic-scaling`)

The home page animation (`src/pages/Home.jsx`) as a tool for the visitor's own
images and videos. `motion.js` holds the motion as a pure function of time,
`cardsAt(options, items, W, H, t)`: a card starts every `stagger` seconds
(0.35) and grows from the centre over `grow` seconds (1.5) on
cubic-bezier(0, 0, 0, 1), to the largest box with the media's proportions that
fits `size` of the frame (0.84) times the site's per-card jitter (±8%), at least
`padding` (5%) from the edges. Home.jsx scrolls rather than using a clock; at
its steady pace those are its numbers. `src/hypnoticMotion.test.js` reads the
constants out of Home.jsx and fails if they drift apart, so change both
together. The site's 16 px bottom margin is left out (it clears the wordmark).

- Start: a seamless loop (the default) is already in motion at 0 s and lasts a
  whole number of passes through the list, so its last frame leads into its
  first; or the clip builds up from an empty frame, like the home page.
- Each card seeds its jitter by its place in the list, so every pass repeats.
- A video can be on screen in several cards at once at different times, so
  each card borrows its own `<video>` from a per-file pool while on screen.
  A card hidden behind a newer full-size card at least as large is not drawn.
- Uploads (media, background, soundtrack) stay in the browser as blob: URLs.
  The sample cards are the other experiments' feed videos and posters; the
  first upload replaces them.
- Export: MP4 is encoded frame by frame (WebCodecs H.264 + mp4-muxer) with the
  soundtrack rendered offline (OfflineAudioContext, volume and fade-out) and
  encoded as AAC, or Opus where the browser has no AAC encoder (Chromium
  without proprietary codecs). MP4 cannot hold transparency, so a transparent
  background is filled with the colour. WebM is recorded in real time with
  MediaRecorder; VP9 keeps the alpha channel (WebCodecs refuses `alpha: "keep"`
  in Chrome). PNG frames are rendered frame by frame into a folder the visitor
  picks (File System Access) or a stored ZIP, plus `soundtrack.wav`.
- `?render` hides the interface, `?s=<url-encoded JSON>` sets options and
  `await window.HYPNOTIC.renderAt(t)` draws an exact frame. The poster is a
  5.6 s seamless loop of the samples at 1080 × 1080 rendered this way.

## AI Video Edit Dashboard (`ai-video-edit-dashboard`)

A storyboard for a video edit made with an AI agent, grown out of the board
used to plan the keep-scrolling.com launch reel. The agent writes the cut as a
AI Video Edit Dashboard file (JSON); the visitor opens it, adds the footage it names, plays
it, changes it and leaves notes, then exports the file back (or copies the
notes as Markdown). It previews the edit; it does not render it.

- The file format is described inside every export, under `fieldGuide`, so an
  agent can read and write it without these docs. Positions (`center`, `zoom`)
  are in the source clip's pixels; 2 or 3 panels stack top to bottom with
  12 px gaps. `normalize()` in `app.js` also reads the original storyboard's
  field names (`ss`, `z`, `rot`, `kb`, `still`, `dur`, `cx`/`cy`).
- Footage is matched to the project's clips by file name and stays in the
  browser (blob: URLs). Thumbnails and the framing map read a filmstrip (a
  frame every half second, at most 60) made in the browser when a video is
  added. The project, but not the footage, is saved in localStorage; after a
  reload the visitor adds the files again.
- The sample is the launch reel's approved cut (v5). Its clips in `sample/`
  are low-resolution previews (432 px on the short side, under 5 MB together)
  with pre-made filmstrips; `src/aiVideoEditDashboard.test.js` checks they all ship.
  `?sample` opens the sample even when a project is saved.
