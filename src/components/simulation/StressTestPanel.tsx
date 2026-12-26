"use client";

// Spec 04 §3: Stress Test FDM Anisotropic FEA Control Drawer & Colormap Legend

import React from "react";
import { Activity, AlertTriangle, CheckCircle2, Layers } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { formatDeflectionMm, formatSafetyFactor, useNominalFea } from "@/lib/kernel/nominal-fea";

export function StressTestPanel() {
  const mode = useWorkbenchStore((s) => s.mode);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const stressLoadScale = useWorkbenchStore((s) => s.stressLoadScale);
  const setStressLoadScale = useWorkbenchStore((s) => s.setStressLoadScale);
  const stressExaggeration = useWorkbenchStore((s) => s.stressExaggeration);
  const setStressExaggeration = useWorkbenchStore((s) => s.setStressExaggeration);
  const stressAnimate = useWorkbenchStore((s) => s.stressAnimate);
  const setStressAnimate = useWorkbenchStore((s) => s.setStressAnimate);
  const def = assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId] : null;
  const st = def?.stressTest ?? null;

  // The one estimate the 3D hotspot callout also reads, so the panel and the model can
  // never show two different safety factors for the same part.
  const fea = useNominalFea();

  if (mode !== "stress_test") return null;

  if (!st || !fea) {
    return (
      <aside
        data-testid="stress-test-panel"
        className="o3d-drawer pointer-events-auto absolute right-2 sm:right-3 top-14 z-20 max-h-[calc(100%-148px)] md:max-h-[calc(100%-120px)] w-[min(304px,calc(100%-16px))] overflow-y-auto p-4"
      >
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#00000077]" />
          <h3 className="text-[13.5px] font-semibold text-[#000000e6]">FDM Stress Test</h3>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-[#00000088]">
          No structural load case is defined for custom or imported models yet. Stress Test requires a
          fixed clamp surface, load point, and load direction — so no PASS/FAIL rating is shown here.
        </p>
      </aside>
    );
  }

  const activeLoadN = fea.loadNewtons;
  const peakStressMpa = fea.peakStressMpa;
  const safetyFactor = fea.safetyFactor;
  const maxDeflMm = fea.maxDeflectionMm;
  const passed = safetyFactor >= st.targetSafetyFactor && maxDeflMm <= st.maxDeflectionMm;

  return (
    <aside
      data-testid="stress-test-panel"
      className="o3d-drawer pointer-events-auto absolute right-2 sm:right-3 top-14 z-20 max-h-[calc(100%-148px)] md:max-h-[calc(100%-120px)] w-[min(304px,calc(100%-16px))] overflow-y-auto p-3.5"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#257de0]" />
          <h3 className="text-[13.5px] font-semibold text-[#000000e6]">FDM Stress Test</h3>
        </div>
        <span
          className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            passed ? "bg-[#10a122]/15 text-[#006c10]" : "bg-red-100 text-red-700"
          }`}
        >
          {passed ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
          <span>{passed ? "PASS" : "CHECK"}</span>
        </span>
      </div>

      <div className="mt-1.5 text-[12px] text-[#00000088]">
        {st.title} · Part: <strong className="text-[#000000dd]">{st.partName}</strong>
      </div>
      <div className="mt-1 font-mono-num text-[10.5px] text-[#00000077]">
        Nominal cantilever · span {fea.spanMm} mm · section {fea.sectionWidthMm} ×{" "}
        {fea.sectionDepthMm} mm @ {Math.round(fea.solidity * 100)}% solid
        {fea.approximate ? " · bounding-box estimate" : ""}
      </div>

      {/* Key Metrics */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-black/8 bg-[#faf9f5] p-2.5">
          <div className="text-[10.5px] text-[#00000077]">Safety Factor (Z-layer)</div>
          <div className="mt-0.5 text-[18px] font-bold text-[#000000e6] font-mono-num">
            {formatSafetyFactor(safetyFactor)}×
          </div>
          <div className="text-[10px] text-[#00000066]">Target ≥ {st.targetSafetyFactor.toFixed(1)}×</div>
        </div>
        <div className="rounded-xl border border-black/8 bg-[#faf9f5] p-2.5">
          <div className="text-[10.5px] text-[#00000077]">Peak Deflection</div>
          <div className="mt-0.5 text-[18px] font-bold text-[#000000e6] font-mono-num">
            {formatDeflectionMm(maxDeflMm)} mm
          </div>
          <div className="text-[10px] text-[#00000066]">Limit ≤ {st.maxDeflectionMm.toFixed(1)} mm</div>
        </div>
      </div>

      {/* Perceptual 256×1 Stress Utilization Colormap Legend */}
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between text-[11px] text-[#00000088]">
          <span>Layer Stress Utilization</span>
          <span className="font-mono-num font-semibold text-[#000000dd]">
            {peakStressMpa.toFixed(2)} MPa peak
          </span>
        </div>
        <div
          className="h-2.5 w-full rounded-full"
          style={{
            background:
              "linear-gradient(90deg, #225ed6 0%, #22b8d6 22%, #30c472 45%, #f2ce30 68%, #f27626 85%, #da242c 100%)",
          }}
        />
        <div className="mt-1 flex justify-between text-[10px] text-[#00000066] font-mono-num">
          <span>0 MPa</span>
          <span>{(st.yieldZMpa / 2).toFixed(0)} MPa</span>
          <span>{st.yieldZMpa} MPa (Z-Yield)</span>
        </div>
      </div>

      {/* Interactive Load & Exaggeration Controls */}
      <div className="mt-3.5 space-y-2.5 border-t border-black/8 pt-3 text-[12px]">
        <div>
          <div className="mb-1 flex justify-between">
            <span className="text-[#000000aa]">Applied Load</span>
            <span className="font-mono-num font-semibold text-[#c83839]">{activeLoadN} N</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={4.0}
            step={0.1}
            value={stressLoadScale}
            onChange={(e) => setStressLoadScale(Number(e.target.value))}
            className="w-full accent-[#c83839]"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between">
            <span className="text-[#000000aa]">Deformation Scale</span>
            <span className="font-mono-num font-semibold text-[#257de0]">{stressExaggeration}×</span>
          </div>
          <input
            type="range"
            min={1}
            max={14}
            step={1}
            value={stressExaggeration}
            onChange={(e) => setStressExaggeration(Number(e.target.value))}
            className="w-full accent-[#257de0]"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between pt-0.5">
          <span className="text-[#000000cc]">Animate cyclic loading</span>
          <input
            type="checkbox"
            checked={stressAnimate}
            onChange={(e) => setStressAnimate(e.target.checked)}
            className="accent-[#257de0]"
          />
        </label>
      </div>

      {/* FDM Anisotropic Profile Metadata */}
      <div className="mt-3 rounded-xl bg-[#faf9f5] p-2.5 text-[11px] text-[#00000088]">
        <div className="flex items-center gap-1.5 font-semibold text-[#000000bb]">
          <Layers className="h-3.5 w-3.5" />
          Anisotropic FDM Model ({st.material})
        </div>
        <div className="mt-1 font-mono-num leading-relaxed">
          E = {st.elasticModulusMpa} MPa · XY Yield {st.yieldXYMpa} MPa · Z Interlayer {st.yieldZMpa} MPa ·{" "}
          {st.walls} walls · {st.infillPercent}% infill
        </div>
      </div>
    </aside>
  );
}
