"use client";

// Shown when a render error would otherwise blank the whole page. The workbench session lives in
// sessionStorage and the API key in localStorage, so a reload brings the user's model back.

import React, { useEffect, useState } from "react";
import { GITHUB_ISSUES_URL } from "@/lib/links";
import { clearSavedSession, isStaleBuildError, recordCrash } from "@/lib/crash-report";

const BUTTON = { borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" } as const;

// Inline styles: `global-error` replaces the root layout, so the app stylesheet may be missing.
export function CrashScreen({ error }: { error: Error & { digest?: string } }) {
  const [details, setDetails] = useState("");
  const [copied, setCopied] = useState(false);
  const stale = isStaleBuildError(error);

  useEffect(() => {
    setDetails(recordCrash(error));
  }, [error]);

  return (
    <main
      data-testid="crash-screen"
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "#faf9f5",
        color: "#0b0b0b",
        fontFamily: "var(--font-inter), system-ui, sans-serif",
      }}
    >
      <div style={{ maxWidth: 440, textAlign: "center" }}>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>
          {stale ? "open3dbuilds was updated" : "Something went wrong"}
        </h1>
        <p style={{ fontSize: 14, lineHeight: 1.6, color: "#555", margin: "10px 0 18px" }}>
          {stale
            ? "This page is from an older version. Reload to continue."
            : "The page hit an unexpected error. Reload to continue."}{" "}
          Your model and API settings are saved in this browser. Imported meshes need to be added again.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="crash-reload-btn"
            onClick={() => window.location.reload()}
            style={{ ...BUTTON, border: 0, background: "#2563eb", color: "#fff" }}
          >
            Reload and restore
          </button>
          <button
            type="button"
            data-testid="crash-fresh-btn"
            onClick={() => {
              clearSavedSession();
              window.location.reload();
            }}
            style={{ ...BUTTON, border: "1px solid rgba(0,0,0,.15)", background: "#fff", color: "#222" }}
          >
            Start a new model
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: "#666", marginTop: 18 }}>
          If it keeps happening,{" "}
          <button
            type="button"
            data-testid="crash-copy-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(details).then(
                () => setCopied(true),
                () => undefined,
              );
            }}
            style={{ border: 0, padding: 0, background: "none", color: "#2563eb", cursor: "pointer", font: "inherit" }}
          >
            {copied ? "copied" : "copy the error details"}
          </button>{" "}
          and{" "}
          <a href={GITHUB_ISSUES_URL} target="_blank" rel="noopener noreferrer" style={{ color: "#2563eb" }}>
            report it
          </a>
          .
        </p>
      </div>
    </main>
  );
}
