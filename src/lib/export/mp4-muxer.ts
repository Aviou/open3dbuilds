// Zero-Dependency ISO BMFF H.264 MP4 Muxer + Browser WebCodecs Canvas Video Recorder.
// Writes a fast-start (`ftyp` + `moov` before `mdat`) MP4 file directly in the browser so
// users can save turntable / Try-it / Build-it clips without FFmpeg or server uploads.

export interface AvcEncodedSample {
  data: Uint8Array;
  durationTicks: number;
  isKey: boolean;
}

function u32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function u16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, false);
  return b;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
  const body = concatBytes(...payloads);
  return concatBytes(u32(8 + body.byteLength), ascii(type), body);
}

function fullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([version & 0xff, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]);
  return box(type, vf, ...payloads);
}

/**
 * Muxes H.264 Annex-B / AVCC encoded samples into a standards-compliant fast-start MP4 file
 * (`ftyp` + `moov` before `mdat`).
 */
export function buildMp4FromAvcSamples(opts: {
  width: number;
  height: number;
  timescale?: number;
  avcDescription: Uint8Array;
  samples: AvcEncodedSample[];
}): Uint8Array {
  const timescale = opts.timescale ?? 90_000;
  const totalDuration = opts.samples.reduce((acc, s) => acc + s.durationTicks, 0);

  const ftyp = box("ftyp", ascii("isom"), u32(0x200), ascii("isomiso2avc1mp41"));

  const mvhd = fullBox(
    "mvhd",
    0,
    0,
    u32(0), // creation
    u32(0), // mod
    u32(timescale),
    u32(totalDuration),
    u32(0x00010000), // rate 1.0
    u16(0x0100), // volume 1.0
    new Uint8Array(10),
    // unity 3x3 matrix
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
    new Uint8Array(24),
    u32(2), // next_track_ID
  );

  const tkhd = fullBox(
    "tkhd",
    0,
    3, // track enabled & in movie
    u32(0),
    u32(0),
    u32(1), // track_ID
    u32(0),
    u32(totalDuration),
    new Uint8Array(8),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
    u32((opts.width << 16) >>> 0),
    u32((opts.height << 16) >>> 0),
  );

  const mdhd = fullBox(
    "mdhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u16(0x55c4), // und
    u16(0),
  );

  const hdlr = fullBox(
    "hdlr",
    0,
    0,
    u32(0),
    ascii("vide"),
    new Uint8Array(12),
    ascii("VideoHandler\0"),
  );

  const vmhd = fullBox("vmhd", 0, 1, new Uint8Array(8));
  const dref = fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1));
  const dinf = box("dinf", dref);

  const avcC = box("avcC", opts.avcDescription);
  const avc1 = box(
    "avc1",
    new Uint8Array(6),
    u16(1), // data_reference_index
    new Uint8Array(16),
    u16(opts.width),
    u16(opts.height),
    u32(0x00480000), // 72 dpi
    u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32), // compressor name
    u16(0x0018), // depth 24
    u16(0xffff),
    avcC,
  );
  const stsd = fullBox("stsd", 0, 0, u32(1), avc1);

  // Build run-length stts
  const sttsRuns: Array<{ count: number; delta: number }> = [];
  for (const s of opts.samples) {
    const last = sttsRuns[sttsRuns.length - 1];
    if (last && last.delta === s.durationTicks) last.count++;
    else sttsRuns.push({ count: 1, delta: s.durationTicks });
  }
  const stts = fullBox(
    "stts",
    0,
    0,
    u32(sttsRuns.length),
    ...sttsRuns.flatMap((r) => [u32(r.count), u32(r.delta)]),
  );

  const keyIndices: number[] = [];
  opts.samples.forEach((s, i) => {
    if (s.isKey) keyIndices.push(i + 1);
  });
  const stss = fullBox("stss", 0, 0, u32(keyIndices.length), ...keyIndices.map(u32));

  const stsc = fullBox("stsc", 0, 0, u32(1), u32(1), u32(opts.samples.length), u32(1));
  const stsz = fullBox(
    "stsz",
    0,
    0,
    u32(0),
    u32(opts.samples.length),
    ...opts.samples.map((s) => u32(s.data.byteLength)),
  );

  // Build moov twice so chunk offset `stco` points accurately to `mdat` payload start
  const makeMoov = (mdatPayloadOffset: number) => {
    const stco = fullBox("stco", 0, 0, u32(1), u32(mdatPayloadOffset));
    const stbl = box("stbl", stsd, stts, stss, stsc, stsz, stco);
    const minf = box("minf", vmhd, dinf, stbl);
    const mdia = box("mdia", mdhd, hdlr, minf);
    const trak = box("trak", tkhd, mdia);
    return box("moov", mvhd, trak);
  };

  const probeMoov = makeMoov(0);
  const mdatPayloadOffset = ftyp.byteLength + probeMoov.byteLength + 8;
  const finalMoov = makeMoov(mdatPayloadOffset);
  const mdat = box("mdat", ...opts.samples.map((s) => s.data));

  return concatBytes(ftyp, finalMoov, mdat);
}

/**
 * Records a live WebGL `<canvas>` offline into an H.264 `.mp4` via browser WebCodecs
 * (`VideoEncoder` + `VideoFrame`), falling back cleanly to `MediaRecorder` WebM if
 * WebCodecs is unavailable in the browser.
 */
export async function recordCanvasClip(
  canvas: HTMLCanvasElement,
  opts?: { durationSec?: number; fps?: number; onProgress?: (pct: number) => void },
): Promise<{ blob: Blob; ext: "mp4" | "webm" }> {
  const fps = opts?.fps ?? 30;
  const durationSec = opts?.durationSec ?? 4;
  const totalFrames = Math.max(10, Math.round(fps * durationSec));
  const width = canvas.width & ~1;
  const height = canvas.height & ~1;

  if (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined" && width >= 64 && height >= 64) {
    const samples: AvcEncodedSample[] = [];
    let avcDescription: Uint8Array | null = null;
    const ticksPerFrame = Math.round(90_000 / fps);

    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (!avcDescription && meta?.decoderConfig?.description) {
          const desc = meta.decoderConfig.description;
          avcDescription =
            desc instanceof ArrayBuffer
              ? new Uint8Array(desc)
              : ArrayBuffer.isView(desc)
                ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
                : null;
        }
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        samples.push({
          data: buf,
          durationTicks: ticksPerFrame,
          isKey: chunk.type === "key",
        });
      },
      error: () => {},
    });

    const codecs = ["avc1.640028", "avc1.4d0028", "avc1.42e01f"];
    let configured = false;
    for (const codec of codecs) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate: 8_000_000,
          framerate: fps,
        });
        if (support.supported) {
          encoder.configure({ codec, width, height, bitrate: 8_000_000, framerate: fps });
          configured = true;
          break;
        }
      } catch {
        // Try next H.264 profile
      }
    }

    if (configured) {
      for (let i = 0; i < totalFrames; i++) {
        const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1_000_000) / fps) });
        encoder.encode(frame, { keyFrame: i % fps === 0 });
        frame.close();
        opts?.onProgress?.(Math.round(((i + 1) / totalFrames) * 100));
        await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
      }
      await encoder.flush();
      encoder.close();

      if (avcDescription && samples.length > 0) {
        const mp4Bytes = buildMp4FromAvcSamples({
          width,
          height,
          timescale: 90_000,
          avcDescription,
          samples,
        });
        const ab = new ArrayBuffer(mp4Bytes.byteLength);
        new Uint8Array(ab).set(mp4Bytes);
        return { blob: new Blob([ab], { type: "video/mp4" }), ext: "mp4" };
      }
    }
  }

  // Graceful fallback to MediaRecorder WebM when WebCodecs H.264 isn't supported
  if (typeof MediaRecorder !== "undefined" && typeof canvas.captureStream === "function") {
    const stream = canvas.captureStream(fps);
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType: "video/webm" });
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    const done = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
    });
    rec.start();
    await new Promise((r) => setTimeout(r, durationSec * 1000));
    rec.stop();
    return { blob: await done, ext: "webm" };
  }

  throw new Error("Video recording is not supported in this browser.");
}
