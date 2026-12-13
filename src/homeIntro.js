// The home page's introduction (src/pages/Home.jsx) is shown once per visit.

const SEEN_KEY = "ks-intro-seen";

export function introAlreadySeen() {
  try {
    return window.sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberSeen() {
  try {
    window.sessionStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Private windows may refuse storage; the intro then shows again next time.
  }
}
