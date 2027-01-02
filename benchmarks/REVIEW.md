# Asynchronous 3D review

1. Open a model and wait for its build to finish. Choose **My Projects → Team review → Download snapshot**. Send the `.review.json` file to your reviewer.
2. On a phone or desktop, open **/review** on an HTTPS or localhost deployment with WebGL 2. Open the snapshot, drag to orbit, pinch to zoom and tap a surface. Type feedback and choose **Add comment**. Enter a name or alias and choose **Download feedback**. Send the `.feedback.json` file back before closing the viewer. Drafts live only in that tab.
3. In the original local project, choose **Team review → Open feedback**. Inspect the comments and choose **Merge as pins**. Existing pins, edits and replies stay in place. Each new pin appears on its original triangle. Repeat with other reviewers as needed.

The snapshot includes the project ID, active version, part IDs, labels, colors and the built triangle meshes in assembly coordinates. It includes **hidden bodies** and uses the built pose, ignoring temporary viewport effects. Treat it as sensitive geometry. The return file carries the project ID, version, snapshot fingerprint, reviewer name, comment IDs, text and surface references. Both formats exclude keys, recipes, chat, existing pins and revision history. File processing runs locally. Sharing requires a manual transfer.

The owner checks the project ID, version and SHA-256 fingerprint of the ordered snapshot contents again at merge time. Rebuilt meshes, changed colors, different instance ordering and copies imported from a backup with a new project ID can invalidate feedback. Request a fresh review when the project changes. Reimport skips IDs still present, including locally resolved pins. Removing a pin allows a later import to recreate it. Names are self-reported and files are unsigned. Only accept trusted feedback. The workbench can include open pins in a later AI request.

Limits are 16 MiB per snapshot, 256 bodies, 250,000 vertices, 200,000 triangles, 256 KiB per feedback file, 40 comments of up to 1,000 characters and 200 merged project pins. There is no live synchronization.

## Reproduce

Run the unit tests from the repository root. The full touch regression needs Python Playwright, Chromium and a free port 3190. Stop other Next processes first. Set CHROMIUM for a custom browser executable.

    node --import ./tests/register-paths.mjs --test tests/review.test.ts
    python scripts/review-e2e.py
