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
function Poster({ experiment, index }) {
  return (
    <Link
      to={`/playground/${experiment.slug}`}
      className="playground-poster"
      data-project-name={experiment.title}
      aria-label={experiment.title}
    >
      <img
        src={`${base}${experiment.poster}`}
        alt={experiment.posterAlt}
        width="1080"
        height="1080"
        loading={index > 2 ? "lazy" : "eager"}
      />
    </Link>
  );
}

export default function PlaygroundPage() {
  const isDesktop = useDesktopLayout();
  useHoverProjectTracking(isDesktop);
  const posters = EXPERIMENTS.map((experiment, index) => (
    <Poster key={experiment.slug} experiment={experiment} index={index} />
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
