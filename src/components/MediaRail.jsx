import { Children, useEffect, useRef, useState } from "react";

// The desktop media rail of project pages, also used by the Playground: a
// horizontal row that scrolls, with ← → buttons below it on the right.
// Each child is wrapped in a .project-rail-item. The buttons hide when
// everything already fits. Must sit inside a .project element.
export default function MediaRail({ children }) {
  const railRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const items = Children.toArray(children);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return undefined;

    const updateScrollState = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      setCanScrollLeft(rail.scrollLeft > 2);
      setCanScrollRight(max - rail.scrollLeft > 2);
    };

    rail.addEventListener("scroll", updateScrollState, { passive: true });
    window.addEventListener("resize", updateScrollState);
    requestAnimationFrame(updateScrollState);

    return () => {
      rail.removeEventListener("scroll", updateScrollState);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [items.length]);

  function scrollRail(delta) {
    railRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  }

  return (
    <div className="project-rail-shell">
      <div className="project-rail" ref={railRef}>
        {items.map((child) => (
          <div className="project-rail-item" key={child.key}>
            {child}
          </div>
        ))}
      </div>
      <div className="project-rail-controls" aria-hidden={!canScrollLeft && !canScrollRight}>
        <button
          type="button"
          className="project-rail-arrow"
          onClick={() => scrollRail(-480)}
          disabled={!canScrollLeft}
          aria-label="Scroll media left"
        >
          ←
        </button>
        <button
          type="button"
          className="project-rail-arrow"
          onClick={() => scrollRail(480)}
          disabled={!canScrollRight}
          aria-label="Scroll media right"
        >
          →
        </button>
      </div>
    </div>
  );
}
