import { Link } from "react-router-dom";
import Seo from "../components/Seo";
import { EXPERIMENTS, PLAYGROUND } from "../playground";
import { SITE } from "../site";

const base = import.meta.env.BASE_URL;

export default function PlaygroundPage() {
  return (
    <section className="playground-page">
      <Seo title={`${PLAYGROUND.title} — ${SITE.name}`} description={PLAYGROUND.description} path="/playground/" />
      <div className="playground-intro">
        <h1 className="playground-label">Playground</h1>
        <p className="playground-lede">
          Graphics experiments you can play with. Everything runs in your browser; export what you make as an image
          or a video.
        </p>
      </div>

      <ol className="playground-list">
        {EXPERIMENTS.map((experiment, index) => (
          <li key={experiment.slug}>
            <Link to={`/playground/${experiment.slug}`} className="playground-card">
              <span className="playground-card-media">
                <img
                  src={`${base}${experiment.poster}`}
                  alt={experiment.posterAlt}
                  width="1080"
                  height="1080"
                  loading={index > 1 ? "lazy" : "eager"}
                />
              </span>
              <span className="playground-card-meta">
                <span className="playground-card-index">{String(EXPERIMENTS.length - index).padStart(2, "0")}</span>
                <span className="playground-card-title">{experiment.title}</span>
                <span className="playground-card-year">{experiment.year}</span>
              </span>
              <span className="playground-card-summary">{experiment.summary}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
