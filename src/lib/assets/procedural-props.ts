// Spec 06 §4.1 & §1.2 — Pass 5 Photorealistic Craft Upgrade:
// Studio-Grade Multi-Material Procedural Desk Prop Fallbacks (Z-up, resting on Z = 0, millimeter scale):
// - Glossy Rounded Lathed Ceramic Mug (clearcoat 0.95, swept C-handle, dark coffee meniscus)
// - Hardcover Book (beveled cloth covers + recessed cream paper block + gold spine bands)
// - Ribbed Glowing Paper Table Lantern seated FLUSH on solid oak wooden ring/tripod base (ZERO floating sticks!)
// - Smooth Curved Articulated Brass & Sage Desk Lamp with rounded bell shade & glowing warm inner bulb
// - Sculpted Layered Potted Plant with curved arched drooping botanical leaf blades + rolled-rim stoneware pot
// - Painted Red Wooden Toy Car (4 dark rubber tires + cream hubcaps)
// - Sleek Chamfered Smartphone (canvas lock-screen UI + rear dual-lens camera bump)

import * as THREE from "three";
import type { PropAssetResolver, PropAssetSpec } from "./PropAssetResolver";

/** Glossy Rounded Lathed Ceramic Mug with Swept C-Handle & Dark Coffee Meniscus */
function buildMug(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const h = spec.targetSizeMm[2] || 94;
  const r = (spec.targetSizeMm[1] || 84) * 0.5;

  const profile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(r * 0.84, 0),
    new THREE.Vector2(r * 0.96, 4.5),
    new THREE.Vector2(r * 1.02, h * 0.25),
    new THREE.Vector2(r * 1.03, h * 0.65),
    new THREE.Vector2(r * 0.99, h - 5),
    new THREE.Vector2(r - 2.2, h),
    new THREE.Vector2(r - 4.8, h - 1.5),
    new THREE.Vector2(r - 5.4, h - 7),
    new THREE.Vector2(r - 5.8, 9),
    new THREE.Vector2(0.01, 9),
  ];
  const bodyGeo = new THREE.LatheGeometry(profile, 44);
  bodyGeo.rotateX(Math.PI * 0.5);
  const ceramicMat = new THREE.MeshPhysicalMaterial({
    color: spec.tintColor ?? (spec.winterMode ? "#b84334" : "#527c9d"),
    roughness: 0.16,
    metalness: 0.0,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.25,
  });
  const body = new THREE.Mesh(bodyGeo, ceramicMat);
  body.userData.tintable = true;
  g.add(body);

  // Smooth swept C-handle cleanly embedded into wall
  const handleCurve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(r - 3, 0, h * 0.78),
    new THREE.Vector3(r + 25, 0, h * 0.82),
    new THREE.Vector3(r + 25, 0, h * 0.20),
    new THREE.Vector3(r - 3, 0, h * 0.24),
  );
  const handle = new THREE.Mesh(new THREE.TubeGeometry(handleCurve, 28, 4.5, 16, false), ceramicMat);
  g.add(handle);

  // Dark roast coffee meniscus + subtle golden crema rim
  const coffee = new THREE.Mesh(
    new THREE.CircleGeometry(r - 5.9, 32),
    new THREE.MeshPhysicalMaterial({
      color: "#21120a",
      roughness: 0.05,
      clearcoat: 1.0,
      envMapIntensity: 1.4,
    }),
  );
  coffee.position.z = h - 12;
  g.add(coffee);

  const crema = new THREE.Mesh(
    new THREE.RingGeometry(r - 8.5, r - 6.0, 32),
    new THREE.MeshStandardMaterial({ color: "#7a4c28", roughness: 0.35 }),
  );
  crema.position.z = h - 11.8;
  g.add(crema);

  return g;
}

/** Hardcover Book (beveled cloth covers + recessed cream paper block + gold spine bands) */
function buildBook(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const [w, d, h] = spec.targetSizeMm;
  const coverMat = new THREE.MeshStandardMaterial({
    color: spec.tintColor ?? "#35506b",
    roughness: 0.64,
    envMapIntensity: 0.65,
  });
  const pageMat = new THREE.MeshStandardMaterial({
    color: "#f4efe4",
    roughness: 0.86,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: "#d4b472",
    roughness: 0.32,
    metalness: 0.82,
  });

  const coverThick = 2.8;
  const botCover = new THREE.Mesh(new THREE.BoxGeometry(w, d, coverThick), coverMat);
  botCover.position.z = coverThick * 0.5;
  botCover.userData.tintable = true;
  g.add(botCover);

  const topCover = new THREE.Mesh(new THREE.BoxGeometry(w, d, coverThick), coverMat);
  topCover.position.z = h - coverThick * 0.5;
  topCover.userData.tintable = true;
  g.add(topCover);

  // Rounded spine cylinder + flat core
  const spine = new THREE.Mesh(new THREE.BoxGeometry(4.2, d, h), coverMat);
  spine.position.set(-w * 0.5 + 2.1, 0, h * 0.5);
  spine.userData.tintable = true;
  g.add(spine);

  for (const sy of [-d * 0.28, d * 0.28]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.0, h * 0.78), trimMat);
    band.position.set(-w * 0.5 + 2.1, sy, h * 0.5);
    g.add(band);
  }

  const pages = new THREE.Mesh(new THREE.BoxGeometry(w - 7.5, d - 7.5, h - coverThick * 2), pageMat);
  pages.position.set(1.6, 0, h * 0.5);
  g.add(pages);

  return g;
}

/**
 * Warm Ribbed Glowing Paper Table Lantern seated FLUSH on a real turned wooden ring pedestal + 3 grounded feet
 * (Zero floating sticks! Every leg connects cleanly from Z=0 into the wooden collar under the globe.)
 */
function buildPaperLantern(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const h = spec.targetSizeMm[2] || 200;
  const r = (spec.targetSizeMm[0] || 132) * 0.5;

  const woodMat = new THREE.MeshStandardMaterial({
    color: "#7a5334",
    roughness: 0.48,
    envMapIntensity: 0.85,
  });
  const paperMat = new THREE.MeshPhysicalMaterial({
    color: "#fff5e2",
    emissive: "#ffae47",
    emissiveIntensity: spec.winterMode ? 1.15 : 0.78,
    roughness: 0.78,
    transmission: 0.0,
    sheen: 0.4,
    sheenColor: new THREE.Color("#ffd89b"),
  });
  const ribMat = new THREE.MeshStandardMaterial({ color: "#b98d56", roughness: 0.62 });

  // Solid turned oak ring pedestal seated flush on Z = 0..18 mm
  const baseProfile = [
    new THREE.Vector2(r * 0.54, 0),
    new THREE.Vector2(r * 0.66, 0),
    new THREE.Vector2(r * 0.66, 6),
    new THREE.Vector2(r * 0.56, 16),
    new THREE.Vector2(r * 0.50, 22),
    new THREE.Vector2(r * 0.42, 22),
    new THREE.Vector2(r * 0.42, 6),
    new THREE.Vector2(r * 0.54, 0),
  ];
  const pedestalGeo = new THREE.LatheGeometry(baseProfile, 36);
  pedestalGeo.rotateX(Math.PI * 0.5);
  g.add(new THREE.Mesh(pedestalGeo, woodMat));

  // Inner solid oak base plate (closes bottom cleanly)
  const baseDisk = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.52, r * 0.56, 7, 32), woodMat);
  baseDisk.rotation.x = Math.PI * 0.5;
  baseDisk.position.z = 3.5;
  g.add(baseDisk);

  // 3 short stout grounded wooden accent feet integrated cleanly around the wooden ring
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.35;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.2, 24, 14), woodMat);
    foot.rotation.x = Math.PI * 0.5;
    foot.position.set(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56, 12);
    g.add(foot);
  }

  // Ribbed oval rice-paper globe seated FLUSH into the wooden pedestal collar at Z = 18..h
  const profile: THREE.Vector2[] = [];
  const segsV = 36;
  for (let i = 0; i <= segsV; i++) {
    const t = i / segsV;
    // Super-ellipse barrel rather than a cosine egg: straight-ish sides with soft
    // shoulders, which is what a ribbed rice-paper lantern actually looks like.
    const u = (t - 0.5) * 2; // -1 .. 1
    const barrel = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 3.1)), 0.34);
    // 18 deep horizontal paper pleats between the bamboo ribs.
    const pleat = 1 + 0.045 * Math.sin(t * Math.PI * 18);
    const rad = Math.max(r * 0.40, barrel * r * pleat);
    const z = 18 + t * (h - 22);
    profile.push(new THREE.Vector2(rad, z));
  }
  const shadeGeo = new THREE.LatheGeometry(profile, 44);
  shadeGeo.rotateX(Math.PI * 0.5);
  g.add(new THREE.Mesh(shadeGeo, paperMat));

  const barrelAt = (t: number) => {
    const u = (t - 0.5) * 2;
    const barrel = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 3.1)), 0.34);
    const pleat = 1 + 0.045 * Math.sin(t * Math.PI * 18);
    return Math.max(r * 0.40, barrel * r * pleat);
  };

  // Turned bamboo collar rings top & bottom, matched to the barrel radius there
  const botRing = new THREE.Mesh(new THREE.TorusGeometry(barrelAt(0.02) * 0.99, 2.9, 12, 36), woodMat);
  botRing.position.z = 20;
  g.add(botRing);

  const topCap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.3, barrelAt(0.985) * 0.98, 7, 32), woodMat);
  topCap.rotation.x = Math.PI * 0.5;
  topCap.position.z = h - 4;
  g.add(topCap);

  // 7 pronounced horizontal bamboo ribs banding the pleated paper barrel
  for (const frac of [0.1, 0.24, 0.38, 0.5, 0.62, 0.76, 0.9]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(barrelAt(frac) * 1.004, 1.5, 8, 48), ribMat);
    rib.position.z = 18 + frac * (h - 22);
    g.add(rib);
  }

  // Warm soft golden point light casting realistic glow onto nearby oak desk & phone stand
  const glow = new THREE.PointLight("#ffb85e", spec.winterMode ? 2.4 : 1.55, 520, 1.65);
  glow.position.set(0, 0, h * 0.52);
  g.add(glow);

  return g;
}

/** Smooth Curved Articulated Brass & Sage Desk Lamp with Rounded Bell Shade & Glowing Inner Bulb */
function buildDeskLamp(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const h = spec.targetSizeMm[2] || 385;

  const sageMat = new THREE.MeshPhysicalMaterial({
    color: spec.tintColor ?? "#4a6f63",
    roughness: 0.28,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.15,
  });
  const innerShadeMat = new THREE.MeshStandardMaterial({
    color: "#fff4dd",
    emissive: "#ffd591",
    emissiveIntensity: 0.55,
    roughness: 0.5,
    side: THREE.BackSide,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: "#caa866",
    roughness: 0.24,
    metalness: 0.94,
    envMapIntensity: 1.35,
  });

  // Stepped beveled weighted lamp base (LatheGeometry, Z=0..22)
  const baseProfile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(70, 0),
    new THREE.Vector2(70, 5),
    new THREE.Vector2(66, 12),
    new THREE.Vector2(54, 17),
    new THREE.Vector2(20, 21),
    new THREE.Vector2(14, 26),
    new THREE.Vector2(0.01, 26),
  ];
  const baseGeo = new THREE.LatheGeometry(baseProfile, 40);
  baseGeo.rotateX(Math.PI * 0.5);
  g.add(new THREE.Mesh(baseGeo, sageMat));

  // Brass stem collar & articulated elbow knuckle
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(11, 13, 18, 24), brassMat);
  collar.rotation.x = Math.PI * 0.5;
  collar.position.z = 26;
  g.add(collar);

  // Smooth curved brushed-brass swan-neck articulated arm
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 26),
    new THREE.Vector3(-28, 0, h * 0.34),
    new THREE.Vector3(-34, 0, h * 0.62),
    new THREE.Vector3(16, 0, h * 0.88),
    new THREE.Vector3(74, 0, h * 0.84),
    new THREE.Vector3(96, 0, h * 0.74),
  ]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(armCurve, 40, 5.4, 16, false), brassMat));

  // Articulated brass elbow joint + tension knob
  const elbow = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.5, 16, 20), brassMat);
  elbow.position.set(-34, 0, h * 0.62);
  g.add(elbow);

  // Smooth Rounded Dome Bell Shade (LatheGeometry — no sharp cone look!)
  const shadeProfile = [
    new THREE.Vector2(0.01, 86),
    new THREE.Vector2(16, 84),
    new THREE.Vector2(30, 74),
    new THREE.Vector2(44, 54),
    new THREE.Vector2(56, 26),
    new THREE.Vector2(62, 4),
    new THREE.Vector2(60, 0),
  ];
  const shadeGeo = new THREE.LatheGeometry(shadeProfile, 40);
  shadeGeo.rotateX(Math.PI * 0.5);

  const shadeGroup = new THREE.Group();
  shadeGroup.position.set(112, 0, h * 0.58);
  shadeGroup.rotation.set(0, 0.36, 0);

  // Outer painted sage dome + warm cream glowing inner lining
  shadeGroup.add(new THREE.Mesh(shadeGeo, sageMat));
  shadeGroup.add(new THREE.Mesh(shadeGeo, innerShadeMat));

  // Brass top cap finial on shade
  const finial = new THREE.Mesh(new THREE.CylinderGeometry(12, 14, 16, 20), brassMat);
  finial.rotation.x = Math.PI * 0.5;
  finial.position.z = 88;
  shadeGroup.add(finial);

  // Warm glowing frosted glass bulb recessed inside bell shade
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(16, 20, 16),
    new THREE.MeshBasicMaterial({ color: "#fff2cc" }),
  );
  bulb.position.z = 36;
  shadeGroup.add(bulb);

  g.add(shadeGroup);

  return g;
}

/** Creates a single realistic curved, arched, tapered botanical leaf blade BufferGeometry */
function createArchedLeafGeometry(length: number, maxWidth: number, droop: number): THREE.BufferGeometry {
  const segsL = 12;
  const segsW = 4;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segsL; i++) {
    const u = i / segsL; // 0 at stem base -> 1 at leaf tip
    // Natural botanical lance-ovate width curve
    const halfW = maxWidth * 0.5 * Math.sin(Math.pow(u, 0.72) * Math.PI);
    // Graceful upward arch then gentle droop toward tip
    const y = u * length;
    const zArc = Math.sin(u * Math.PI * 0.78) * length * 0.36 - u * u * droop;

    for (let j = 0; j <= segsW; j++) {
      const v = (j / segsW) * 2 - 1; // -1..+1 across leaf width
      const x = v * halfW;
      // Subtle V-crease midrib valley down the center of the leaf
      const midribDip = Math.abs(v) * halfW * 0.14;
      positions.push(x, y, zArc + midribDip);
    }
  }

  const row = segsW + 1;
  for (let i = 0; i < segsL; i++) {
    for (let j = 0; j < segsW; j++) {
      const a = i * row + j;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted Layered Potted Plant with Curved Arched Drooping Foliage & Tapered Stoneware Pot */
function buildDeskPlant(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const potH = 96;

  const potMat = new THREE.MeshPhysicalMaterial({
    color: "#dfd7ca",
    roughness: 0.44,
    clearcoat: 0.18,
    envMapIntensity: 0.85,
  });
  const soilMat = new THREE.MeshStandardMaterial({ color: "#38281e", roughness: 0.96 });
  const leafDark = new THREE.MeshPhysicalMaterial({
    color: spec.winterMode ? "#264e3d" : "#2f643b",
    roughness: 0.34,
    clearcoat: 0.25,
    side: THREE.DoubleSide,
  });
  const leafMid = new THREE.MeshPhysicalMaterial({
    color: spec.winterMode ? "#336650" : "#447e49",
    roughness: 0.32,
    clearcoat: 0.28,
    side: THREE.DoubleSide,
  });
  const leafYoung = new THREE.MeshPhysicalMaterial({
    color: spec.winterMode ? "#468065" : "#5e9c58",
    roughness: 0.30,
    clearcoat: 0.32,
    side: THREE.DoubleSide,
  });

  // Smooth lathed stoneware tapered pot with rolled beveled lip
  const potProfile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(40, 0),
    new THREE.Vector2(44, 6),
    new THREE.Vector2(54, potH - 12),
    new THREE.Vector2(57, potH - 5),
    new THREE.Vector2(56, potH),
    new THREE.Vector2(51, potH),
    new THREE.Vector2(49, potH - 10),
    new THREE.Vector2(0.01, potH - 10),
  ];
  const potGeo = new THREE.LatheGeometry(potProfile, 40);
  potGeo.rotateX(Math.PI * 0.5);
  g.add(new THREE.Mesh(potGeo, potMat));

  // Textured dark potting soil mound
  const soil = new THREE.Mesh(new THREE.SphereGeometry(48, 24, 12), soilMat);
  soil.scale.set(1, 1, 0.16);
  soil.position.z = potH - 10;
  g.add(soil);

  // 3 botanical tiers of curved, gracefully drooping arched leaves
  const tiers = [
    { count: 8, len: 108, width: 32, droop: 36, pitch: 0.18, mat: leafDark, zOff: potH - 8 },
    { count: 7, len: 88, width: 28, droop: 24, pitch: 0.42, mat: leafMid, zOff: potH - 4 },
    { count: 5, len: 64, width: 22, droop: 12, pitch: 0.72, mat: leafYoung, zOff: potH - 2 },
  ];

  tiers.forEach((tier, tIdx) => {
    const geo = createArchedLeafGeometry(tier.len, tier.width, tier.droop);
    for (let i = 0; i < tier.count; i++) {
      const a = (i / tier.count) * Math.PI * 2 + tIdx * 0.48 + (i % 2) * 0.14;
      const leaf = new THREE.Mesh(geo, tier.mat);
      const rRoot = 6 + tIdx * 4;
      leaf.position.set(Math.cos(a) * rRoot, Math.sin(a) * rRoot, tier.zOff);
      leaf.rotation.set(tier.pitch + ((i % 3) - 1) * 0.08, 0, a - Math.PI * 0.5);
      const s = 0.88 + (i % 3) * 0.1;
      leaf.scale.setScalar(s);
      g.add(leaf);
    }
  });

  return g;
}

/** Painted Red Wooden Toy Car (chamfered wooden body + 4 dark rubber tires + cream hubcaps) */
function buildToyCar(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const [w, d, h] = spec.targetSizeMm;

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: spec.tintColor ?? "#d13f30",
    roughness: 0.36,
    clearcoat: 0.48,
    envMapIntensity: 1.0,
  });
  const cabinWindowMat = new THREE.MeshStandardMaterial({ color: "#f1e6d2", roughness: 0.55 });
  const tireMat = new THREE.MeshStandardMaterial({ color: "#232529", roughness: 0.78 });
  const hubMat = new THREE.MeshStandardMaterial({ color: "#f3ead8", roughness: 0.44 });

  const lower = new THREE.Mesh(new THREE.BoxGeometry(w, d * 0.80, h * 0.40), bodyMat);
  lower.position.z = h * 0.42;
  lower.userData.tintable = true;
  g.add(lower);

  const nose = new THREE.Mesh(new THREE.CylinderGeometry(h * 0.2, h * 0.2, d * 0.80, 16), bodyMat);
  nose.position.set(w * 0.48, 0, h * 0.42);
  g.add(nose);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.52, d * 0.74, h * 0.36), bodyMat);
  cabin.position.set(-w * 0.06, 0, h * 0.78);
  cabin.userData.tintable = true;
  g.add(cabin);

  const win = new THREE.Mesh(new THREE.BoxGeometry(w * 0.34, d * 0.76, h * 0.22), cabinWindowMat);
  win.position.set(-w * 0.06, 0, h * 0.78);
  g.add(win);

  const wheelR = h * 0.30;
  const wheelW = d * 0.20;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 24), tireMat);
      tire.position.set(sx * w * 0.30, sy * (d * 0.44), wheelR);
      g.add(tire);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(wheelR * 0.52, wheelR * 0.52, wheelW + 1.4, 18), hubMat);
      hub.position.set(sx * w * 0.30, sy * (d * 0.44), wheelR);
      g.add(hub);
    }
  }

  return g;
}

/** Sleek Chamfered Smartphone with Subtle Glowing Lock-Screen UI & Rear Camera Bump */
function buildPhone(spec: PropAssetSpec): THREE.Group {
  const g = new THREE.Group();
  const [w, d, h] = spec.targetSizeMm;

  const frameMat = new THREE.MeshStandardMaterial({
    color: "#2b303a",
    roughness: 0.22,
    metalness: 0.90,
    envMapIntensity: 1.35,
  });

  let screenTex: THREE.CanvasTexture | null = null;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 256, 512);
      grad.addColorStop(0, "#1d3557");
      grad.addColorStop(0.5, "#3b6998");
      grad.addColorStop(1, "#e08e68");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 512);

      ctx.fillStyle = "#0b0d11";
      ctx.beginPath();
      ctx.roundRect(92, 16, 72, 18, 9);
      ctx.fill();

      ctx.fillStyle = "rgba(255,255,255,0.94)";
      ctx.font = "600 54px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("9:41", 128, 128);
      ctx.fillStyle = "rgba(255,255,255,0.78)";
      ctx.font = "500 15px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText("Friday, Dec 25", 128, 76);

      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.beginPath();
      ctx.roundRect(82, 488, 92, 5, 3);
      ctx.fill();
      screenTex = new THREE.CanvasTexture(canvas);
      screenTex.colorSpace = THREE.SRGBColorSpace;
    }
  }

  const screenMat = new THREE.MeshPhysicalMaterial({
    color: "#ffffff",
    map: screenTex,
    emissive: "#ffffff",
    emissiveMap: screenTex,
    emissiveIntensity: 0.45,
    roughness: 0.05,
    clearcoat: 1.0,
    envMapIntensity: 1.45,
  });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), frameMat);
  chassis.position.z = h * 0.5;
  g.add(chassis);

  const screen = new THREE.Mesh(new THREE.PlaneGeometry(w - 5.5, h - 7), screenMat);
  screen.position.set(0, -d * 0.5 - 0.18, h * 0.5);
  screen.rotation.x = Math.PI * 0.5;
  g.add(screen);

  const camIsland = new THREE.Mesh(
    new THREE.BoxGeometry(24, 2.4, 26),
    new THREE.MeshStandardMaterial({ color: "#1c2026", roughness: 0.22, metalness: 0.84 }),
  );
  camIsland.position.set(-w * 0.24, d * 0.5 + 1.0, h * 0.82);
  g.add(camIsland);

  for (const dz of [-6, 6]) {
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(4.5, 4.5, 1.8, 18),
      new THREE.MeshPhysicalMaterial({ color: "#0b0e14", roughness: 0.06, clearcoat: 1 }),
    );
    lens.position.set(-w * 0.24, d * 0.5 + 2.2, h * 0.82 + dz);
    g.add(lens);
  }

  return g;
}

export function registerDefaultProceduralProps(resolver: PropAssetResolver): void {
  resolver.registerFallback("mug", buildMug);
  resolver.registerFallback("book", buildBook);
  resolver.registerFallback("paper_lantern", buildPaperLantern);
  resolver.registerFallback("desk_lamp", buildDeskLamp);
  resolver.registerFallback("desk_plant", buildDeskPlant);
  resolver.registerFallback("toy_car", buildToyCar);
  resolver.registerFallback("phone", buildPhone);
}
