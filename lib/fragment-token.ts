/**
 * Token links (password reset, invitation) carry the token in the URL fragment so it never reaches
 * the server logs. The router can rewrite the address while the web app starts, so the fragment is
 * captured here, when the root layout module loads, and handed out once.
 */
let captured: string | null =
  typeof window !== "undefined" && typeof window.location !== "undefined"
    ? new URLSearchParams(window.location.hash.slice(1)).get("token")
    : null;

/** Token of this page load (captured at startup, or still in the address bar); "" when absent. */
export function takeFragmentToken(): string {
  if (typeof window === "undefined") return "";
  const current = new URLSearchParams(window.location.hash.slice(1)).get("token");
  const token = captured || current || "";
  if (token) {
    captured = token;
    // Keep the token out of the address bar, history and screenshots.
    if (current) window.history.replaceState(window.history.state, "", window.location.pathname);
  }
  return token;
}
