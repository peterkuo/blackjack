import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inSpade(x, y) {
  const sx = x * 1.38;
  const sy = (y - 0.02) * 1.38;
  const a = sx * sx + sy * sy - 0.56;
  const invHeart = a * a * a - sx * sx * (-sy) * (-sy) * (-sy) * 1.1;
  const stem = Math.abs(sx) < 0.14 + Math.max(0, sy - 0.1) * 0.45 && sy > 0.08 && sy < 0.72;
  return invHeart < 0 || stem;
}

function inHeart(x, y) {
  const sx = x * 1.42;
  const sy = -y * 1.42 + 0.08;
  const a = sx * sx + sy * sy - 0.58;
  return (a * a * a - sx * sx * sy * sy * sy * 1.05) < 0;
}

function inDigit21(u, v) {
  // Minimalist geometric "21" emblem inside bottom gold badge
  // Digit "2" around u in [0.39..0.48], v in [0.71..0.81]
  const tx = (u - 0.435) / 0.045;
  const ty = (v - 0.76) / 0.052;
  const topBar2 = ty > -1.0 && ty < -0.62 && tx > -0.9 && tx < 0.9;
  const rightBar2 = tx > 0.52 && tx < 0.9 && ty > -1.0 && ty < 0.05;
  const midBar2 = ty > -0.18 && ty < 0.18 && tx > -0.9 && tx < 0.9;
  const leftBar2 = tx > -0.9 && tx < -0.52 && ty > -0.05 && ty < 1.0;
  const botBar2 = ty > 0.62 && ty < 1.0 && tx > -0.9 && tx < 0.9;
  const is2 = topBar2 || rightBar2 || midBar2 || leftBar2 || botBar2;
  // Digit "1" around u in [0.52..0.59]
  const ox = (u - 0.555) / 0.038;
  const oy = (v - 0.76) / 0.052;
  const stem1 = ox > -0.22 && ox < 0.25 && oy > -1.0 && oy < 1.0;
  const serif1 = ox > -0.65 && ox < 0.25 && oy > -0.95 && oy < -0.62;
  const base1 = ox > -0.68 && ox < 0.68 && oy > 0.64 && oy < 1.0;
  return is2 || stem1 || serif1 || base1;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2c, 0x52, 0x43];
  const bgDark = [0x1b, 0x34, 0x2a];
  const ivory = [0xfb, 0xf9, 0xf4];
  const linen = [0xed, 0xe7, 0xda];
  const border = [0xc9, 0xc0, 0xae];
  const ink = [0x22, 0x20, 0x1d];
  const crimson = [0xb8, 0x32, 0x27];
  const gold = [0xe5, 0xb8, 0x55];
  const goldDark = [0x28, 0x40, 0x35];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.62,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.62,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.62
          ];

          // Subtle Blackjack felt arc
          const arcD = Math.hypot(u - 0.5, (v - 0.14) / 0.92);
          if (Math.abs(arcD - 0.66) < 0.015) col = [col[0] + 22, col[1] + 26, col[2] + 16];

          // Left tilted card (J/K♥)
          const [lx, ly] = rot(u, v, 0.39, 0.45, -14);
          const dL = roundedRect(lx, ly, 0.39, 0.45, 0.19, 0.27, 0.036);
          if (dL < 0) {
            col = dL > -0.011 ? border : linen;
            if (inHeart((lx - 0.39) / 0.15, (ly - 0.46) / 0.15)) col = crimson;
            if (inHeart((lx - 0.275) / 0.055, (ly - 0.275) / 0.055)) col = crimson;
          }

          // Right tilted card (A♠)
          const [rx, ry] = rot(u, v, 0.59, 0.43, 13);
          const dSh = roundedRect(rx - 0.014, ry - 0.018, 0.59, 0.43, 0.19, 0.27, 0.036);
          if (dSh < 0 && roundedRect(rx, ry, 0.59, 0.43, 0.19, 0.27, 0.036) >= 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          const dR = roundedRect(rx, ry, 0.59, 0.43, 0.19, 0.27, 0.036);
          if (dR < 0) {
            col = dR > -0.011 ? border : ivory;
            if (inSpade((rx - 0.59) / 0.15, (ry - 0.44) / 0.15)) col = ink;
            if (inSpade((rx - 0.475) / 0.055, (ry - 0.26) / 0.055)) col = ink;
          }

          // Gold "21" chip badge overlapping bottom-center
          const bd = roundedRect(u, v, 0.5, 0.76, 0.175, 0.10, 0.085);
          if (bd < 0) {
            if (bd > -0.012) col = [0x1c, 0x26, 0x21];
            else if (bd > -0.025) col = gold;
            else col = goldDark;
            if (inDigit21(u, v)) col = gold;
          }

          rAcc += Math.min(255, Math.max(0, col[0]));
          gAcc += Math.min(255, Math.max(0, col[1]));
          bAcc += Math.min(255, Math.max(0, col[2]));
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated blackjack icons: 180, 192, 512');
