import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipSync } from "fflate";

export const runtime = "nodejs";
const exec = promisify(execFile);
const fail = (message: string, status: number) => Response.json({ message }, { status });
const MiB = 1024 ** 2;
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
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
    !req.headers.get("content-type")?.startsWith("multipart/form-data;") ||
    !Number.isInteger(bytes) ||
    bytes < 1 ||
    bytes > 33 * MiB
  )
    return fail("Choose a STEP file or a batch of variants up to 32 MiB.", 413);
  if (busy) return fail("Another design study is running.", 409);
  busy = true;
  let folder;
  try {
    const form = await req.formData().catch(() => null);
    if (!form) return fail("Invalid upload.", 400);
    const inspect = form.get("action") === "inspect";
    const example = form.get("example");
    const models = form.getAll("model");
    const study = form.get("study");
    const gauges = form.getAll("gauge");
    if (
      (!inspect && form.get("action") !== "solve") ||
      gauges.length > (inspect ? 0 : 1) ||
      (example !== null && example !== "slide" && example !== "bonded") ||
      (example ? models.length !== 0 : models.length < 1 || models.length > (inspect ? 1 : 24))
    )
      return fail("Select one source and an operation.", 400);
    if (!inspect) {
      if (typeof study !== "string" || study.length > 65536)
        return fail("Supply a numeric study up to 64 KiB.", 400);
      try {
        const data = JSON.parse(study);
        if (
          data.schema !== "open3d/design-search@1" ||
          "gauge" in data !== (gauges.length === 1) ||
          !Array.isArray(data.cases) ||
          data.cases.length > 4 ||
          ("variants" in data
            ? !Array.isArray(data.variants) || !models.length || data.variants.length !== models.length
            : models.length > 1)
        )
          return fail("Invalid study or inconsistent number of STEP files.", 400);
      } catch {
        return fail("Expected a design study JSON object.", 400);
      }
    }
    folder = await mkdtemp(join(tmpdir(), "design-"));
    const out = join(folder, "results");
    await mkdir(out);
    const inputs: Record<string, string> = {};
    let total = 0;
    for (const [i, model] of [...models, ...gauges].entries()) {
      if (
        typeof model === "string" ||
        model.size > 16 * MiB ||
        (total += model.size) > 32 * MiB ||
        !/^\s*ISO-10303-21\s*;/.test(await model.slice(0, 128).text())
      )
        return fail("Expected STEP files up to 16 MiB each and 32 MiB in total.", 400);
      const data = new Uint8Array(await model.arrayBuffer());
      const name = i < models.length ? i + ".step" : "gauge.step";
      inputs[name] = digest(data);
      await writeFile(join(folder, name), data);
    }
    const args = ["scripts/design_search.py", folder, out];
    if (example) args.push("--example", example);
    if (example && gauges.length) args.push("--gauge", join(folder, "gauge.step"));
    if (inspect) args.push("--inspect");
    else {
      const path = join(folder, "study.json");
      await writeFile(path, study as string);
      args.push("--study", path);
    }
    await exec(python, args, {
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        HOME: folder,
        OPENBLAS_NUM_THREADS: "1",
        OMP_NUM_THREADS: "1",
        PYTHONNOUSERSITE: "1",
      },
      timeout: 360000,
      signal: req.signal,
      killSignal: "SIGKILL",
    });
    if (inspect) {
      const raw = await readFile(join(out, "inspection.json"), "utf8");
      return new Response(raw, {
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    const report = JSON.parse(await readFile(join(out, "report.json"), "utf8"));
    const names = ["study.json", "report.json", "manifest.json"];
    if (example) names.push("original.step");
    if (report.selected) {
      names.push("selected.json", "selected.step", "selected.stl");
      const count = JSON.parse(await readFile(join(out, "selected.json"), "utf8")).parts.length;
      if (!Number.isInteger(count) || count < 1 || count > 32) return fail("Invalid selection.", 422);
      if (count > 1) for (let i = 1; i <= count; i++) names.push("selected-" + i + ".step");
      for (let i = 1; i <= (report.selected.fem?.cases.length ?? 0); i++) names.push("field-" + i + ".json");
    }
    const files: Record<string, Uint8Array> = {};
    let size = 0;
    for (const name of names) {
      const file = join(out, name);
      size += (await stat(file)).size;
      if (size > 64 * MiB) return fail("Result exceeds 64 MiB. Simplify the geometry or mesh.", 422);
      files[name] = await readFile(file);
    }
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
    if (example) inputs["0.step"] = digest(files["original.step"]);
    if (
      manifest.schema !== "open3d/study-evidence@1" ||
      Object.keys(manifest.sources).length !== Object.keys(inputs).length ||
      Object.entries(inputs).some(([name, hash]) => manifest.sources[name] !== hash) ||
      Object.keys(manifest.files).length !== names.length - 1 ||
      names.some((name) => name !== "manifest.json" && manifest.files[name] !== digest(files[name]))
    )
      return fail("Study evidence does not match the models or results.", 422);
    return new Response(new Uint8Array(zipSync(files, { level: 3 })), {
      headers: { "Content-Type": "application/zip", "Cache-Control": "no-store" },
    });
  } catch (err) {
    const failure = err as { stderr?: string; killed?: boolean };
    const detail = failure.stderr?.match(/^Study error: ([^\r\n]{1,250})$/m)?.[1];
    return fail(
      detail ??
        (failure.killed
          ? "Search stopped. Reduce combinations or mesh size complexity."
          : "Check the STEP solids, study and local CAD installation."),
      422,
    );
  } finally {
    try {
      if (folder) await rm(folder, { recursive: true, force: true });
    } finally {
      busy = false;
    }
  }
}
