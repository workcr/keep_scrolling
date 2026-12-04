import { useEffect } from "react";
import { useLoaderData, useLocation } from "react-router-dom";
import MediaCard from "../components/MediaCard";
import MediaRail from "../components/MediaRail";
import Seo from "../components/Seo";
import ShareButtons from "../components/ShareButtons";
import { SITE, projectDescription, projectTitle } from "../site";
import { useDesktopLayout } from "../useDesktopLayout";
import { slugifyProjectName } from "../utils";

export default function ProjectPage() {
  const { project } = useLoaderData();
  const location = useLocation();
  const isDesktop = useDesktopLayout();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [location.pathname]);

  const firstItem = project.gallery?.[0] || {};
  const projectName = project.project || firstItem.project || "";
  const pageUrl = `${SITE.url}/project/${slugifyProjectName(projectName)}`;
  // First still image, for Pinterest (other networks read the page's og:image).
  const firstImage = (project.gallery || []).find((item) => String(item["data-media-type"] || item.mediaType).toLowerCase() === "image");
  const shareImage = firstImage?.src
    ? /^https?:/i.test(firstImage.src)
      ? firstImage.src
      : `${SITE.url}/${encodeURI(decodeURI(String(firstImage.src).replace(/^\/+/, "")))}`
    : undefined;

  return (
    <div className="pt-16 project">
      <Seo
        title={projectTitle(projectName)}
        description={projectDescription({ ...firstItem, ...project, project: projectName })}
        path={`/project/${slugifyProjectName(projectName)}`}
      />
      {isDesktop && project.gallery ? (
        <MediaRail key={projectName}>
          {project.gallery.map((item, index) => (
            <MediaCard
              key={item.id}
              {...item}
              projectMedia
              quality="auto"
              deferVideo={String(item["data-media-type"] || item.mediaType).toLowerCase() === "video" && index > 0}
              videoLoadMargin="120px"
            />
          ))}
        </MediaRail>
      ) : null}

      <div className="px-8 lg:px-4 grid grid-cols-3 lg:grid-cols-2 lg:w-1/2 project-info-block">
        <div>Project info</div>
        <div className="space-y-12 col-span-2 lg:col-span-1">
          {/* pre-line keeps line breaks typed in the sheet (e.g. credit lists). */}
          <p style={{ whiteSpace: "pre-line" }}>{project.description}</p>
          <ShareButtons url={pageUrl} title={projectTitle(projectName)} image={shareImage} />
        </div>
      </div>

      {!isDesktop && project.gallery ? (
        <div className="px-8 space-y-4 project-mobile-stack">
          {project.gallery.map((item, index) => (
            <MediaCard
              key={item.id}
              {...item}
              projectMedia
              quality="auto"
              deferVideo={String(item["data-media-type"] || item.mediaType).toLowerCase() === "video" && index > 0}
              videoLoadMargin="120px"
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
