#!/usr/bin/env node
// open3dbuilds MCP server — zero dependencies, Node 18+.
//
// A stdio JSON-RPC server implementing just enough of the Model Context Protocol for an MCP
// client (Claude Code, Codex, any other) to drive a locally running open3dbuilds workbench:
// push geometry into the live 3D viewport, read the pin notes a person placed on the model,
// answer them, and read the kernel's build diagnostics.
//
// Register it with, for example:
//   claude mcp add open3dbuilds -- node /path/to/packages/agent-skill/scripts/mcp-server.mjs

const BASE = (process.env.OPEN3DBUILDS_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const PROTOCOL_VERSION = "2024-11-05";

const TOOLS = [
  {
    name: "o3d_push_model",
    description:
      "Push a CAD DSL payload into the live open3dbuilds workbench, replacing the model on screen. " +
      "Pass session_id from a previous call to reuse the same browser tab, or omit it to open a new " +
      "session (the returned url must then be opened in a browser).",
    inputSchema: {
      type: "object",
      properties: {
        spec: {
          type: "object",
          description:
            "CAD DSL assembly spec: { id, title, description, params: [{key,label,value,min,max,step,unit}], primitives: [{id,name,kind,operation?,position,size,rotationDeg?,bevel?,filletMm?,chamferMm?,shellThicknessMm?,partGroup?,targetIds?,colorHex?,material?}] }. Cylinder/cone size is [diameterX, diameterY, heightZ] in mm.",
        },
        title: { type: "string", description: "Human-readable name for this build." },
        session_id: { type: "string", description: "Existing bridge session id." },
      },
      required: ["spec"],
    },
  },
  {
    name: "o3d_read_pins",
    description:
      "Read the pin notes a person placed directly on the 3D model, each with its millimetre " +
      "position on the geometry and the part it sits on. This is how the user asks for a change " +
      "to a specific feature rather than in words.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        open_only: { type: "boolean", description: "Only notes that have not been answered." },
      },
      required: ["session_id"],
    },
  },
  {
    name: "o3d_reply_pin",
    description: "Answer one pin note and mark it resolved, so the reply appears in its popover.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        pin_id: { type: "string" },
        reply: { type: "string" },
      },
      required: ["session_id", "pin_id", "reply"],
    },
  },
  {
    name: "o3d_get_diagnostics",
    description:
      "Read what the CAD kernel reported about the current build: non-watertight solids, failed " +
      "booleans, interference hits, print warnings, parameter limit failures.",
    inputSchema: {
      type: "object",
      properties: { session_id: { type: "string" } },
      required: ["session_id"],
    },
  },
  {
    name: "o3d_look",
    description:
      "Render a 4-view orthographic contact sheet (iso, under, front, top) plus a hatched section-cut " +
      "PNG of the current session's CAD model so you can visually inspect geometry and fix defects.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        section_axis: { type: "string", enum: ["x", "y", "z"] },
        section_mm: { type: "number" },
      },
      required: ["session_id"],
    },
  },
  {
    name: "o3d_check",
    description:
      "Run full printability, floating-island, thin-wall, clearance, overlap, and static tipping " +
      "stability checks on the current session's CAD model.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        bed_mm: {
          type: "array",
          items: { type: "number" },
          description: "Optional printer bed [width, depth] in mm (default [256, 256]).",
        },
      },
      required: ["session_id"],
    },
  },
  {
    name: "o3d_export",
    description:
      "Export the current session's model as binary STL, multi-slicer 3MF, or AP242 STEP and return " +
      "verified size + base64 payload (or write directly to output_path if provided).",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        format: { type: "string", enum: ["3mf", "stl", "step"] },
      },
      required: ["session_id"],
    },
  },
];

async function bridge(path, init) {
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`open3dbuilds answered ${res.status} with a non-JSON body.`);
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `open3dbuilds answered ${res.status}.`);
  }
  return data;
}

async function callTool(name, args) {
  if (name === "o3d_push_model") {
    if (!args.spec || !Array.isArray(args.spec.primitives)) {
      throw new Error(
        'spec must contain a "primitives" array (not "parts"). See SKILL.md for the CAD DSL schema.',
      );
    }
    const body = {
      payload: args.spec,
      title: args.title || args.spec?.title || "Agent build",
    };
    if (args.session_id) body.id = args.session_id;
    const data = await bridge("/api/bridge/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const url = `${BASE}/?bridge=${data.id}`;
    return args.session_id
      ? `Pushed “${data.title}” into session ${data.id}. It is on screen now.`
      : `Opened bridge session ${data.id}. Ask the user to open ${url} — the model appears there, ` +
        `and pass session_id ${data.id} on later calls.`;
  }

  if (name === "o3d_read_pins") {
    const data = await bridge(`/api/bridge/session?id=${encodeURIComponent(args.session_id)}`, {
      method: "GET",
    });
    let pins = data.pins || [];
    if (args.open_only) pins = pins.filter((p) => !p.resolved);
    if (pins.length === 0) return "No pin notes on the model right now.";
    return pins
      .map((p) => {
        const where = Array.isArray(p.position)
          ? ` at [${p.position.map((n) => Number(n).toFixed(1)).join(", ")}] mm`
          : "";
        const norm = Array.isArray(p.normal)
          ? ` normal [${p.normal.map((n) => Number(n).toFixed(2)).join(", ")}]`
          : "";
        return `${p.resolved ? "resolved" : "open"} · ${p.id}${where}${norm}${
          p.partName ? ` on ${p.partName}` : ""
        }\n  "${p.text}"${p.reply ? `\n  reply: ${p.reply}` : ""}`;
      })
      .join("\n");
  }

  if (name === "o3d_reply_pin") {
    await bridge("/api/bridge/session", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: args.session_id, pinId: args.pin_id, reply: args.reply, resolved: true }),
    });
    return `Replied to pin ${args.pin_id}.`;
  }

  if (name === "o3d_get_diagnostics") {
    const data = await bridge(`/api/bridge/session?id=${encodeURIComponent(args.session_id)}`, {
      method: "GET",
    });
    const diags = data.diagnostics || [];
    return diags.length === 0 ? "The kernel reported no diagnostics for this build." : diags.join("\n");
  }

  if (name === "o3d_look") {
    const data = await bridge("/api/bridge/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: args.session_id,
        action: "look",
        sectionAxis: args.section_axis,
        sectionMm: args.section_mm,
      }),
    });
    return {
      __mcpContent: [
        {
          type: "text",
          text: `Rendered ${data.width}×${data.height} 4-view contact sheet + hatched section cut (${data.partCount} part(s), bbox ${data.overallBboxMm.join(" × ")} mm).`,
        },
        { type: "image", data: data.contactSheetBase64, mimeType: "image/png" },
        { type: "image", data: data.sectionCutBase64, mimeType: "image/png" },
      ],
    };
  }

  if (name === "o3d_check") {
    const data = await bridge("/api/bridge/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: args.session_id,
        action: "check",
        bedMm: args.bed_mm,
      }),
    });
    return JSON.stringify(
      {
        overallWatertight: data.overallWatertight,
        plateCount: data.plateCount,
        overallBboxMm: data.overallBboxMm,
        printWarnings: data.printWarnings,
        overlaps: data.overlaps,
        stability: data.stability,
        diagnostics: data.diagnostics,
      },
      null,
      2,
    );
  }

  if (name === "o3d_export") {
    const data = await bridge("/api/bridge/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: args.session_id,
        action: "export",
        format: args.format || "3mf",
      }),
    });
    return `Exported ${data.format.toUpperCase()} (${data.byteLength} bytes, ${data.mime}). Base64 length: ${data.dataBase64.length}.`;
  }

  throw new Error(`Unknown tool "${name}".`);
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handle(request) {
  const { id, method, params } = request;

  if (method === "initialize") {
    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "open3dbuilds", version: "1.0.0" },
    };
  }
  if (method === "tools/list") return { tools: TOOLS };
  if (method === "tools/call") {
    try {
      const result = await callTool(params?.name, params?.arguments || {});
      if (result && typeof result === "object" && Array.isArray(result.__mcpContent)) {
        return { content: result.__mcpContent };
      }
      return { content: [{ type: "text", text: String(result) }] };
    } catch (err) {
      // A tool failure is reported to the model, not as a protocol error, so it can retry.
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
  if (method === "ping") return {};
  if (typeof method === "string" && method.startsWith("notifications/")) return null;

  const error = new Error(`Unknown method "${method}"`);
  error.code = -32601;
  throw error;
}

// Newline-delimited JSON-RPC over stdin.
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;

    let request;
    try {
      request = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }

    handle(request)
      .then((result) => {
        // Notifications carry no id and expect no answer.
        if (result === null || request.id === undefined) return;
        send({ jsonrpc: "2.0", id: request.id, result });
      })
      .catch((err) => {
        if (request.id === undefined) return;
        send({
          jsonrpc: "2.0",
          id: request.id,
          error: { code: err.code || -32603, message: err.message },
        });
      });
  }
});

process.stdin.on("end", () => process.exit(0));
