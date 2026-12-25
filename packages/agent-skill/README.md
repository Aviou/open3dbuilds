# open3dbuilds agent skill

Zero-dependency tooling that lets a coding agent drive a locally running
[open3dbuilds](https://open3dbuilds.com) workbench: push parametric geometry into a live 3D
viewport, read the pin notes a person placed directly on the model, answer them, and read CAD
kernel diagnostics.

Requires **Node 18+** and nothing else — no `npm install`, no runtime dependencies.

## Contents

| File | What it is |
| --- | --- |
| `SKILL.md` | The agent skill itself: when to use it, the CAD DSL, and the design rules |
| `scripts/open3dbuilds-cli.mjs` | CLI: `status`, `open`, `push`, `notes`, `reply` |
| `scripts/mcp-server.mjs` | stdio JSON-RPC MCP server: `o3d_push_model`, `o3d_read_pins`, `o3d_reply_pin`, `o3d_get_diagnostics` |

## Quick start

Start the workbench locally, then:

```bash
node scripts/open3dbuilds-cli.mjs status
# open3dbuilds is reachable at http://127.0.0.1:3000

SESSION=$(node scripts/open3dbuilds-cli.mjs open --title "Bracket v1")
# prints the id on stdout, and the URL to open on stderr

node scripts/open3dbuilds-cli.mjs push --id "$SESSION" --file spec.json
node scripts/open3dbuilds-cli.mjs notes --id "$SESSION" --open-only
```

As an MCP server:

```bash
claude mcp add open3dbuilds -- node /absolute/path/to/scripts/mcp-server.mjs
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPEN3DBUILDS_URL` | `http://127.0.0.1:3000` | Workbench origin |
| `OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE` | unset | Set to `1` *on the server* to allow the bridge off localhost |

## How the bridge works

The workbench polls `/api/bridge/session` only when its URL carries `?bridge=<id>`, and the
route answers `403` on any non-loopback host unless the operator opts in. Sessions live in
process memory, expire after six hours, and are never written to disk.

MIT licensed, like the rest of open3dbuilds.
