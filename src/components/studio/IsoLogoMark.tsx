"use client";

import React from "react";

/**
 * open3dbuilds isometric mark: a chamfered cube drawn as three shaded rhombi, so the logo
 * reads as a solid part under the same light direction as the studio viewport.
 */
export function IsoLogoMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      {/* Top face — lit */}
      <path d="M12 2.4 21 7.6 12 12.8 3 7.6Z" fill="#2563eb" />
      {/* Left face — mid shadow */}
      <path d="M3 7.6 12 12.8V22L3 16.8Z" fill="#16191d" fillOpacity="0.82" />
      {/* Right face — terracotta accent */}
      <path d="M21 7.6 12 12.8V22l9-5.2Z" fill="#d97757" />
      {/* Crisp silhouette edge */}
      <path
        d="M12 2.4 21 7.6v9.2L12 22l-9-5.2V7.6Z"
        fill="none"
        stroke="#16191d"
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}
