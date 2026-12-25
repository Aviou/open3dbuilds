// The offline viewer that ships inside `<project>-kit.zip`.
//
// This is a single self-contained `index.html`: raw WebGL, no imports, no CDN, no fetch, no
// module script. Unzip the kit anywhere and open it from `file://` and it works — which is
// the whole promise of the kit, since the person who receives it may have no internet, no
// CAD seat and no account.
//
// Keeping it as a template string rather than a real source file is deliberate: it must
// never be bundled, transformed, or have module semantics applied to it.

/** One body, with its vertex data already base64-encoded. */
export interface KitViewerPart {
  name: string;
  colorHex: string;
  material: string;
  massGrams: number;
  /** Explode direction in mm, applied proportionally to the slider. */
  explodeDir: [number, number, number];
  positionsB64: string;
  normalsB64: string;
  indicesB64: string;
}

export interface KitViewerStep {
  index: number;
  title: string;
  description: string;
  phase: string;
}

export interface KitViewerModel {
  title: string;
  generatedAt: string;
  totalMassGrams: number;
  bbox: [number, number, number, number, number, number];
  parts: KitViewerPart[];
  steps: KitViewerStep[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders the standalone viewer page.
 *
 * The model is inlined as JSON inside a `type="application/json"` script tag rather than a
 * JS literal, so no amount of odd geometry or part naming can break out into code.
 */
export function buildKitViewerHtml(model: KitViewerModel): string {
  const [minX, minY, minZ, maxX, maxY, maxZ] = model.bbox;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(model.title)} — offline 3D kit</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #faf9f5; color: #16191d;
         font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  header { padding: 14px 18px; border-bottom: 1px solid rgba(0,0,0,.1); background: #fff; }
  h1 { margin: 0; font-size: 17px; font-weight: 650; }
  .sub { margin-top: 3px; font-size: 12.5px; color: rgba(0,0,0,.55);
         font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  main { display: flex; flex-wrap: wrap; align-items: stretch; min-height: calc(100vh - 62px); }
  #stage { position: relative; flex: 1 1 520px; min-height: 420px; background:
           radial-gradient(circle at 50% 35%, #ffffff 0%, #ece9e2 100%); }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
  canvas:active { cursor: grabbing; }
  aside { flex: 0 0 300px; max-width: 100%; border-left: 1px solid rgba(0,0,0,.1);
          background: #fff; padding: 14px 16px; overflow-y: auto; max-height: calc(100vh - 62px); }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em;
       color: rgba(0,0,0,.5); margin: 18px 0 8px; }
  h2:first-child { margin-top: 0; }
  label.part { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: 13px; cursor: pointer; }
  .swatch { width: 12px; height: 12px; border-radius: 3px; flex: 0 0 auto; border: 1px solid rgba(0,0,0,.15); }
  .mass { margin-left: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11.5px; color: rgba(0,0,0,.5); }
  ol { margin: 0; padding-left: 18px; font-size: 13px; }
  ol li { margin-bottom: 9px; }
  ol li b { display: block; font-weight: 600; }
  ol li span { color: rgba(0,0,0,.62); }
  .ctl { position: absolute; left: 14px; bottom: 14px; right: 14px; display: flex;
         align-items: center; gap: 10px; background: rgba(255,255,255,.92);
         border: 1px solid rgba(0,0,0,.1); border-radius: 12px; padding: 8px 12px;
         backdrop-filter: blur(6px); font-size: 12.5px; }
  .ctl input[type=range] { flex: 1; }
  .ctl output { font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                min-width: 38px; text-align: right; color: rgba(0,0,0,.6); }
  button.reset { border: 1px solid rgba(0,0,0,.15); background: #fff; border-radius: 8px;
                 padding: 4px 9px; font-size: 12px; cursor: pointer; }
  footer { padding: 10px 18px; font-size: 11.5px; color: rgba(0,0,0,.45);
           border-top: 1px solid rgba(0,0,0,.08); background: #fff; }
  .nogl { padding: 24px; font-size: 13.5px; color: rgba(0,0,0,.65); }
  @media (max-width: 760px) { aside { flex-basis: 100%; border-left: 0;
    border-top: 1px solid rgba(0,0,0,.1); max-height: none; } }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(model.title)}</h1>
  <div class="sub">${model.parts.length} ${model.parts.length === 1 ? "body" : "bodies"} · ${
    model.totalMassGrams
  } g · ${(maxX - minX).toFixed(1)} × ${(maxY - minY).toFixed(1)} × ${(maxZ - minZ).toFixed(
    1,
  )} mm · offline kit</div>
</header>

<main>
  <div id="stage">
    <canvas id="gl"></canvas>
    <div class="ctl">
      <span>Exploded</span>
      <input id="explode" type="range" min="0" max="100" value="0" aria-label="Exploded view">
      <output id="explodeOut">0%</output>
      <button class="reset" id="reset" type="button">Reset view</button>
    </div>
  </div>

  <aside>
    <h2>Parts</h2>
    <div id="partList"></div>
    ${
      model.steps.length > 0
        ? `<h2>Assembly steps</h2>
    <ol>
${model.steps
  .map(
    (s) =>
      `      <li><b>${escapeHtml(s.title)}</b><span>${escapeHtml(s.description)}</span></li>`,
  )
  .join("\n")}
    </ol>`
        : ""
    }
    <h2>Files in this kit</h2>
    <ul style="margin:0;padding-left:18px;font-size:12.5px;color:rgba(0,0,0,.62)">
      <li><code>files/parts/*.stl</code> — one printable STL per part</li>
      <li><code>files/plate-01.3mf</code> — slicer-ready plate</li>
      <li><code>files/assembly.step</code> — AP242 B-Rep for CAD</li>
      <li><code>files/template-1to1.svg</code> — print at 100% to mark out holes</li>
      <li><code>files/make.md</code> — printing &amp; assembly notes</li>
    </ul>
  </aside>
</main>

<footer>
  Generated ${escapeHtml(model.generatedAt)} by open3dbuilds · drag to orbit, scroll to zoom ·
  this page works entirely offline and makes no network requests.
</footer>

<script type="application/json" id="model-data">${JSON.stringify({
    parts: model.parts,
  }).replace(/</g, "\\u003c")}</script>

<script>
(function () {
  "use strict";

  var DATA = JSON.parse(document.getElementById("model-data").textContent);
  var SPAN = ${span.toFixed(4)};
  var CENTER = [${((minX + maxX) / 2).toFixed(4)}, ${((minY + maxY) / 2).toFixed(4)}, ${(
    (minZ + maxZ) / 2
  ).toFixed(4)}];

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function f32(b64) { return new Float32Array(b64ToBytes(b64).buffer); }
  function u32(b64) { return new Uint32Array(b64ToBytes(b64).buffer); }
  function hexRgb(hex) {
    var h = hex.replace("#", "");
    return [parseInt(h.slice(0,2),16)/255, parseInt(h.slice(2,4),16)/255, parseInt(h.slice(4,6),16)/255];
  }

  var canvas = document.getElementById("gl");
  var gl = canvas.getContext("webgl", { antialias: true, depth: true })
        || canvas.getContext("experimental-webgl", { antialias: true, depth: true });

  // --- part list (built whether or not WebGL is available) -------------------------------
  var visible = DATA.parts.map(function () { return true; });
  var listEl = document.getElementById("partList");
  DATA.parts.forEach(function (p, i) {
    var label = document.createElement("label");
    label.className = "part";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true;
    cb.addEventListener("change", function () { visible[i] = cb.checked; draw(); });
    var sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = p.colorHex;
    var name = document.createElement("span");
    name.textContent = p.name;
    var mass = document.createElement("span");
    mass.className = "mass";
    mass.textContent = p.massGrams + " g";
    label.appendChild(cb); label.appendChild(sw); label.appendChild(name); label.appendChild(mass);
    listEl.appendChild(label);
  });

  if (!gl) {
    canvas.remove();
    var msg = document.createElement("div");
    msg.className = "nogl";
    msg.textContent = "This browser has no WebGL, so the 3D preview cannot be shown. "
      + "The STL, 3MF and STEP files in this kit are unaffected.";
    document.getElementById("stage").insertBefore(msg, document.querySelector(".ctl"));
    return;
  }

  // --- minimal 4x4 math (column-major, same convention as OpenGL) ------------------------
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
    }
    return o;
  }
  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
  }
  function lookAt(eye, target, up) {
    var z = [eye[0]-target[0], eye[1]-target[1], eye[2]-target[2]];
    var zl = Math.hypot(z[0],z[1],z[2]) || 1; z = [z[0]/zl, z[1]/zl, z[2]/zl];
    var x = [up[1]*z[2]-up[2]*z[1], up[2]*z[0]-up[0]*z[2], up[0]*z[1]-up[1]*z[0]];
    var xl = Math.hypot(x[0],x[1],x[2]) || 1; x = [x[0]/xl, x[1]/xl, x[2]/xl];
    var y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
    return new Float32Array([
      x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
      -(x[0]*eye[0]+x[1]*eye[1]+x[2]*eye[2]),
      -(y[0]*eye[0]+y[1]*eye[1]+y[2]*eye[2]),
      -(z[0]*eye[0]+z[1]*eye[1]+z[2]*eye[2]), 1,
    ]);
  }

  var VS = [
    "attribute vec3 aPos; attribute vec3 aNrm;",
    "uniform mat4 uMVP; uniform vec3 uOffset;",
    "varying vec3 vNrm; varying vec3 vPos;",
    "void main() {",
    "  vec3 p = aPos + uOffset;",
    "  vNrm = aNrm; vPos = p;",
    "  gl_Position = uMVP * vec4(p, 1.0);",
    "}",
  ].join("\\n");

  var FS = [
    "precision mediump float;",
    "uniform vec3 uColor;",
    "varying vec3 vNrm; varying vec3 vPos;",
    "void main() {",
    "  vec3 n = normalize(vNrm);",
    "  vec3 key = normalize(vec3(0.5, -0.8, 0.9));",
    "  vec3 fill = normalize(vec3(-0.7, 0.4, 0.3));",
    "  float d = max(dot(n, key), 0.0) * 0.78 + max(dot(n, fill), 0.0) * 0.22;",
    "  float rim = pow(1.0 - abs(n.z), 3.0) * 0.08;",
    "  vec3 c = uColor * (0.30 + d) + rim;",
    "  gl_FragColor = vec4(pow(c, vec3(0.4545)), 1.0);",
    "}",
  ].join("\\n");

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return s;
  }
  var prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  var aPos = gl.getAttribLocation(prog, "aPos");
  var aNrm = gl.getAttribLocation(prog, "aNrm");
  var uMVP = gl.getUniformLocation(prog, "uMVP");
  var uColor = gl.getUniformLocation(prog, "uColor");
  var uOffset = gl.getUniformLocation(prog, "uOffset");

  var buffers = DATA.parts.map(function (p) {
    var pos = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.bufferData(gl.ARRAY_BUFFER, f32(p.positionsB64), gl.STATIC_DRAW);
    var nrm = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nrm);
    gl.bufferData(gl.ARRAY_BUFFER, f32(p.normalsB64), gl.STATIC_DRAW);
    var idxArr = u32(p.indicesB64);
    var idx = gl.createBuffer();
    var useUint32 = Boolean(gl.getExtension("OES_element_index_uint"));
    var idxData = useUint32 ? idxArr : new Uint16Array(idxArr);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxData, gl.STATIC_DRAW);
    return {
      pos: pos, nrm: nrm, idx: idx, count: idxArr.length,
      type: useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      color: hexRgb(p.colorHex), explode: p.explodeDir,
    };
  });

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 0);

  var yaw = -0.6, pitch = 0.5, dist = SPAN * 2.6, explode = 0;

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function draw() {
    resize();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    var aspect = canvas.width / Math.max(1, canvas.height);
    var eye = [
      CENTER[0] + dist * Math.cos(pitch) * Math.sin(yaw),
      CENTER[1] + dist * Math.cos(pitch) * Math.cos(yaw),
      CENTER[2] + dist * Math.sin(pitch),
    ];
    var mvp = mul(perspective(0.72, aspect, SPAN * 0.02, SPAN * 40),
                  lookAt(eye, CENTER, [0, 0, 1]));
    gl.uniformMatrix4fv(uMVP, false, mvp);

    for (var i = 0; i < buffers.length; i++) {
      if (!visible[i]) continue;
      var b = buffers[i];
      gl.uniform3f(uColor, b.color[0], b.color[1], b.color[2]);
      gl.uniform3f(uOffset, b.explode[0] * explode, b.explode[1] * explode, b.explode[2] * explode);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.pos);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.nrm);
      gl.enableVertexAttribArray(aNrm);
      gl.vertexAttribPointer(aNrm, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
      gl.drawElements(gl.TRIANGLES, b.count, b.type, 0);
    }
  }

  var dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener("pointerdown", function (e) {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointerup", function (e) {
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
  });
  canvas.addEventListener("pointermove", function (e) {
    if (!dragging) return;
    yaw -= (e.clientX - lastX) * 0.008;
    pitch = Math.max(-1.45, Math.min(1.45, pitch + (e.clientY - lastY) * 0.008));
    lastX = e.clientX; lastY = e.clientY;
    draw();
  });
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    dist = Math.max(SPAN * 0.5, Math.min(SPAN * 12, dist * (1 + e.deltaY * 0.0015)));
    draw();
  }, { passive: false });

  var slider = document.getElementById("explode");
  var out = document.getElementById("explodeOut");
  slider.addEventListener("input", function () {
    explode = Number(slider.value) / 100;
    out.textContent = slider.value + "%";
    draw();
  });
  document.getElementById("reset").addEventListener("click", function () {
    yaw = -0.6; pitch = 0.5; dist = SPAN * 2.6;
    slider.value = "0"; explode = 0; out.textContent = "0%";
    draw();
  });
  window.addEventListener("resize", draw);
  draw();
})();
</script>
</body>
</html>
`;
}
