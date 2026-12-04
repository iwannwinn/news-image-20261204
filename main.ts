// The World Today — 4 December 2026. Pure Node 22 stdlib: hand-rolled
// bitmap font + PNG encoder. Deterministic: no network, no randomness,
// no clock. Writes one 1024x1024 PNG to MAKEFUN_OUTPUT_DIR ?? '/output'.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// ---------- PNG ----------
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w: number, h: number, rgb: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    rgb.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Framebuffer ----------
const W = 1024, H = 1024;
const fb = Buffer.alloc(W * H * 3);
type RGB = [number, number, number];
function px(x: number, y: number, c: RGB): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  fb[i] = c[0]; fb[i + 1] = c[1]; fb[i + 2] = c[2];
}
function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, x), x1 = Math.min(W, x + w);
  const y0 = Math.max(0, y), y1 = Math.min(H, y + h);
  for (let yy = y0; yy < y1; yy++)
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * W + xx) * 3;
      fb[i] = c[0]; fb[i + 1] = c[1]; fb[i + 2] = c[2];
    }
}
function disc(cx: number, cy: number, r: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) px(x, y, c);
    }
}
function sign(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (ax - cx) * (by - cy) - (bx - cx) * (ay - cy);
}
function tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
  const d = sign(x0, y0, x1, y1, x2, y2);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const d0 = sign(x, y, x0, y0, x1, y1);
      const d1 = sign(x, y, x1, y1, x2, y2);
      const d2 = sign(x, y, x2, y2, x0, y0);
      const inside = d < 0
        ? (d0 <= 0 && d1 <= 0 && d2 <= 0)
        : (d0 >= 0 && d1 >= 0 && d2 >= 0);
      if (inside) px(x, y, c);
    }
}

// ---------- Bitmap font (5x7, rows as 5-bit numbers, MSB = left pixel) ----------
const FONT: Record<string, number[]> = {};
Object.assign(FONT, {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '"': [10, 10, 10, 0, 0, 0, 0],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '$': [4, 15, 20, 14, 5, 30, 4],
  '%': [24, 25, 2, 4, 8, 19, 3],
  '&': [12, 18, 20, 8, 21, 18, 13],
  "'": [4, 4, 8, 0, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '*': [4, 21, 14, 21, 4, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  ',': [0, 0, 0, 0, 12, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  ':': [0, 12, 12, 0, 12, 12, 0],
  ';': [0, 12, 12, 0, 12, 4, 8],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '@': [14, 17, 23, 21, 23, 16, 14],
  'A': [14, 17, 17, 31, 17, 17, 17],
  'B': [30, 17, 17, 30, 17, 17, 30],
  'C': [14, 17, 16, 16, 16, 17, 14],
  'D': [30, 17, 17, 17, 17, 17, 30],
  'E': [31, 16, 16, 30, 16, 16, 31],
  'F': [31, 16, 16, 30, 16, 16, 16],
  'G': [14, 17, 16, 23, 17, 17, 15],
  'H': [17, 17, 17, 31, 17, 17, 17],
  'I': [14, 4, 4, 4, 4, 4, 14],
  'J': [7, 2, 2, 2, 2, 18, 12],
  'K': [17, 18, 20, 24, 20, 18, 17],
  'L': [16, 16, 16, 16, 16, 16, 31],
  'M': [17, 27, 21, 21, 17, 17, 17],
});

Object.assign(FONT, {
  'N': [17, 25, 21, 19, 17, 17, 17],
  'O': [14, 17, 17, 17, 17, 17, 14],
  'P': [30, 17, 17, 30, 16, 16, 16],
  'Q': [14, 17, 17, 17, 21, 18, 13],
  'R': [30, 17, 17, 30, 20, 18, 17],
  'S': [15, 16, 16, 14, 1, 1, 30],
  'T': [31, 4, 4, 4, 4, 4, 4],
  'U': [17, 17, 17, 17, 17, 17, 14],
  'V': [17, 17, 17, 17, 17, 10, 4],
  'W': [17, 17, 17, 21, 21, 21, 10],
  'X': [17, 17, 10, 4, 10, 17, 17],
  'Y': [17, 17, 10, 4, 4, 4, 4],
  'Z': [31, 1, 2, 4, 8, 16, 31],
  '[': [14, 8, 8, 8, 8, 8, 14],
  '\\': [16, 8, 8, 4, 2, 2, 1],
  ']': [14, 2, 2, 2, 2, 2, 14],
  '^': [4, 10, 17, 0, 0, 0, 0],
  '_': [0, 0, 0, 0, 0, 0, 31],
  '`': [4, 4, 8, 0, 0, 0, 0],
  'a': [0, 0, 14, 1, 15, 17, 15],
  'b': [16, 16, 30, 17, 17, 17, 30],
  'c': [0, 0, 14, 17, 16, 17, 14],
  'd': [1, 1, 15, 17, 17, 17, 15],
  'e': [0, 0, 14, 17, 31, 16, 14],
  'f': [6, 8, 8, 30, 8, 8, 8],
  'g': [0, 15, 17, 17, 15, 1, 14],
  'h': [16, 16, 30, 17, 17, 17, 17],
  'i': [4, 0, 12, 4, 4, 4, 14],
  'j': [2, 0, 6, 2, 2, 18, 12],
  'k': [16, 16, 18, 20, 24, 20, 18],
  'l': [12, 4, 4, 4, 4, 4, 14],
  'm': [0, 0, 26, 21, 21, 21, 21],
  'n': [0, 0, 30, 17, 17, 17, 17],
  'o': [0, 0, 14, 17, 17, 17, 14],
  'p': [0, 0, 30, 17, 17, 30, 16],
  'q': [0, 0, 15, 17, 17, 15, 1],
  'r': [0, 0, 22, 25, 16, 16, 16],
  's': [0, 0, 15, 16, 14, 1, 30],
  't': [8, 8, 30, 8, 8, 9, 6],
  'u': [0, 0, 17, 17, 17, 19, 13],
  'v': [0, 0, 17, 17, 17, 10, 4],
  'w': [0, 0, 17, 17, 21, 21, 10],
  'x': [0, 0, 17, 10, 4, 10, 17],
  'y': [0, 0, 17, 17, 15, 1, 14],
  'z': [0, 0, 31, 2, 4, 8, 31],
  '{': [6, 8, 8, 28, 8, 8, 6],
  '|': [4, 4, 4, 4, 4, 4, 4],
  '}': [12, 2, 2, 7, 2, 2, 12],
  '~': [0, 0, 8, 21, 18, 0, 0],
});

// ---------- Text ----------
function drawChar(ch: string, x: number, y: number, s: number, c: RGB): void {
  const g = FONT[ch] ?? FONT['?'];
  for (let row = 0; row < 7; row++) {
    const bits = g[row];
    for (let col = 0; col < 5; col++) {
      if ((bits >> (4 - col)) & 1) {
        for (let dy = 0; dy < s; dy++)
          for (let dx = 0; dx < s; dx++) px(x + col * s + dx, y + row * s + dy, c);
      }
    }
  }
}
function charW(s: number): number { return 6 * s; }
function textW(t: string, s: number): number {
  return t.length === 0 ? 0 : t.length * charW(s) - s;
}
function drawText(t: string, x: number, y: number, s: number, c: RGB): number {
  let cx = x;
  for (const ch of t) { drawChar(ch, cx, y, s, c); cx += charW(s); }
  return cx - x - (t.length ? s : 0);
}
function drawTextC(t: string, cx: number, y: number, s: number, c: RGB): void {
  drawText(t, Math.round(cx - textW(t, s) / 2), y, s, c);
}
function wrapText(t: string, s: number, maxW: number): string[] {
  const words = t.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? cur + ' ' + w : w;
    if (textW(cand, s) <= maxW || !cur) cur = cand;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function drawPara(lines: string[], x: number, y: number, s: number, leading: number, c: RGB): number {
  let yy = y;
  for (const ln of lines) { drawText(ln, x, yy, s, c); yy += 7 * s + leading; }
  return yy;
}

// ---------- Palette ----------
const PAPER: RGB = [247, 243, 232];
const INK: RGB = [26, 26, 26];
const RED: RGB = [179, 49, 42];
const GOLD: RGB = [201, 162, 39];
const NAVY: RGB = [31, 58, 95];
const SKY: RGB = [223, 232, 240];
const RIDGE_FAR: RGB = [122, 154, 181];
const RIDGE_MID: RGB = [74, 107, 138];
const RIDGE_NEAR: RGB = [46, 74, 107];
const FOREST: RGB = [45, 74, 47];
const SMOKE: RGB = [154, 160, 166];
const SMOKE_LT: RGB = [176, 181, 186];
const FIRE: RGB = [217, 123, 41];
const EMBER: RGB = [179, 49, 42];
const TOWN_A: RGB = [107, 114, 128];
const TOWN_B: RGB = [138, 127, 106];
const TOWN_C: RGB = [90, 90, 90];
const SUN: RGB = [232, 200, 90];

// ---------- Scene: Papua highlands, Wamena valley ----------
function drawScene(x: number, y: number, w: number, h: number): void {
  rect(x, y, w, h, SKY);
  disc(x + w - 90, y + 52, 30, SUN);
  disc(x + 120, y + 60, 26, [255, 255, 255]);
  disc(x + 150, y + 52, 34, [255, 255, 255]);
  disc(x + 185, y + 62, 22, [255, 255, 255]);
  disc(x + 620, y + 44, 20, [255, 255, 255]);
  disc(x + 645, y + 38, 26, [255, 255, 255]);
  const base = y + h;
  // far ridge
  tri(x, base, x + 180, y + 120, x + 360, base, RIDGE_FAR);
  tri(x + 260, base, x + 470, y + 90, x + 700, base, RIDGE_FAR);
  tri(x + 600, base, x + 800, y + 110, x + w, base, RIDGE_FAR);
  // mid ridge
  tri(x, base, x + 150, y + 170, x + 320, base, RIDGE_MID);
  tri(x + 280, base, x + 520, y + 140, x + 780, base, RIDGE_MID);
  tri(x + 700, base, x + 880, y + 165, x + w, base, RIDGE_MID);
  // near ridge
  tri(x, base, x + 220, y + 215, x + 470, base, RIDGE_NEAR);
  tri(x + 420, base, x + 660, y + 200, x + w, base, RIDGE_NEAR);
  // valley town at the foot of the near ridge
  const ty = base - 62;
  const bw = 46;
  const cols = [TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B, TOWN_C, TOWN_A, TOWN_B];
  for (let i = 0; i < 19; i++) {
    const bx = x + 12 + i * (bw + 2);
    const bh = 26 + ((i * 37) % 26);
    rect(bx, ty + 62 - bh, bw, bh, cols[i]);
    rect(bx + 8, ty + 62 - bh + 8, 8, 10, GOLD);
    rect(bx + 26, ty + 62 - bh + 8, 8, 10, GOLD);
  }
  // fire glow at two spots in the town
  disc(x + 240, ty + 40, 12, FIRE);
  disc(x + 240, ty + 34, 7, EMBER);
  disc(x + 700, ty + 40, 11, FIRE);
  disc(x + 700, ty + 35, 6, EMBER);
  // smoke rising
  disc(x + 240, ty + 22, 14, SMOKE);
  disc(x + 252, ty - 6, 18, SMOKE_LT);
  disc(x + 238, ty - 34, 22, SMOKE);
  disc(x + 700, ty + 24, 13, SMOKE);
  disc(x + 712, ty - 2, 16, SMOKE_LT);
  disc(x + 700, ty - 28, 19, SMOKE);
  // forest foreground strip
  rect(x, base - 18, w, 18, FOREST);
  // frame
  rect(x, y, w, 3, INK);
  rect(x, y + h - 3, w, 3, INK);
  rect(x, y, 3, h, INK);
  rect(x + w - 3, y, 3, h, INK);
}

// ---------- Header ----------
function drawHeader(): void {
  drawTextC('THE WORLD TODAY', W / 2, 30, 6, INK);
  rect(40, 84, W - 80, 3, INK);
  rect(40, 90, W - 80, 2, GOLD);
  drawTextC('FRIDAY, 4 DECEMBER 2026', W / 2, 104, 2, INK);
}
function drawHeadline(): void {
  const y = 140;
  const pre = 'PAPUA RIOTS KILL ';
  const preW = textW(pre, 5);
  const numW = textW('62', 5);
  const total = preW + numW;
  const x0 = Math.round((W - total) / 2);
  drawText(pre, x0, y, 5, INK);
  drawText('62', x0 + preW, y, 5, RED);
  drawTextC('AS HOAX FUELS UNREST', W / 2, y + 44, 5, INK);
}
function drawSubhead(): void {
  const lines = wrapText(
    'Police say at least 62 people died and 69 were injured in two days of riots across Indonesia\'s Papua region, after a false report that 18 students had been killed.',
    2, W - 80);
  drawPara(lines, 40, 246, 2, 4, INK);
}

// ---------- Supporting columns ----------
function drawColumn(x: number, kicker: string, head: string, body: string): void {
  drawText(kicker, x, 640, 2, RED);
  const hl = wrapText(head, 2, 300);
  drawPara(hl, x, 664, 2, 4, INK);
  const bl = wrapText(body, 2, 300);
  drawPara(bl, x, 664 + hl.length * 18 + 10, 2, 4, INK);
}
function drawColumns(): void {
  drawColumn(40, 'VENEZUELA',
    'Gonzalez returns home after two years in exile',
    'The opposition leader landed in Caracas to crowds chanting for elections, greeted by Nobel laureate Machado.');
  drawColumn(362, 'TECH',
    'Nvidia chief admits chips were smuggled to China',
    'Jensen Huang told the US Senate he believes computers with Nvidia chips were smuggled, after hours of bipartisan grilling.');
  drawColumn(684, 'SOUTH KOREA',
    "Yoon's jail term cut to 23 years",
    "An appeals court reduced the ex-president's sentence over drones sent to North Korea before martial law.");
  // column dividers
  rect(351, 640, 2, 300, [200, 195, 180]);
  rect(673, 640, 2, 300, [200, 195, 180]);
}

// ---------- Main ----------
function main(): void {
  rect(0, 0, W, H, PAPER);
  drawHeader();
  drawHeadline();
  drawSubhead();
  drawScene(40, 312, W - 80, 300);
  rect(40, 624, W - 80, 2, INK);
  drawColumns();
  rect(40, 948, W - 80, 2, INK);
  drawTextC('GAZA: 500 TROOPS TO DEPLOY IN 60 DAYS | KYIV MOURNS 13 DEAD | OIL FALLS', W / 2, 962, 2, INK);
  const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(out, { recursive: true });
  writeFileSync(out + '/entry.png', encodePNG(W, H, fb));
}
main();
