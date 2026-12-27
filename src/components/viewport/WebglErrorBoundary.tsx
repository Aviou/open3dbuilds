"use client";

// Resilient WebGL2 Error Boundary (`Without3D`).
// Ensures chat, parameter sliders, print checks, and STL/3MF/STEP exports continue working
// smoothly even if a browser lacks GPU acceleration or loses its WebGL2 context.

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface State {
  hasError: boolean;
  message: string;
}

export class WebglErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "WebGL2 rendering context could not be initialized.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="webgl-fallback"
          className="flex h-full w-full flex-col items-center justify-center bg-[#faf9f5] p-6 text-center"
        >
          <div className="max-w-[380px] rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <AlertTriangle className="mx-auto h-6 w-6 text-[#d97757]" />
            <h3 className="mt-2 text-[14px] font-semibold text-[#000000e6]">
              3D viewport paused (WebGL unavailable)
            </h3>
            <p className="mt-1 text-[12px] leading-relaxed text-[#00000088]">
              {this.state.message} You can still edit parameters, chat with AI, and export STL, 3MF,
              and STEP files.
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: "" })}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0b0b0b] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#222]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry 3D Viewport
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
