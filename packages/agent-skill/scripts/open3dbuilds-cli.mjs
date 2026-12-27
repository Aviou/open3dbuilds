#!/usr/bin/env node
// open3dbuilds agent CLI — zero dependencies, Node 18+.
//
// Lets a coding agent drive a locally running open3dbuilds workbench: open a bridge session,
// push a CAD DSL payload into the live 3D viewport, read back the pin notes a person left on
// the model, and answer them. Everything happens over localhost; nothing is uploaded.
//
//   open3dbuilds-cli.mjs status
//   open3dbuilds-cli.mjs open [--title "Bracket v3"]
//   open3dbuilds-cli.mjs push --id <id> --file spec.json
//   open3dbuilds-cli.mjs notes --id <id> [--open-only]
//   open3dbuilds-cli.mjs reply --id <id> --pin <pinId> --text "Widened the slot to 8.4 mm"

import { readFile } from "node:fs/promises";

const DEFAULT_BASE = process.env.OPEN3DBUILDS_URL || "http://127.0.0.1:3000";

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    } else {
      out._.push(arg);
    }
  }
  return out;
}

function die(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

async function call(base, path, init) {
  let res;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch (err) {
    die(
      `Could not reach open3dbuilds at ${base} — start it with \`pnpm dev\` (or set OPEN3DBUILDS_URL).\n${err.message}`,
    );
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    die(`${base}${path} answered ${res.status} with a non-JSON body.`);
  }
  if (!res.ok || data.ok === false) {
    die(`${path} failed (${res.status}): ${data.error || text}`);
  }
  return data;
}

const USAGE = `open3dbuilds agent CLI

  status                                  Check that a local workbench is reachable
  open [--title <t>]                      Open a bridge session; prints the workbench URL
  push --id <id> --file <spec.json>       Push a CAD DSL payload into the live viewport
  notes --id <id> [--open-only] [--json]  Read the pin notes placed on the 3D model
  reply --id <id> --pin <pinId> --text <t>  Answer one pin note

Options:
  --base <url>    Workbench origin (default ${DEFAULT_BASE}, or $OPEN3DBUILDS_URL)
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  const base = (args.base || DEFAULT_BASE).replace(/\/+$/, "");

  if (!command || command === "help" || args.help) {
    process.stdout.write(USAGE);
    return;
  }

  if (command === "status") {
    const data = await call(base, "/api/bridge/session", { method: "GET" });
    process.stdout.write(
      `open3dbuilds is reachable at ${base}\nbridge sessions live: ${data.sessions ?? 0}\n`,
    );
    return;
  }

  if (command === "open") {
    const data = await call(base, "/api/bridge/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: typeof args.title === "string" ? args.title : "Agent build" }),
    });
    process.stdout.write(`${data.id}\n`);
    process.stderr.write(`Open this in a browser to attach the workbench:\n  ${base}/?bridge=${data.id}\n`);
    return;
  }

  if (command === "push") {
    if (!args.id) die("push needs --id <sessionId> (get one from `open`).");
    if (!args.file) die("push needs --file <spec.json>.");
    const raw = await readFile(String(args.file), "utf8");
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      die(`${args.file} is not valid JSON: ${err.message}`);
    }
    const data = await call(base, "/api/bridge/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: String(args.id),
        payload,
        title: typeof args.title === "string" ? args.title : payload.title,
      }),
    });
    process.stdout.write(`pushed “${data.title}” to session ${data.id}\n`);
    return;
  }

  if (command === "notes") {
    if (!args.id) die("notes needs --id <sessionId>.");
    const data = await call(base, `/api/bridge/session?id=${encodeURIComponent(String(args.id))}`, {
      method: "GET",
    });
    let pins = data.pins || [];
    if (args["open-only"]) pins = pins.filter((p) => !p.resolved);
    if (args.json) {
      process.stdout.write(`${JSON.stringify({ pins, diagnostics: data.diagnostics || [] }, null, 2)}\n`);
      return;
    }
    if (pins.length === 0) {
      process.stdout.write("No pin notes on the model yet.\n");
    }
    for (const pin of pins) {
      const where = Array.isArray(pin.position)
        ? ` @ [${pin.position.map((n) => Number(n).toFixed(1)).join(", ")}] mm`
        : "";
      const norm = Array.isArray(pin.normal)
        ? ` n=[${pin.normal.map((n) => Number(n).toFixed(2)).join(", ")}]`
        : "";
      process.stdout.write(
        `${pin.resolved ? "[done]" : "[open]"} ${pin.id}${where}${norm}${pin.partName ? ` on ${pin.partName}` : ""}\n  ${pin.text}\n${
          pin.reply ? `  ↳ ${pin.reply}\n` : ""
        }`,
      );
    }
    for (const diag of data.diagnostics || []) {
      process.stdout.write(`diagnostic: ${diag}\n`);
    }
    return;
  }

  if (command === "reply") {
    if (!args.id) die("reply needs --id <sessionId>.");
    if (!args.pin) die("reply needs --pin <pinId>.");
    if (typeof args.text !== "string") die("reply needs --text <message>.");
    await call(base, "/api/bridge/session", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: String(args.id),
        pinId: String(args.pin),
        reply: args.text,
        resolved: args.keepOpen ? false : true,
      }),
    });
    process.stdout.write(`replied to ${args.pin}\n`);
    return;
  }

  die(`Unknown command "${command}".\n\n${USAGE}`, 2);
}

main().catch((err) => die(err instanceof Error ? err.stack || err.message : String(err)));
