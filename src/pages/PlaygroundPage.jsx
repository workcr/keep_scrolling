import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import MediaRail from "../components/MediaRail";
import Seo from "../components/Seo";
import { useHoverProjectTracking } from "../hoverProject";
import { EXPERIMENTS, PLAYGROUND } from "../playground";
import { SITE } from "../site";
import { useDesktopLayout } from "../useDesktopLayout";

const base = import.meta.env.BASE_URL;

// Same layout as a project page: a rail of posters (stacked below the text
// on phones), then the label and description. Hovering a poster shows the
// experiment's name in the header, as on the home page and Gallery.
function usePrefersReducedMotion() {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mediaQuery = window.matchMedia(query);
    const update = (event) => setReduced(event.matches);
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);
  return reduced;
}

// A looping video over the still. The still shows while the video loads, if
// it cannot play, and for visitors who ask for reduced motion.
function PosterVideo({ src, poster }) {
  const videoRef = useRef(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Autoplay needs muted set as a property before playback starts.
    video.muted = true;
    video.play?.()?.catch?.(() => {});
  }, [src]);
  return (
    <video
      ref={videoRef}
      src={src}
      poster={poster}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}

function Poster({ experiment, index, reducedMotion }) {
  const still = `${base}${experiment.poster}`;
  return (
    <Link
      to={`/playground/${experiment.slug}`}
      className="playground-poster"
      data-project-name={experiment.title}
      aria-label={experiment.title}
    >
      <img src={still} alt={experiment.posterAlt} width="1080" height="1080" loading={index > 2 ? "lazy" : "eager"} />
      {experiment.posterVideo && !reducedMotion ? (
        <PosterVideo src={`${base}${experiment.posterVideo}`} poster={still} />
      ) : null}
    </Link>
  );
}

export default function PlaygroundPage() {
  const isDesktop = useDesktopLayout();
  const reducedMotion = usePrefersReducedMotion();
  useHoverProjectTracking(isDesktop);
  const posters = EXPERIMENTS.map((experiment, index) => (
    <Poster key={experiment.slug} experiment={experiment} index={index} reducedMotion={reducedMotion} />
  ));

  return (
    <div className="pt-16 project playground">
      <Seo title={`${PLAYGROUND.title} — ${SITE.name}`} description={PLAYGROUND.description} path="/playground/" />
      {isDesktop ? <MediaRail>{posters}</MediaRail> : null}

      <div className="px-8 lg:px-4 grid grid-cols-3 lg:grid-cols-2 lg:w-1/2 project-info-block">
        <h1 className="playground-label">Playground</h1>
        <div className="space-y-12 col-span-2 lg:col-span-1">
          <p>
            Graphics experiments you can play with. Everything runs in your browser; export what you make as an
            image or a video.
          </p>
        </div>
      </div>

      {!isDesktop ? <div className="px-8 space-y-4 project-mobile-stack">{posters}</div> : null}
    </div>
  );
}
