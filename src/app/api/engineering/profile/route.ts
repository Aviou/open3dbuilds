import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipSync } from "fflate";

export const runtime = "nodejs";
const exec = promisify(execFile);
const fail = (message: string, status: number) => Response.json({ message }, { status });
let busy = false;

export async function POST(req: Request) {
  const python = process.env.ENGINEERING_PYTHON;
  const host = req.headers.get("host") || "";
  const forwarded = req.headers.get("x-forwarded-host");
  if (
    process.platform !== "linux" ||
    !python?.startsWith("/") ||
    !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    req.headers.get("origin") !== "http://" + host ||
    (forwarded && forwarded !== host)
  )
    return fail("Enable ENGINEERING_PYTHON and run on local Linux over HTTP.", 403);
  const bytes = Number(req.headers.get("content-length"));
  const type = req.headers.get("content-type");
  const json = type === "application/json";
  if (!json && type !== "image/png" && type !== "image/jpeg")
    return fail("Expected profile JSON, JPEG or PNG.", 415);
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > (json ? 128 * 1024 : 16 * 1024 ** 2))
    return fail("Use a profile up to 128 KiB or an image up to 16 MiB.", 413);
  const params: string[] = [];
  for (const [key, min, max] of [
    ["width", 1, 2000],
    ["thickness", 0.1, 200],
    ["rotate", -180, 180],
  ] as const) {
    const value = req.headers.get("x-" + key);
    if (value === null && (json || key === "rotate")) continue;
    const n = Number(value);
    if (!value?.trim() || !Number.isFinite(n) || n < min || n > max || (json && key === "rotate" && n !== 0))
      return fail("Check " + key + ".", 400);
    params.push("--" + key, String(n));
  }
  const planArgs: string[] = [];
  if (req.headers.has("x-plan")) {
    try {
      const { method, diameter, feed, stockX, stockY, stepdown, quantity, margin } = JSON.parse(
        req.headers.get("x-plan")!,
      );
      if (
        !["cnc", "laser"].includes(method) ||
        ![diameter, feed, stockX, stockY, quantity, margin].every(Number.isFinite) ||
        (method === "cnc" && !Number.isFinite(stepdown))
      )
        return fail("Check planning values.", 400);
      planArgs.push(
        "--process",
        method,
        "--diameter",
        String(diameter),
        "--feed",
        String(feed),
        "--stock",
        String(stockX),
        String(stockY),
        "--quantity",
        String(quantity),
        "--margin",
        String(margin),
      );
      if (method === "cnc") planArgs.push("--stepdown", String(stepdown));
    } catch {
      return fail("Expected plan parameters.", 400);
    }
  }
  if (busy) return fail("Another profile is being built.", 409);
  busy = true;
  let folder;
  try {
    folder = await mkdtemp(join(tmpdir(), "photo-"));
    const out = join(folder, "results");
    await mkdir(out);
    const input = join(folder, json ? "input.json" : "image");
    const buffer = new Uint8Array(await req.arrayBuffer());
    if (buffer.length !== bytes) return fail("Incomplete upload.", 400);
    await writeFile(input, buffer);
    const run = {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: process.env.NODE_ENV,
        HOME: folder,
        OPENBLAS_NUM_THREADS: "1",
        OMP_NUM_THREADS: "1",
        PYTHONNOUSERSITE: "1",
      },
      timeout: 90000,
      signal: req.signal,
      killSignal: "SIGKILL" as const,
    };
    await exec(python, ["scripts/photo_profile.py", input, out, ...params], run);
    const files: Record<string, Uint8Array> = {};
    for (const ext of ["json", "step", "stl", "svg"]) {
      const name = "profile." + ext;
      files[name] = await readFile(join(out, name));
    }
    if (planArgs.length) {
      try {
        const { stdout } = await exec(
          python,
          ["scripts/profile_plan.py", join(out, "profile.json"), ...planArgs],
          { ...run, maxBuffer: 4 * 1024 ** 2 },
        );
        files["plan.json"] = new TextEncoder().encode(stdout);
      } catch {
        return fail(
          "Check sheet size, tool width and clearance. Compensation must leave every opening intact. Choose Geometry only to inspect the profile.",
          422,
        );
      }
    }
    return new Response(new Uint8Array(zipSync(files)), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/zip" },
    });
  } catch {
    return fail(
      json
        ? "Invalid contour. Check dimensions, holes and intersections."
        : "Use a clear top view on a plain background. Keep the whole part in frame, under 8 megapixels. Check the local CAD installation.",
      422,
    );
  } finally {
    busy = false;
    if (folder) await rm(folder, { recursive: true, force: true });
  }
}
