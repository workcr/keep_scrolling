import { Navigate, useParams } from "react-router-dom";
import Seo from "../components/Seo";
import { findExperiment, findRenamedExperiment } from "../playground";
import { SITE } from "../site";
import NotFound from "./NotFound";

const base = import.meta.env.BASE_URL;

// The experiment runs in a same-origin iframe: its p5.js globals, WebGL
// context and timers stay out of the site, and it is unloaded on navigation.
export default function PlaygroundExperimentPage() {
  const { slug } = useParams();
  const experiment = findExperiment(slug);
  if (!experiment) {
    const renamed = findRenamedExperiment(slug);
    return renamed ? <Navigate to={`/playground/${renamed.slug}`} replace /> : <NotFound />;
  }

  return (
    <section className="playground-experiment">
      <Seo
        title={`${experiment.title} — Playground — ${SITE.name}`}
        description={experiment.description}
        path={`/playground/${experiment.slug}`}
      />
      <h1 className="visually-hidden">{experiment.title}</h1>
      <iframe
        className="playground-frame"
        src={`${base}${experiment.src}`}
        title={`${experiment.title}, interactive tool`}
        allow="fullscreen"
      />
    </section>
  );
}
