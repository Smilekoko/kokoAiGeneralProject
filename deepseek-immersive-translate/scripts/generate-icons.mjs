import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// CRC32 table for valid PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Draw clean bilingual "文 / A" + spark emblem in normalized [-1, 1] space
function glyphCoverage(nx, ny) {
  const stroke = 0.082;
  // Upper-left "文" (simplified geometric strokes)
  const segs = [
    // Top dot of 文
    [-0.36, -0.58, -0.34, -0.47],
    // Horizontal bar of 文
    [-0.62, -0.38, -0.08, -0.38],
    // Left diagonal of 文
    [-0.22, -0.38, -0.58, 0.08],
    // Right diagonal of 文
    [-0.48, -0.26, -0.10, 0.06],

    // Lower-right "A"
    [0.34, -0.08, 0.08, 0.58],
    [0.34, -0.08, 0.60, 0.58],
    [0.18, 0.36, 0.50, 0.36],

    // Subtle bilingual connector arc/arrow dots
    [-0.50, 0.42, -0.20, 0.42],
    [-0.28, 0.33, -0.18, 0.42],
    [-0.28, 0.51, -0.18, 0.42]
  ];

  let minD = 999;
  for (const [ax, ay, bx, by] of segs) {
    const d = distToSegment(nx, ny, ax, ay, bx, by);
    if (d < minD) minD = d;
  }

  // Top-right DeepSeek 4-point star sparkle
  const sx = nx - 0.46;
  const sy = ny + 0.44;
  const starDist = Math.abs(sx) + Math.abs(sy) - 0.16;
  const starAccent = Math.max(starDist, Math.min(Math.abs(sx), Math.abs(sy)) - 0.045);

  const glyphInside = minD <= stroke || starAccent <= 0;
  return glyphInside ? 1 : 0;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 MSAA for silky anti-aliasing
  const invSamples = 1 / (samples * samples);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const nx = u * 2 - 1;
          const ny = v * 2 - 1;

          // Rounded square container
          const dBox = sdRoundedBox(nx, ny, 0.92, 0.92, 0.42);
          if (dBox > 0) continue;

          // Smooth gradient: DeepSeek electric indigo -> royal blue
          const t = Math.max(0, Math.min(1, u * 0.45 + v * 0.65));
          let r = 86 * (1 - t) + 39 * t;
          let g = 120 * (1 - t) + 65 * t;
          let b = 255 * (1 - t) + 216 * t;

          // Subtle top-left specular glow
          const glow = Math.max(0, 1 - Math.hypot(nx + 0.45, ny + 0.5) * 0.9);
          r = Math.min(255, r + glow * 28);
          g = Math.min(255, g + glow * 28);
          b = Math.min(255, b + glow * 16);

          // Crisp inner border highlight
          if (dBox > -0.055) {
            r = Math.min(255, r + 26);
            g = Math.min(255, g + 26);
            b = Math.min(255, b + 20);
          }

          if (glyphCoverage(nx, ny)) {
            r = 255;
            g = 255;
            b = 255;
          }

          rAcc += r;
          gAcc += g;
          bAcc += b;
          aAcc += 255;
        }
      }

      const idx = (y * size + x) * 4;
      if (aAcc > 0) {
        const count = aAcc / 255;
        rgba[idx] = Math.round(rAcc / count);
        rgba[idx + 1] = Math.round(gAcc / count);
        rgba[idx + 2] = Math.round(bAcc / count);
        rgba[idx + 3] = Math.round(aAcc * invSamples);
      }
    }
  }

  return encodePng(size, size, rgba);
}

export function generateIcons(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const sizes = [16, 32, 48, 128];
  for (const size of sizes) {
    const png = renderIcon(size);
    fs.writeFileSync(path.join(targetDir, `icon${size}.png`), png);
  }
}

if (process.argv[1] && process.argv[1].endsWith('generate-icons.mjs')) {
  const outDir = path.resolve(process.cwd(), 'src/icons');
  generateIcons(outDir);
  console.log('Generated icons in', outDir);
}
