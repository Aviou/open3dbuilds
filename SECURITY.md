# Security Policy

## Security Model

**open3dbuilds** is designed to operate with **zero accounts and zero server-side secret storage**:

- **Browser-only BYOK keys**: Your AI provider API keys stay strictly in your browser's `localStorage` and are sent only on ephemeral request headers to the API route for the active call. Nothing is logged or persisted server-side.
- **SSRF protection**: `/api/providers/test` and AI routing endpoints enforce `https:` in production and block private, loopback, link-local, and cloud metadata IP ranges.
- **Safe CAD/Vector import**: 3MF ZIP archives enforce expanded-size limits and reject XML DTD/XXE entities; SVG path parsing caps contour complexity.
- **Local-only Agent Bridge**: `/api/bridge/session` rejects non-loopback requests with `HTTP 403` on public hosts unless explicitly opted in for a self-hosted private proxy.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, email **support@open3dbuilds.com** with:
- A clear description of the vulnerability and impact
- Minimal reproduction steps or proof of concept
- Any suggested mitigation

We will acknowledge receipt within 48 hours and coordinate a fix before public disclosure.
