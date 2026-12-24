// "The Portrait Pour" — a very serious Shiba barista pouring latte art
// that turns out to be a portrait of himself.
// One original picture, drawn entirely in code: a tiny rasterizer with
// 2x supersampling renders the scene, then a hand-rolled PNG encoder
// (node:zlib only) writes /output/entry.png at 1024x1024.
// Fully deterministic: same bytes on every run.

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const SS = 2; // supersample factor for smooth edges
const SW = W * SS;
const SH = H * SS;

type RGB = [number, number, number];

function hex(s: string): RGB {
  return [
    parseInt(s.slice(1, 3), 16),
    parseInt(s.slice(3, 5), 16),
    parseInt(s.slice(5, 7), 16),
  ];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

// ---------------------------------------------------------------- canvas
class Canvas {
  px: Uint8ClampedArray;
  constructor() {
    this.px = new Uint8ClampedArray(SW * SH * 3);
  }
  set(x: number, y: number, c: RGB, alpha = 1) {
    if (x < 0 || y < 0 || x >= SW || y >= SH) return;
    const i = (y * SW + x) * 3;
    if (alpha >= 1) {
      this.px[i] = c[0];
      this.px[i + 1] = c[1];
      this.px[i + 2] = c[2];
    } else {
      this.px[i] = Math.round(this.px[i] * (1 - alpha) + c[0] * alpha);
      this.px[i + 1] = Math.round(this.px[i + 1] * (1 - alpha) + c[1] * alpha);
      this.px[i + 2] = Math.round(this.px[i + 2] * (1 - alpha) + c[2] * alpha);
    }
  }
  // vertical gradient background, coordinates in output space
  vGradient(top: RGB, bottom: RGB) {
    for (let y = 0; y < SH; y++) {
      const c = mix(top, bottom, y / (SH - 1));
      for (let x = 0; x < SW; x++) this.set(x, y, c);
    }
  }
  // filled ellipse, output-space coords, optional rotation in radians
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, alpha = 1, rot = 0) {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const R = Math.max(rx, ry) * SS + 2;
    const x0 = Math.floor(cx * SS - R);
    const x1 = Math.ceil(cx * SS + R);
    const y0 = Math.floor(cy * SS - R);
    const y1 = Math.ceil(cy * SS + R);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x / SS - cx;
        const dy = y / SS - cy;
        const u = (dx * cos + dy * sin) / rx;
        const v = (-dx * sin + dy * cos) / ry;
        if (u * u + v * v <= 1) this.set(x, y, c, alpha);
      }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB, alpha = 1) {
    this.ellipse(cx, cy, r, r, c, alpha);
  }
  // ring (ellipse outline with thickness)
  ring(cx: number, cy: number, rx: number, ry: number, thick: number, c: RGB, alpha = 1) {
    const R = Math.max(rx, ry) * SS + thick * SS + 2;
    const x0 = Math.floor(cx * SS - R);
    const x1 = Math.ceil(cx * SS + R);
    const y0 = Math.floor(cy * SS - R);
    const y1 = Math.ceil(cy * SS + R);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x / SS - cx;
        const dy = y / SS - cy;
        const d = Math.sqrt((dx / rx) * (dx / rx) + (dy / ry) * (dy / ry));
        const approx = Math.abs(d - 1) * Math.min(rx, ry);
        if (approx <= thick / 2) this.set(x, y, c, alpha);
      }
    }
  }
  // filled polygon, output-space points
  poly(points: [number, number][], c: RGB, alpha = 1) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    const y0 = Math.max(0, Math.floor(minY * SS));
    const y1 = Math.min(SH - 1, Math.ceil(maxY * SS));
    for (let y = y0; y <= y1; y++) {
      const py = (y + 0.5) / SS;
      const xs: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        if ((ay <= py && by > py) || (by <= py && ay > py)) {
          xs.push(ax + ((py - ay) / (by - ay)) * (bx - ax));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xa = Math.max(0, Math.round(xs[i] * SS));
        const xb = Math.min(SW - 1, Math.round(xs[i + 1] * SS));
        for (let x = xa; x <= xb; x++) this.set(x, y, c, alpha);
      }
    }
  }
  // thick line with round caps
  line(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, alpha = 1) {
    const steps = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * SS));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, w / 2, c, alpha);
    }
  }
  // polyline through points, optionally tapering from w1 to w2
  path(points: [number, number][], w1: number, w2: number, c: RGB, alpha = 1) {
    let total = 0;
    const lens: number[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const l = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
      lens.push(l);
      total += l;
    }
    let done = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      const steps = Math.max(2, Math.ceil(lens[i] * SS));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const gt = total === 0 ? 0 : (done + lens[i] * t) / total;
        const w = w1 + (w2 - w1) * gt;
        this.circle(ax + (bx - ax) * t, ay + (by - ay) * t, w / 2, c, alpha);
      }
      done += lens[i];
    }
  }
  // smooth curve through control points (Catmull-Rom), tapered
  curve(points: [number, number][], w1: number, w2: number, c: RGB, alpha = 1) {
    const pts: [number, number][] = [];
    const ext = [points[0], ...points, points[points.length - 1]];
    for (let i = 1; i + 2 < ext.length; i++) {
      const p0 = ext[i - 1];
      const p1 = ext[i];
      const p2 = ext[i + 1];
      const p3 = ext[i + 2];
      const steps = 24;
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const x =
          0.5 *
          (2 * p1[0] +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
        const y =
          0.5 *
          (2 * p1[1] +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
        pts.push([x, y]);
      }
    }
    pts.push(points[points.length - 1]);
    this.path(pts, w1, w2, c, alpha);
  }
  // filled heart centered at cx,cy with width w
  heart(cx: number, cy: number, w: number, c: RGB, alpha = 1) {
    const r = w / 4;
    this.circle(cx - r, cy - r * 0.55, r * 1.06, c, alpha);
    this.circle(cx + r, cy - r * 0.55, r * 1.06, c, alpha);
    this.poly(
      [
        [cx - w / 2, cy - r * 0.35],
        [cx + w / 2, cy - r * 0.35],
        [cx, cy + w * 0.52],
      ],
      c,
      alpha,
    );
  }
  // downsample SSxSS box filter to final RGB buffer
  downsample(): Uint8ClampedArray {
    const out = new Uint8ClampedArray(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            const i = ((y * SS + dy) * SW + x * SS + dx) * 3;
            r += this.px[i];
            g += this.px[i + 1];
            b += this.px[i + 2];
          }
        }
        const n = SS * SS;
        const o = (y * W + x) * 3;
        out[o] = Math.round(r / n);
        out[o + 1] = Math.round(g / n);
        out[o + 2] = Math.round(b / n);
      }
    }
    return out;
  }
}

// ------------------------------------------------------------------- PNG
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgb: Uint8ClampedArray): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  // raw scanlines, filter type 1 (Sub) — compresses flat shapes well
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const rowStart = y * (1 + W * 3);
    raw[rowStart] = 1;
    for (let x = 0; x < W; x++) {
      const src = (y * W + x) * 3;
      const dst = rowStart + 1 + x * 3;
      for (let ch = 0; ch < 3; ch++) {
        const left = x > 0 ? rgb[src - 3 + ch] : 0;
        raw[dst + ch] = (rgb[src + ch] - left) & 0xff;
      }
    }
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ scene
const C = {
  creamBg: hex("#f8ecd9"),
  creamBgLow: hex("#f1dab8"),
  disc: hex("#f4c48d"),
  discInner: hex("#f8d3a5"),
  fur: hex("#e08a3c"),
  furDark: hex("#c46f2a"),
  furDeep: hex("#8a4f1d"),
  cream: hex("#fff3e0"),
  pink: hex("#efa3a3"),
  tongue: hex("#f28ba8"),
  ink: hex("#3a2a22"),
  teal: hex("#2e7f7a"),
  tealDark: hex("#22635f"),
  tealDeep: hex("#1a4d4a"),
  shirt: hex("#fdfaf4"),
  coral: hex("#e4572e"),
  steel: hex("#c9d1d6"),
  steelDark: hex("#8fa0a8"),
  coffee: hex("#6b3f22"),
  crema: hex("#a9743f"),
  foam: hex("#f6e7c8"),
  wood: hex("#b07a45"),
  woodDark: hex("#8d5a30"),
  woodDeep: hex("#754824"),
};

function pawPrint(cv: Canvas, cx: number, cy: number, s: number, c: RGB, alpha = 1) {
  cv.ellipse(cx, cy + s * 0.32, s * 0.52, s * 0.42, c, alpha);
  cv.ellipse(cx - s * 0.62, cy - s * 0.18, s * 0.24, s * 0.34, c, alpha, -0.35);
  cv.ellipse(cx - s * 0.22, cy - s * 0.42, s * 0.24, s * 0.36, c, alpha, -0.1);
  cv.ellipse(cx + s * 0.22, cy - s * 0.42, s * 0.24, s * 0.36, c, alpha, 0.1);
  cv.ellipse(cx + s * 0.62, cy - s * 0.18, s * 0.24, s * 0.34, c, alpha, 0.35);
}

function bean(cv: Canvas, cx: number, cy: number, s: number, rot: number) {
  cv.ellipse(cx, cy, s, s * 0.72, C.coffee, 1, rot);
  const dx = Math.cos(rot) * s * 0.8;
  const dy = Math.sin(rot) * s * 0.8;
  cv.curve(
    [
      [cx - dx, cy - dy],
      [cx - dy * 0.35, cy + dx * 0.35],
      [cx + dy * 0.35, cy - dx * 0.35],
      [cx + dx, cy + dy],
    ],
    3.4,
    3.4,
    hex("#4a2a14"),
  );
}

function drawScene(cv: Canvas) {
  // ---- backdrop: warm café wall, big sun disc, pendant lamps
  cv.vGradient(C.creamBg, C.creamBgLow);
  cv.circle(520, 462, 408, C.disc);
  cv.circle(520, 462, 362, C.discInner);
  cv.ring(520, 462, 408, 408, 5, hex("#e8ab6d"));

  for (const lx of [138, 888]) {
    cv.circle(lx, 208, 86, hex("#ffd9a0"), 0.35);
    cv.line(lx, 0, lx, 128, 6, C.ink);
    cv.poly(
      [
        [lx - 58, 196],
        [lx + 58, 196],
        [lx + 26, 126],
        [lx - 26, 126],
      ],
      C.tealDark,
    );
    cv.ellipse(lx, 198, 58, 12, C.tealDeep);
    cv.circle(lx, 206, 17, hex("#ffe3ae"));
  }

  // little menu board with a paw print, top right of the disc
  cv.poly(
    [
      [806, 258],
      [952, 258],
      [952, 392],
      [806, 392],
    ],
    hex("#5d4128"),
  );
  cv.poly(
    [
      [820, 272],
      [938, 272],
      [938, 378],
      [820, 378],
    ],
    C.tealDeep,
  );
  pawPrint(cv, 879, 312, 30, C.cream);
  cv.line(842, 356, 916, 356, 6, C.cream, 0.75);
  cv.line(856, 370, 902, 370, 6, C.cream, 0.5);

  // ---- torso: shirt, apron, bow tie (counter will cover the bottom)
  cv.ellipse(378, 792, 248, 262, C.fur);
  cv.ellipse(402, 700, 168, 158, C.shirt);
  // apron bib + skirt
  cv.poly(
    [
      [318, 612],
      [500, 612],
      [548, 848],
      [272, 848],
    ],
    C.teal,
  );
  cv.poly(
    [
      [318, 612],
      [500, 612],
      [512, 700],
      [306, 700],
    ],
    C.tealDark,
    0.55,
  );
  // apron neck straps
  cv.path(
    [
      [330, 616],
      [352, 556],
      [392, 530],
    ],
    15,
    15,
    C.tealDark,
  );
  cv.path(
    [
      [488, 616],
      [466, 556],
      [430, 530],
    ],
    15,
    15,
    C.tealDark,
  );
  // pocket with paw print
  cv.poly(
    [
      [352, 716],
      [472, 716],
      [480, 800],
      [344, 800],
    ],
    C.tealDark,
  );
  pawPrint(cv, 412, 752, 26, C.cream, 0.92);
  // name tag
  cv.poly(
    [
      [336, 640],
      [404, 640],
      [404, 676],
      [336, 676],
    ],
    C.cream,
  );
  cv.circle(352, 658, 8, C.coral);
  cv.line(368, 652, 394, 652, 5, C.tealDark);
  cv.line(368, 664, 388, 664, 5, C.tealDark, 0.6);

  // ---- ears (behind head)
  cv.poly(
    [
      [212, 318],
      [248, 132],
      [362, 232],
    ],
    C.fur,
  );
  cv.poly(
    [
      [248, 132],
      [292, 196],
      [322, 168],
    ],
    C.furDeep,
  );
  cv.poly(
    [
      [240, 292],
      [262, 184],
      [330, 240],
    ],
    C.pink,
  );
  cv.poly(
    [
      [500, 232],
      [578, 132],
      [596, 318],
    ],
    C.fur,
  );
  cv.poly(
    [
      [578, 132],
      [540, 168],
      [534, 200],
    ],
    C.furDeep,
  );
  cv.poly(
    [
      [520, 242],
      [566, 186],
      [578, 292],
    ],
    C.pink,
  );

  // ---- head
  cv.ellipse(402, 398, 218, 198, C.fur);
  cv.ellipse(560, 430, 92, 150, C.furDark, 0.45, 0.25); // side shade
  // cream cheeks + muzzle
  cv.ellipse(292, 496, 102, 80, C.cream);
  cv.ellipse(516, 488, 88, 74, C.cream);
  cv.ellipse(458, 482, 122, 86, C.cream);
  // cream brow dots (classic shiba markings)
  cv.ellipse(328, 338, 30, 17, C.cream, 0.95, -0.25);
  cv.ellipse(492, 332, 30, 17, C.cream, 0.95, 0.25);
  // blush
  cv.ellipse(268, 452, 34, 19, C.pink, 0.65, -0.2);
  cv.ellipse(556, 442, 30, 17, C.pink, 0.55, 0.2);

  // determined brows, angled down toward the middle
  cv.line(288, 356, 366, 380, 17, C.furDeep);
  cv.line(458, 376, 534, 350, 17, C.furDeep);
  // eyes locked down-right on the cup
  cv.ellipse(332, 412, 27, 32, C.ink, 1, -0.15);
  cv.ellipse(494, 404, 27, 32, C.ink, 1, 0.15);
  cv.circle(342, 424, 8, hex("#ffffff"));
  cv.circle(504, 416, 8, hex("#ffffff"));
  cv.circle(326, 402, 4, hex("#ffffff"), 0.8);
  cv.circle(488, 394, 4, hex("#ffffff"), 0.8);

  // nose + mouth + concentration tongue
  cv.ellipse(472, 464, 32, 23, C.ink);
  cv.ellipse(461, 456, 11, 7, hex("#6b5546"));
  cv.line(472, 486, 472, 508, 6, C.ink);
  cv.curve(
    [
      [472, 508],
      [452, 524],
      [430, 522],
    ],
    6,
    6,
    C.ink,
  );
  cv.curve(
    [
      [472, 508],
      [494, 524],
      [514, 520],
    ],
    6,
    6,
    C.ink,
  );
  cv.ellipse(522, 538, 24, 36, C.tongue, 1, 0.35);
  cv.line(514, 514, 530, 556, 4, hex("#d96b8c"));

  // bow tie at the neck, drawn over the chin so it reads clearly
  cv.poly(
    [
      [412, 604],
      [348, 574],
      [348, 636],
    ],
    C.coral,
  );
  cv.poly(
    [
      [412, 604],
      [476, 574],
      [476, 636],
    ],
    C.coral,
  );
  cv.circle(412, 604, 16, hex("#c7431f"));

  // ---- counter
  cv.poly(
    [
      [0, 806],
      [1024, 806],
      [1024, 848],
      [0, 848],
    ],
    C.wood,
  );
  cv.poly(
    [
      [0, 848],
      [1024, 848],
      [1024, 1024],
      [0, 1024],
    ],
    C.woodDark,
  );
  cv.line(0, 806, 1024, 806, 5, hex("#c98f57"));
  for (const px of [170, 512, 854]) {
    cv.poly(
      [
        [px - 128, 884],
        [px + 128, 884],
        [px + 128, 988],
        [px - 128, 988],
      ],
      C.woodDeep,
      0.5,
    );
  }
  // soft shadow where the barista meets the counter
  cv.ellipse(392, 820, 238, 26, hex("#7c4f26"), 0.35);

  // left paw resting on the counter, steadying himself
  cv.path(
    [
      [238, 690],
      [262, 772],
      [300, 806],
    ],
    78,
    66,
    C.fur,
  );
  cv.ellipse(322, 816, 56, 30, C.cream);
  cv.line(300, 800, 298, 826, 5, hex("#d9c3a3"));
  cv.line(330, 798, 330, 828, 5, hex("#d9c3a3"));
  cv.line(358, 802, 360, 826, 5, hex("#d9c3a3"));

  // ---- the cup (foreground, right)
  cv.ellipse(738, 838, 228, 34, hex("#7c4f26"), 0.3); // shadow
  // handle behind body
  cv.ring(902, 728, 54, 68, 27, C.teal);
  // saucer
  cv.ellipse(738, 826, 220, 42, C.cream);
  cv.ring(738, 822, 168, 30, 6, hex("#e3d2b2"));
  // spoon on the saucer
  cv.ellipse(566, 834, 30, 13, C.steel, 1, -0.35);
  cv.line(590, 826, 652, 806, 9, C.steelDark);
  // cup body with curved sides
  const cupPts: [number, number][] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const y = 672 + t * 128;
    const half = 176 - 58 * Math.pow(t, 1.35);
    cupPts.push([738 - half, y]);
  }
  for (let i = 20; i >= 0; i--) {
    const t = i / 20;
    const y = 672 + t * 128;
    const half = 176 - 58 * Math.pow(t, 1.35);
    cupPts.push([738 + half, y]);
  }
  cv.poly(cupPts, C.teal);
  // cream band + paw emblem on the cup
  cv.poly(
    [
      [592, 742],
      [884, 742],
      [868, 776],
      [608, 776],
    ],
    C.cream,
    0.92,
  );
  pawPrint(cv, 738, 752, 17, C.teal);
  // coffee surface
  cv.ellipse(738, 672, 176, 47, C.cream);
  cv.ellipse(738, 672, 162, 41, C.coffee);
  cv.ring(738, 672, 150, 36, 7, C.crema, 0.8);

  // latte art: a tiny shiba face in the foam — the portrait pour
  const fx = 738;
  const fy = 672;
  cv.poly(
    [
      [fx - 70, fy - 6],
      [fx - 56, fy - 40],
      [fx - 20, fy - 18],
    ],
    C.foam,
  );
  cv.poly(
    [
      [fx + 70, fy - 6],
      [fx + 56, fy - 40],
      [fx + 20, fy - 18],
    ],
    C.foam,
  );
  cv.ellipse(fx, fy + 3, 76, 30, C.foam);
  cv.circle(fx - 29, fy - 3, 6.5, C.coffee);
  cv.circle(fx + 29, fy - 3, 6.5, C.coffee);
  cv.ellipse(fx, fy + 12, 11, 7, C.coffee);
  cv.ellipse(fx - 52, fy + 12, 11, 6, C.crema, 0.85);
  cv.ellipse(fx + 52, fy + 12, 11, 6, C.crema, 0.85);
  // ripple where the milk lands
  cv.ring(666, 662, 24, 8, 4, C.foam, 0.85);
  cv.ring(666, 662, 42, 13, 3, C.foam, 0.5);

  // ---- pouring arm + pitcher + milk stream
  cv.path(
    [
      [528, 648],
      [612, 566],
      [664, 482],
    ],
    80,
    62,
    C.fur,
  );
  // milk stream (under pitcher, over coffee), landing left of the portrait
  cv.curve(
    [
      [642, 492],
      [656, 556],
      [668, 618],
      [666, 660],
    ],
    12,
    6,
    hex("#ffffff"),
  );
  cv.curve(
    [
      [642, 492],
      [656, 556],
      [668, 618],
      [666, 660],
    ],
    5,
    3,
    hex("#fdf3df"),
  );
  // pitcher body, tilted toward the cup
  cv.ring(806, 424, 40, 56, 15, C.steelDark); // handle
  cv.poly(
    [
      [652, 478], // spout tip
      [676, 398],
      [716, 364],
      [788, 380],
      [806, 462],
      [756, 518],
      [688, 506],
    ],
    C.steel,
  );
  cv.poly(
    [
      [756, 518],
      [806, 462],
      [788, 380],
      [764, 386],
      [778, 456],
      [736, 504],
    ],
    C.steelDark,
    0.65,
  );
  cv.ellipse(736, 378, 56, 20, hex("#eef2f4"), 1, 0.28); // milk surface
  cv.ellipse(736, 378, 44, 14, hex("#ffffff"), 1, 0.28);
  cv.line(692, 420, 700, 486, 10, hex("#ffffff"), 0.55); // shine
  // spout lip peeking out left of the gripping paw
  cv.poly(
    [
      [628, 462],
      [676, 440],
      [684, 492],
      [646, 500],
    ],
    C.steel,
  );
  cv.poly(
    [
      [628, 462],
      [646, 500],
      [660, 494],
      [644, 458],
    ],
    C.steelDark,
    0.7,
  );
  // paw gripping the pitcher, fingers over the front
  cv.circle(668, 478, 38, C.cream);
  cv.circle(652, 448, 17, C.cream);
  cv.circle(648, 478, 17, C.cream);
  cv.circle(656, 508, 16, C.cream);
  cv.line(640, 462, 664, 466, 4, hex("#d9c3a3"));
  cv.line(642, 492, 666, 494, 4, hex("#d9c3a3"));

  // ---- steam curls + one small heart
  cv.curve(
    [
      [636, 618],
      [612, 566],
      [640, 522],
      [618, 478],
    ],
    14,
    7,
    hex("#ffffff"),
    0.8,
  );
  cv.curve(
    [
      [838, 612],
      [862, 562],
      [836, 518],
      [856, 478],
    ],
    13,
    7,
    hex("#ffffff"),
    0.7,
  );
  cv.heart(612, 436, 46, C.coral, 0.92);
  cv.heart(888, 502, 30, C.coral, 0.55);

  // ---- scattered beans on the counter
  bean(cv, 128, 862, 17, 0.6);
  bean(cv, 176, 884, 15, -0.4);
  bean(cv, 470, 876, 16, 1.1);
  bean(cv, 524, 862, 14, 0.2);
  bean(cv, 946, 884, 16, -0.8);
  bean(cv, 96, 902, 14, 1.4);
}

function main() {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outDir, { recursive: true });
  const cv = new Canvas();
  drawScene(cv);
  const png = encodePng(cv.downsample());
  writeFileSync(`${outDir}/entry.png`, png);
  console.log(`entry.png written: ${png.length} bytes, ${W}x${H}`);
}

main();
