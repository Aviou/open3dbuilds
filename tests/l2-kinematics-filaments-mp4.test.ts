import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildArticulatedMujocoXml,
  composeCustomKinematics,
} from "@/lib/kernel/custom-kinematics";
import { FILAMENT_CATALOG, findNearestFilament, getFilamentById } from "@/lib/filaments/catalog";
import {
  blendTopologyPositions,
  computeAffineSliderPreviewScale,
} from "@/lib/viewport/live-slider-preview";
import { buildMp4FromAvcSamples } from "@/lib/export/mp4-muxer";
import type { CustomJointSpec, PartInstance } from "@/workers/protocol";

describe("L2 custom kinematics, articulated MuJoCo MJCF, filaments, live slider preview & MP4 muxer", () => {
  it("composes hierarchical parent->child hinge and slide transforms accurately", () => {
    const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const instances: PartInstance[] = [
      { bodyId: "base", partId: "base", name: "Base", matrix16: identity(), colorHex: "#2d3035", material: "pla", materialLabel: "PLA", explodeDir: [0, 0, 0] },
      { bodyId: "arm1", partId: "arm1", name: "Lower Arm", matrix16: identity(), colorHex: "#4b79b5", material: "pla", materialLabel: "PLA", explodeDir: [0, 0, 10] },
      { bodyId: "tip", partId: "tip", name: "Sliding Tip", matrix16: identity(), colorHex: "#c4694b", material: "pla", materialLabel: "PLA", explodeDir: [0, 0, 20] },
    ];
    const joints: CustomJointSpec[] = [
      { id: "j1", label: "Shoulder", partId: "arm1", kind: "hinge", axis: [0, 0, 1], pivotMm: [0, 0, 0], minVal: -90, maxVal: 90, defaultVal: 0, unit: "deg" },
      { id: "j2", label: "Extension", partId: "tip", parentPartId: "arm1", kind: "slide", axis: [1, 0, 0], pivotMm: [0, 0, 0], minVal: 0, maxVal: 50, defaultVal: 0, unit: "mm" },
    ];

    // Rotate arm1 by +90° around Z and slide tip by +20 mm along local X -> tip should move to (0, +20, 0)!
    const composed = composeCustomKinematics(instances, joints, { j1: 90, j2: 20 });
    const tipMat = composed.get("tip")!;
    assert.ok(Math.abs(tipMat[12] - 0) < 1e-4, `Expected tip X ≈ 0, got ${tipMat[12]}`);
    assert.ok(Math.abs(tipMat[13] - 20) < 1e-4, `Expected tip Y ≈ 20, got ${tipMat[13]}`);

    const xml = buildArticulatedMujocoXml(
      [
        { partId: "base", name: "Base", massGrams: 120, bbox: [-30, -30, 0, 30, 30, 10] },
        { partId: "arm1", name: "Lower Arm", massGrams: 45, bbox: [-5, -5, 10, 5, 5, 60] },
        { partId: "tip", name: "Sliding Tip", massGrams: 20, bbox: [-4, -4, 60, 4, 4, 80] },
      ],
      joints,
    );
    assert.match(xml, /<joint name="j_arm1" type="hinge"/);
    assert.match(xml, /<joint name="j_tip" type="slide"/);
  });

  it("provides SpoolmanDB-aligned filament catalog with perceptual color matching", () => {
    assert.ok(FILAMENT_CATALOG.length >= 16);
    const terracotta = getFilamentById("bambu-matte-terracotta");
    assert.equal(terracotta?.brand, "Bambu Lab");
    assert.ok(terracotta!.densityGcm3 > 1.2);
    const nearest = findNearestFilament("#c56a4c");
    assert.equal(nearest.id, "bambu-matte-terracotta");
  });

  it("blends same-topology vertex positions and computes affine preview scales for sliders", () => {
    const a = new Float32Array([0, 0, 0, 10, 0, 0]);
    const b = new Float32Array([0, 0, 0, 20, 0, 0]);
    const mid = blendTopologyPositions(a, 10, b, 20, 15);
    assert.ok(mid);
    assert.equal(mid[3], 15);
    assert.equal(blendTopologyPositions(a, 10, new Float32Array([0, 0, 0]), 20, 15), null);

    assert.deepEqual(computeAffineSliderPreviewScale("baseWidth", 80, 120), [1.5, 1, 1]);
    assert.deepEqual(computeAffineSliderPreviewScale("totalHeight", 50, 75), [1, 1, 1.5]);
    assert.deepEqual(computeAffineSliderPreviewScale("scale", 1, 1.25), [1.25, 1.25, 1.25]);
  });

  it("muxes fast-start ISO BMFF MP4 bytes with ftyp + moov before mdat", () => {
    const avcDesc = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xee]);
    const sample1 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x65, 0x88, 0x84, 0x21]);
    const sample2 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x41, 0x9a, 0x22, 0x10]);
    const mp4 = buildMp4FromAvcSamples({
      width: 1280,
      height: 720,
      timescale: 90_000,
      avcDescription: avcDesc,
      samples: [
        { data: sample1, durationTicks: 3000, isKey: true },
        { data: sample2, durationTicks: 3000, isKey: false },
      ],
    });
    const text = new TextDecoder("latin1").decode(mp4);
    const ftypIdx = text.indexOf("ftyp");
    const moovIdx = text.indexOf("moov");
    const mdatIdx = text.indexOf("mdat");
    assert.ok(ftypIdx >= 4 && moovIdx > ftypIdx && mdatIdx > moovIdx, "MP4 must place ftyp -> moov -> mdat (fast-start)");
    assert.ok(text.includes("avcC"), "MP4 must contain avcC box");
  });
});
