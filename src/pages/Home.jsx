import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLoaderData } from "react-router-dom";
import MediaCard from "../components/MediaCard";
import Seo from "../components/Seo";
import scrollItems from "../data/scroll-items.json";
import { useHoverProjectTracking } from "../hoverProject";
import { introAlreadySeen, rememberSeen } from "../homeIntro";
import { withPlaygroundItems } from "../playground";
import { SITE } from "../site";
import { slugifyProjectName } from "../utils";

const INITIAL_BATCH = 24;
const BATCH_SIZE = 8;
const MAX_BATCH = 600;
// A new card starts every ITEM_STEP_PX of scroll and grows over ITEM_GROW_PX.
// At a steady scroll that is a 0.35 s stagger and a 1.5 s grow, so about four
// cards are in motion at once, each easing out to rest.
const ITEM_STEP_PX = 469;
const ITEM_GROW_PX = Math.round((ITEM_STEP_PX * 1.5) / 0.35);
const ITEM_OVERLAP_OFFSET_PX = 0;
const SMOOTHING_FACTOR = 0.2;
const DEFAULT_MAX_WIDTH_RATIO = 0.84;
const DEFAULT_MAX_HEIGHT_RATIO = 0.84;
const BOTTOM_SAFE_MARGIN_PX = 16;
const EDGE_PADDING_RATIO = 0.05;
const PRELOAD_BEHIND_ITEMS = 8;
const PRELOAD_AHEAD_ITEMS = 6;
const VIDEO_PRELOAD_AHEAD_ITEMS = 6;
const ACTIVE_VIDEO_AHEAD_ITEMS = 1;
// Only the video one card behind the newest keeps playing. Older cards are still
// growing at the edges, but playing their videos too (up to 5 at once) cut the
// frame rate while scrolling by about a third; a held frame there is hard to see.
const ACTIVE_VIDEO_BEHIND_ITEMS = 1;
// Intro: room left under the last arrow of "Scroll ↓↓↓" at the start,
// and the smallest gap between the introduction and "Scroll".
const INTRO_BOTTOM_MARGIN_PX = 32;
const INTRO_MIN_GAP_PX = 48;
// The introduction is fully faded out after this share of the intro's scroll.
const INTRO_FADE_SHARE = 0.7;

function parseInlineStyle(input) {
  if (!input) return {};
  const normalized = String(input).replace(/^style=\\"/, "").replace(/\\"$/, "");
  const out = {};
  normalized.split(";").forEach((entry) => {
    const [k, v] = entry.split(":").map((part) => part && part.trim());
    if (!k || !v) return;
    const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    out[camel] = v;
  });
  return out;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// cubic-bezier(0, 0, 0, 1): fast start, long glide to rest. With both x control
// points at 0, x(s) = s^3 and y(s) = 3s^2 - 2s^3, so it solves in closed form.
function easeOutGlide(value) {
  const s = Math.cbrt(clamp(value, 0, 1));
  return s * s * (3 - 2 * s);
}

function parseAspectRatio(value) {
  if (!value) return undefined;
  const match = String(value).match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*([0-9]+(?:\.[0-9]+)?)/);
  if (!match) return undefined;
  const w = Number.parseFloat(match[1]);
  const h = Number.parseFloat(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return undefined;
  return w / h;
}

function parseMaxRatio(value, fallbackRatio) {
  if (value === undefined || value === null || value === "") return fallbackRatio;
  const raw = String(value).trim();
  if (!raw) return fallbackRatio;
  if (raw.endsWith("%")) {
    const percent = Number.parseFloat(raw.slice(0, -1));
    if (!Number.isFinite(percent)) return fallbackRatio;
    return clamp(percent / 100, 0, 2);
  }
  const numeric = Number.parseFloat(raw);
  if (!Number.isFinite(numeric)) return fallbackRatio;
  if (numeric > 0 && numeric <= 2) return numeric;
  if (numeric > 2 && numeric <= 100) return numeric / 100;
  return fallbackRatio;
}

function jitterFactor(seedValue) {
  const seed = Math.sin(seedValue * 12.9898) * 43758.5453;
  const fract = seed - Math.floor(seed);
  return 0.92 + fract * 0.16;
}

function buildBatch(source, start, count) {
  if (!source.length || count <= 0) return [];
  const batch = [];
  for (let i = 0; i < count; i += 1) {
    const sequenceIndex = start + i;
    batch.push({ ...source[sequenceIndex % source.length], __sequenceIndex: sequenceIndex });
  }
  return batch;
}

function mediaContainerStyle(item) {
  const style = {};
  if (item["data-aspect-ratio"]) {
    const aspect = item["data-aspect-ratio"].split(":")[1]?.trim().replace(";", "");
    if (aspect) style.aspectRatio = aspect;
  } else if (item["data-media-type"] === "video") {
    style.aspectRatio = "16 / 9";
  }
  return { ...parseInlineStyle(item.style), ...style };
}

function projectNameForItem(item) {
  return String(item.project ?? item["data-project"] ?? "").trim();
}

export default function Home() {
  // The list of work arrives while the visitor reads the intro (homeLoader doesn't wait).
  const { items: itemsPromise } = useLoaderData();
  const [loadedItems, setLoadedItems] = useState(null);
  useEffect(() => {
    let current = true;
    Promise.resolve(itemsPromise).then((list) => {
      if (current) setLoadedItems(list || []);
    });
    return () => {
      current = false;
    };
  }, [itemsPromise]);
  const sourceItems = useMemo(() => {
    if (!loadedItems) return [];
    const sheetItems = (loadedItems.length ? loadedItems : scrollItems).filter((item) =>
      String(item.class || "").includes("scroll-item")
    );
    return withPlaygroundItems(sheetItems, import.meta.env.BASE_URL);
  }, [loadedItems]);

  const [visibleCount, setVisibleCount] = useState(INITIAL_BATCH);
  const [smoothedScroll, setSmoothedScroll] = useState(0);
  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 0,
    height: typeof window !== "undefined" ? window.innerHeight : 0
  }));
  const scrollerRef = useRef(null);
  // First visit: the introduction opens the page and fades out as the visitor
  // scrolls. Decided once per visit of the page.
  const [introOn] = useState(() => typeof window !== "undefined" && !introAlreadySeen());
  // How far the page scrolls before "Scroll ↓↓↓" is centred and
  // "keep scRolling" sits at the bottom; the work starts after that.
  const [introOffset, setIntroOffset] = useState(0);
  const introTextRef = useRef(null);
  const promptBodyRef = useRef(null);
  const measuredSizeRef = useRef(null);
  const targetScrollRef = useRef(0);
  const currentScrollRef = useRef(0);
  const lastPaintedRef = useRef(0);

  const items = useMemo(() => buildBatch(sourceItems, 0, visibleCount), [sourceItems, visibleCount]);

  useEffect(() => {
    setVisibleCount(INITIAL_BATCH);
    if (!scrollerRef.current) return;
    scrollerRef.current.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [sourceItems]);

  useEffect(() => {
    const updateViewportSize = () => {
      const scroller = scrollerRef.current;
      if (scroller) {
        setViewportSize({ width: scroller.clientWidth, height: scroller.clientHeight });
        return;
      }
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    updateViewportSize();
    const onResize = () => updateViewportSize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;

    targetScrollRef.current = scroller.scrollTop;
    currentScrollRef.current = scroller.scrollTop;
    lastPaintedRef.current = scroller.scrollTop;
    setSmoothedScroll(scroller.scrollTop);

    const appendIfNeeded = () => {
      const threshold = scroller.clientHeight * 3;
      const nearBottom = scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight) < threshold;
      if (!nearBottom) return;
      setVisibleCount((prev) => Math.min(MAX_BATCH, prev + BATCH_SIZE));
    };

    // The smoothing loop only runs while the eased position is catching up with
    // the real scroll position. It used to run every frame for as long as the
    // page was open, burning CPU/battery while the visitor was just watching.
    let rafId = 0;
    const tick = () => {
      const current = currentScrollRef.current;
      const target = targetScrollRef.current;
      const settled = Math.abs(target - current) < 0.1;
      const next = settled ? target : current + (target - current) * SMOOTHING_FACTOR;
      currentScrollRef.current = next;

      if (settled || Math.abs(next - lastPaintedRef.current) >= 0.2) {
        if (next !== lastPaintedRef.current) {
          lastPaintedRef.current = next;
          setSmoothedScroll(next);
        }
      }

      rafId = settled ? 0 : requestAnimationFrame(tick);
    };

    const onScroll = () => {
      targetScrollRef.current = scroller.scrollTop;
      appendIfNeeded();
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // Intro: "Scroll ↓↓↓" starts low on the screen (its last arrow just
  // above the bottom edge, and never on top of the introduction) and rises to
  // its usual place, the centre; "keep scRolling" rises with it from below.
  useLayoutEffect(() => {
    if (!introOn) return undefined;
    // Phones change height as the address bar slides away while scrolling;
    // re-measuring then would make "Scroll" jump. Only a new width (rotation,
    // window resize) or a large height change counts.
    const last = measuredSizeRef.current;
    if (last && last.width === viewportSize.width && Math.abs(last.height - viewportSize.height) < 150) return undefined;
    measuredSizeRef.current = viewportSize;
    const measure = () => {
      const body = promptBodyRef.current;
      const textNode = introTextRef.current;
      const stageHeight = body?.offsetParent?.clientHeight;
      if (!body || !textNode || !stageHeight) return;
      // offsetTop ignores transforms: this is where the prompt rests.
      const restTop = body.offsetTop;
      const restBottom = restTop + body.offsetHeight;
      const toBottom = stageHeight - INTRO_BOTTOM_MARGIN_PX - restBottom;
      const clearOfText = textNode.offsetTop + textNode.offsetHeight + INTRO_MIN_GAP_PX - restTop;
      setIntroOffset(Math.max(0, Math.round(Math.max(toBottom, clearOfText))));
    };
    measure();
    document.fonts?.ready.then(measure).catch(() => {});
    return undefined;
  }, [introOn, viewportSize]);

  // Seen once the visitor has scrolled through it.
  const introScroll = introOn ? introOffset : 0;
  useEffect(() => {
    if (introOn && introOffset > 0 && smoothedScroll >= introOffset) rememberSeen();
  }, [introOn, introOffset, smoothedScroll]);

  // Which project is under the pointer, for the nav bar.
  useHoverProjectTracking();

  // The work's own scroll position, after the intro.
  const workScroll = Math.max(0, smoothedScroll - introScroll);
  const introLift = Math.max(0, introScroll - smoothedScroll);
  const introTextOpacity = introScroll ? clamp(1 - smoothedScroll / (introScroll * INTRO_FADE_SHARE), 0, 1) : 0;
  const spacerHeight = Math.max(3200, items.length * ITEM_STEP_PX + 1000) + introScroll;
  const promptOpacity = clamp(1 - workScroll / 220, 0, 1);
  const currentIndex = Math.max(0, Math.floor(workScroll / ITEM_STEP_PX));
  const stageShift = introLift ? { transform: `translate3d(0, ${introLift}px, 0)` } : undefined;

  return (
    <div className="carrousel-container home-scroll-container" ref={scrollerRef}>
      <Seo path="/" />
      {/* The introduction, for search engines and screen readers on every visit. */}
      <h1 className="visually-hidden">{SITE.intro}</h1>
      <div className="home-stage">
        {introOn && (
          // Stays in place and fades to white (the h1 above carries the text).
          <p
            ref={introTextRef}
            className="home-intro-text"
            aria-hidden="true"
            style={{
              opacity: introTextOpacity,
              visibility: introTextOpacity > 0 ? "visible" : "hidden"
            }}
          >
            {SITE.intro}
          </p>
        )}
        <div className="home-scroll-prompt" style={{ opacity: promptOpacity, ...stageShift }}>
          <div ref={promptBodyRef} className="home-scroll-prompt-body flex flex-col">
            Scroll
            <div className="flex flex-col items-center">
              <span>↓</span>
              <span>↓</span>
              <span>↓</span>
            </div>
          </div>
        </div>

        <div className="home-wordmark" style={stageShift}>
          <img src="/assets/keep%20scRolling.svg" alt="Keep scrolling" className="w-11/12" width="1882" height="245" />
        </div>

        {items.map((item) => {
          const index = item.__sequenceIndex ?? 0;
          if (index < currentIndex - PRELOAD_BEHIND_ITEMS || index > currentIndex + PRELOAD_AHEAD_ITEMS) {
            return null;
          }

          const revealStart = index * ITEM_STEP_PX + ITEM_OVERLAP_OFFSET_PX;
          const revealProgress = clamp((workScroll - revealStart) / ITEM_GROW_PX, 0, 1);
          const scale = easeOutGlide(revealProgress);

          const parsedStyle = mediaContainerStyle(item);
          const mediaType = String(item["data-media-type"] || "").toLowerCase();
          const widthFromData = Number.parseFloat(item["data-width"]);
          const heightFromData = Number.parseFloat(item["data-height"]);
          const numericAspect =
            Number.isFinite(widthFromData) &&
            Number.isFinite(heightFromData) &&
            widthFromData > 0 &&
            heightFromData > 0
              ? widthFromData / heightFromData
              : parseAspectRatio(item["data-aspect-ratio"]) ||
                parseAspectRatio(parsedStyle.aspectRatio) ||
                (mediaType === "video" ? 16 / 9 : undefined);

          const widthRatio = parseMaxRatio(
            item["data-maxWidth"] ?? parsedStyle.maxWidth,
            DEFAULT_MAX_WIDTH_RATIO
          );
          const heightRatio = parseMaxRatio(
            item["data-maxHeight"] ?? parsedStyle.maxHeight,
            DEFAULT_MAX_HEIGHT_RATIO
          );
          const rugged = jitterFactor(index + 1);
          const paddedMaxWidthPx = viewportSize.width * (1 - EDGE_PADDING_RATIO * 2);
          const paddedMaxHeightPx = viewportSize.height * (1 - EDGE_PADDING_RATIO * 2);
          const maxWidthPx = Math.min(viewportSize.width * widthRatio * rugged, paddedMaxWidthPx);
          const maxHeightPx = Math.min(
            Math.max(0, viewportSize.height * heightRatio * rugged - BOTTOM_SAFE_MARGIN_PX),
            paddedMaxHeightPx
          );
          let targetWidthPx = maxWidthPx;
          let targetHeightPx = maxHeightPx;

          if (numericAspect) {
            const widthLimitedByHeight = maxHeightPx * numericAspect;
            targetWidthPx = Math.min(maxWidthPx, widthLimitedByHeight);
            targetHeightPx = targetWidthPx / numericAspect;
          }

          const keyBase = item.id ?? item.src ?? index;
          const projectName = projectNameForItem(item);
          const projectSlug = slugifyProjectName(projectName);
          const mediaNode = (
            <MediaCard
              {...item}
              sizes="84vw"
              videoInteraction={mediaType === "video" ? "hover" : undefined}
              videoActive={
                mediaType !== "video" ||
                (index >= currentIndex - ACTIVE_VIDEO_BEHIND_ITEMS &&
                  index <= currentIndex + ACTIVE_VIDEO_AHEAD_ITEMS)
              }
              deferVideo={mediaType === "video" && index > currentIndex + VIDEO_PRELOAD_AHEAD_ITEMS}
              videoLoadStrategy="manual"
              loading={
                mediaType === "video" && index <= currentIndex + VIDEO_PRELOAD_AHEAD_ITEMS
                  ? "eager"
                  : "lazy"
              }
              quality={mediaType === "video" ? "auto" : undefined}
            />
          );

          return (
            <div key={`${keyBase}-${index}`} className="home-item-layer" style={{ zIndex: index + 1 }}>
              <div
                className="home-item-shell"
                style={{
                  width: `${targetWidthPx}px`,
                  height: `${targetHeightPx}px`,
                  transform: `translate(-50%, -50%) scale(${scale})`,
                  aspectRatio: numericAspect ? `${numericAspect}` : parsedStyle.aspectRatio
                }}
              >
                {mediaType === "text" ? (
                  <div className="home-text-card text-3xl">{item.content}</div>
                ) : item.href ? (
                  <Link
                    to={item.href}
                    className="home-item-link"
                    aria-label={`Open ${item.linkLabel}`}
                    data-project-name={item.linkLabel}
                  >
                    {mediaNode}
                  </Link>
                ) : projectSlug ? (
                  <Link
                    to={`/project/${projectSlug}`}
                    className="home-item-link"
                    aria-label={`View ${projectName} project`}
                    data-project-name={projectName}
                  >
                    {mediaNode}
                  </Link>
                ) : (
                  mediaNode
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ height: spacerHeight }} />
    </div>
  );
}
