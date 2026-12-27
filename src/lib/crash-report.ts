// Browser-only crash details. Nothing is sent anywhere: the user copies them into an issue.

export const SESSION_STORAGE_KEY = "open3dbuilds:session:v1";
export const CRASH_STORAGE_KEY = "open3dbuilds:last-crash";

/** True when the page tried to load a code chunk that a newer deployment has replaced. */
export function isStaleBuildError(error: { name?: string; message?: string }): boolean {
  return (
    error.name === "ChunkLoadError" ||
    /loading (css )?chunk [\w-]+ failed|failed to fetch dynamically imported module|failed to load chunk/i.test(
      error.message ?? "",
    )
  );
}

/** Saves the last crash in this browser and returns the text the user can copy into a report. */
export function recordCrash(error: Error & { digest?: string }): string {
  const text = [
    `Time: ${new Date().toISOString()}`,
    `Page: ${window.location.origin}${window.location.pathname}`,
    `Browser: ${navigator.userAgent}`,
    `Error: ${error.name}: ${error.message}`,
    error.digest ? `Digest: ${error.digest}` : "",
    (error.stack ?? "").slice(0, 3000),
  ]
    .filter(Boolean)
    .join("\n");
  try {
    localStorage.setItem(CRASH_STORAGE_KEY, text);
  } catch {
    // storage unavailable
  }
  return text;
}

export function clearSavedSession(): void {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // storage unavailable
  }
}
