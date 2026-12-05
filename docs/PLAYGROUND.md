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
