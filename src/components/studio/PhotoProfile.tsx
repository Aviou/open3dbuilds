"use client";
import { useEffect, useRef, useState } from "react";
import { unzipSync, strFromU8 } from "fflate";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";

type Ring = [number, number][];
type Profile = { width: number; thickness: number; outer: Ring; holes: Ring[] };
type Plan = {
  process: string;
  diameterOrKerfMm: number;
  cutLengthMm: number;
  idealCutMinutes: number;
  passCount: number;
  unreachableAreaMm2: number;
  contours: { xyMm: Ring }[];
  layout: { rows: number; columns: number; sheets: number; rotate90: boolean; utilization: number };
};
type Result = { profile: Profile; plan?: Plan; zip: Uint8Array; files: Record<string, Uint8Array> };
const action =
  "rounded-lg border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-100 disabled:opacity-50";
export function PhotoProfile({ openModel }: { openModel: (file: File) => Promise<void> }) {
  const [json, setJson] = useState(false);
  const [width, setWidth] = useState("80");
  const [thickness, setThickness] = useState("4");
  const [method, setMethod] = useState("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const pick = async (file?: File) => {
    const profile = file?.name.toLowerCase().endsWith(".json") ?? false;
    setJson(profile);
    if (file && profile) {
      setWidth("");
      setThickness("");
      try {
        if (file.size > 128 * 1024) throw Error();
        const doc = JSON.parse(await file.text());
        if (doc.schema !== "open3d/photo-profile@1") throw Error();
        setWidth(String(doc.width));
        setThickness(String(doc.thickness));
      } catch {
        setError("Select a valid profile JSON up to 128 KiB.");
      }
    }
  };
  async function solve(form: HTMLFormElement) {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const data = new FormData(form);
      const file = data.get("photo") as File;
      const headers: Record<string, string> = {
        "Content-Type": json ? "application/json" : file.type,
        "X-Width": width,
        "X-Thickness": thickness,
      };
      if (!json) headers["X-Rotate"] = String(data.get("rotate"));
      if (method !== "none") {
        headers["X-Plan"] = JSON.stringify({
          method,
          ...Object.fromEntries(
            ["diameter", "feed", "stepdown", "stockX", "stockY", "margin", "quantity"].map((k) => [
              k,
              Number(data.get(k)),
            ]),
          ),
        });
      }
      controller.current = new AbortController();
      const response = await fetch("/api/engineering/profile", {
        method: "POST",
        headers,
        body: file,
        signal: controller.current.signal,
      });
      if (!response.ok) throw Error((await response.json()).message);
      const zip = new Uint8Array(await response.arrayBuffer());
      const files = unzipSync(zip);
      setResult({
        zip,
        files,
        plan: files["plan.json"] ? JSON.parse(strFromU8(files["plan.json"])) : undefined,
        profile: JSON.parse(strFromU8(files["profile.json"])),
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const p = result?.profile;
  const plan = result?.plan;
  const padding = plan?.diameterOrKerfMm ?? 0;
  const height = p ? Math.max(...p.outer.map((point) => point[1])) : 0;
  return (
    <details className="mb-3 rounded-xl border border-slate-300 p-3 text-xs">
      <summary className="cursor-pointer font-semibold">Photo → flat part</summary>
      <p className="my-2 leading-5">
        Photograph one flat part straight from above against a plain contrasting background. Leave a margin.
        Enter its measured width after rotation and its thickness. The local Linux server traces visible
        outlines and through-holes.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void solve(e.currentTarget);
        }}
        onChange={() => {
          setResult(undefined);
          setError("");
        }}
      >
        <fieldset disabled={busy}>
          <input
            aria-label="Silhouette or profile"
            name="photo"
            className="w-full"
            required
            type="file"
            accept="image/png,image/jpeg,.json"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <div className="my-3 grid grid-cols-3 gap-2">
            <label>
              Width (mm)
              <input
                className="mt-1 w-full rounded border p-2"
                type="number"
                step="any"
                min={1}
                max={2000}
                required
                value={width}
                onChange={(e) => setWidth(e.target.value)}
              />
            </label>
            <label>
              Thickness (mm)
              <input
                className="mt-1 w-full rounded border p-2"
                type="number"
                step="any"
                min={0.1}
                max={200}
                required
                value={thickness}
                onChange={(e) => setThickness(e.target.value)}
              />
            </label>
            {!json && (
              <label>
                Clockwise (°)
                <input
                  className="mt-1 w-full rounded border p-2"
                  name="rotate"
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  required
                  defaultValue="0"
                />
              </label>
            )}
          </div>
          <label className="mb-3 block">
            Manufacturing plan
            <select
              className="ml-2 rounded border p-2"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="none">Geometry only</option>
              <option value="laser">Laser</option>
              <option value="cnc">CNC contour</option>
            </select>
          </label>
          {method !== "none" && <PlanningInputs key={method} cnc={method === "cnc"} />}
          <button className="rounded-lg bg-teal-800 px-3 py-2 font-semibold text-white">
            {busy ? "Checking solid…" : "Build flat part"}
          </button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error}
        </p>
      )}
      {result && p && (
        <div className="mt-3 space-y-3">
          <svg
            className="h-40 w-full rounded-lg bg-slate-100 p-3"
            role="img"
            aria-label="Traced profile"
            viewBox={[-padding, -padding, p.width + 2 * padding, height + 2 * padding].join(" ")}
          >
            <path
              fillRule="evenodd"
              fill="#08726d"
              d={[p.outer, ...p.holes]
                .map((ring) => "M" + ring.map(([x, y]) => x + "," + (height - y)).join(" L") + " Z")
                .join(" ")}
            />
            {plan?.contours.map(({ xyMm }, i) => (
              <polyline
                key={i}
                points={xyMm.map(([x, y]) => x + "," + (height - y)).join(" ")}
                stroke="#be560a"
                fill="none"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          <p role="status">
            {p.width} × {+height.toFixed(3)} × {p.thickness} mm · Through-holes {p.holes.length}
          </p>
          {plan && (
            <div className="space-y-1 rounded bg-amber-50 p-3">
              <strong>
                {plan.process.toUpperCase()} · {plan.layout.sheets} sheet(s) · {plan.layout.columns} ×{" "}
                {plan.layout.rows} grid {plan.layout.rotate90 ? "at 90°" : ""}
              </strong>
              <p>
                {+(plan.layout.utilization * 100).toFixed(1)}% utilization · {plan.passCount} pass(es) ·{" "}
                {+plan.cutLengthMm.toFixed(1)} mm total · {+plan.idealCutMinutes.toFixed(2)} min ideal cutting
                time
              </p>
              <p>
                Orange paths cut holes first. Estimated unreachable area {+plan.unreachableAreaMm2.toFixed(4)}{" "}
                mm² per part. Check corners, workholding and material compatibility. Excludes setup, motion
                between cuts and entry. Review only.
              </p>
            </div>
          )}
          <p>
            Verify the polygonal trace, hole sizes and orientation. Shadows and perspective can distort
            dimensions. Reload profile.json to edit the extrusion.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={action}
              onClick={() => downloadBinaryFile(result.zip, "profile.zip", "application/zip")}
            >
              Download profile ZIP
            </button>
            <button
              className={action}
              onClick={() =>
                void openModel(new File([new Uint8Array(result.files["profile.step"])], "profile.step"))
              }
            >
              Open profile STEP
            </button>
          </div>
        </div>
      )}
    </details>
  );
}

function PlanningInputs({ cnc }: { cnc: boolean }) {
  const values: [string, string, number, number, number][] = [
    ["stockX", "Sheet X (mm)", 300, 1, 10000],
    ["stockY", "Sheet Y (mm)", 200, 1, 10000],
    ["quantity", "Parts", 1, 1, 10000],
    ["margin", "Margin (mm)", 3, 0, 500],
    ["diameter", cnc ? "Cutter Ø (mm)" : "Kerf (mm)", cnc ? 2 : 0.15, 0.01, cnc ? 100 : 5],
    ["feed", "Feed (mm/min)", 600, 0.1, 100000],
  ];
  if (cnc) values.push(["stepdown", "Depth/pass max (mm)", 1, 0.01, 200]);
  return (
    <>
      <p>
        Example values for estimates. Enter your own process data. The sheet thickness equals the part
        thickness.
      </p>
      <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {values.map(([name, label, v, min, max]) => (
          <label key={name}>
            {label}
            <input
              className="mt-1 w-full rounded border p-2"
              type="number"
              step={name === "quantity" ? 1 : "any"}
              min={min}
              max={max}
              name={name}
              defaultValue={v}
              required
            />
          </label>
        ))}
      </div>
    </>
  );
}
