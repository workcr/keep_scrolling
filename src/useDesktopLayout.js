import { useEffect, useState } from "react";

// Project and Playground pages: a horizontal rail at this width and up,
// a stacked column below it.
export const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

export function useDesktopLayout() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" && window.matchMedia ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches : false
  );

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const updateLayout = (event) => setIsDesktop(event.matches);

    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener("change", updateLayout);
    return () => mediaQuery.removeEventListener("change", updateLayout);
  }, []);

  return isDesktop;
}
