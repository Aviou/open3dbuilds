import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipSync } from "fflate";
import { onGrid, readDesign, type Report } from "@/lib/design/cantilever";
import { interpret, propose } from "@/lib/ai/cantilever-advice";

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
  if (
    req.headers.get("content-type") !== "application/json" ||
    !Number.isInteger(bytes) ||
    bytes < 1 ||
    bytes > 8192
  )
    return fail("Expected a design of at most 8 KiB.", 400);
  let d;
  try {
    d = readDesign(await req.json());
  } catch (e) {
    return fail(e instanceof SyntaxError ? "Malformed JSON." : String(e), 400);
  }
  const useModel = req.headers.get("x-use-model") === "1";
  const freecad = req.headers.get("x-freecad") === "1";
  if (freecad && !process.env.FREECAD_PYTHON?.startsWith("/"))
    return fail("Set FREECAD_PYTHON and FREECAD_LIB.", 400);
  if (busy) return fail("Another optimization is running.", 409);
  busy = true;
  let folder;
  try {
    folder = await mkdtemp(join(tmpdir(), "beam-"));
    const out = join(folder, "results");
    await mkdir(out);
    const input = join(folder, "input.json");
    await writeFile(input, JSON.stringify(d));
    const args = ["scripts/cantilever.py", input, out];
    const env = {
      PATH: process.env.PATH,
      HOME: folder,
      NODE_ENV: process.env.NODE_ENV,
      OPENBLAS_NUM_THREADS: "1",
      OMP_NUM_THREADS: "1",
      PYTHONNOUSERSITE: "1",
    };
    const run = { env, timeout: 180000, signal: req.signal, killSignal: "SIGKILL" as const };
    const review: { proposal?: number; review?: string; warnings: string[] } = { warnings: [] };
    if (useModel) {
      try {
        // Use exactly the same observations and prompt as the standalone benchmark.
        const modes = Math.round((d.maxThickness - d.minThickness) / d.step) < 50 ? ["--table"] : [];
        const { stdout } = await exec(
          python,
          ["scripts/model_bench.py", "--prompt-only", "--document", input, ...modes],
          run,
        );
        const t = await propose(req, d, stdout.trim());
        args.push("--suggest", String(t));
        review.proposal = t;
      } catch {
        review.warnings.push("No valid model proposal. Used the deterministic search.");
      }
    }
    await exec(python, args, run);
    const files: Record<string, Uint8Array> = {
      "input.json": await readFile(input),
      "report.json": await readFile(join(out, "report.json")),
    };
    const report: Report = JSON.parse(new TextDecoder().decode(files["report.json"]));
    if (report.status === "passed") {
      for (const name of ["design.json", "selected.step", "selected.stl", "field.json"])
        files[name] = await readFile(join(out, name));
      const design = readDesign(JSON.parse(new TextDecoder().decode(files["design.json"])));
      if (
        !report.selected ||
        report.selected.thickness !== design.thickness ||
        !onGrid(d, design.thickness) ||
        Object.keys(d).some(
          (k) => k !== "thickness" && d[k as keyof typeof d] !== design[k as keyof typeof design],
        ) ||
        report.selected.checks.length < 2 ||
        !report.selected.checks.every(
          (c) => c.passed && c.peak <= d.maxStress && c.displacement <= d.maxDeflection,
        )
      )
        return fail("Inconsistent verification result.", 500);
      if (freecad) {
        const target = join(out, "selected.FCStd");
        await exec(
          process.env.FREECAD_PYTHON!,
          ["scripts/cantilever_freecad.py", join(out, "design.json"), target],
          { ...run, env: { ...env, PYTHONPATH: process.env.FREECAD_LIB } },
        );
        files["selected.FCStd"] = await readFile(target);
      }
    }
    if (useModel) {
      try {
        review.review = await interpret(req, report);
      } catch {
        review.warnings.push("Model review unavailable. See the measured results.");
      }
      files["advice.json"] = new TextEncoder().encode(JSON.stringify(review));
    }
    return new Response(new Uint8Array(zipSync(files)), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/zip" },
    });
  } catch {
    return fail("Local solve or export failed. Check the CAD environment and design limits.", 422);
  } finally {
    busy = false;
    if (folder) await rm(folder, { recursive: true, force: true });
  }
}
