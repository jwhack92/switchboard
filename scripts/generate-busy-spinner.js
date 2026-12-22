// Generate public/busy-spinner.png, the ring beside a working session.
//
// An animated PNG, eight frames at ten a second, and not a CSS rotation. A
// rotation, stepped or not, makes the compositor draw every display frame for
// as long as one session works; an image is drawn only when its frame changes.
// Used by .session-status-dot, .pane-dot and .proj-dot in public/style.css.
//
// Usage: node scripts/generate-busy-spinner.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 40;               // drawn at 6 to 11 CSS pixels; room for scaling
const RING = SIZE * 0.19;
const FRAMES = 8;
const FRAME_MS = 100;
const COLOR = [0x4f, 0xc3, 0xf7];
const LEVELS = 16;             // steps of opacity in the palette, and samples per pixel (4 x 4)

/** One frame as raw scanlines: a ring with its top quarter open, turned by `turn` radians. */
function scanlines(turn) {
  const rows = [];
  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(SIZE + 1);   // byte 0: filter type "none"
    for (let x = 0; x < SIZE; x++) {
      for (let s = 0; s < 16; s++) {
        const dx = x + (s % 4 + 0.5) / 4 - SIZE / 2;
        const dy = y + (Math.floor(s / 4) + 0.5) / 4 - SIZE / 2;
        const r = Math.hypot(dx, dy);
        const fromTop = (Math.atan2(dx, -dy) - turn + 4 * Math.PI) % (2 * Math.PI);
        if (r <= SIZE / 2 && r >= SIZE / 2 - RING
          && fromTop >= Math.PI / 4 && fromTop <= 2 * Math.PI - Math.PI / 4) row[x + 1]++;
      }
    }
    rows.push(row);
  }
  return Buffer.concat(rows);
}

function uint32(...values) {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32BE(v, i * 4));
  return b;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  return Buffer.concat([uint32(data.length), body, uint32(zlib.crc32(body))]);
}

function build() {
  const parts = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([uint32(SIZE, SIZE), Buffer.from([8, 3, 0, 0, 0])])),
    chunk('acTL', uint32(FRAMES, 0)),     // 0: loop for ever
    chunk('PLTE', Buffer.from(Array.from({ length: LEVELS + 1 }, () => COLOR).flat())),
    chunk('tRNS', Buffer.from(Array.from({ length: LEVELS + 1 }, (_, i) => Math.round(255 * i / LEVELS)))),
  ];
  let sequence = 0;
  for (let i = 0; i < FRAMES; i++) {
    const timing = Buffer.from([0, 1, 0, 1000 / FRAME_MS, 0, 0]);   // 1/10 s, replace the last frame
    parts.push(chunk('fcTL', Buffer.concat([uint32(sequence++, SIZE, SIZE, 0, 0), timing])));
    const data = zlib.deflateSync(scanlines(i * 2 * Math.PI / FRAMES), { level: 9 });
    parts.push(i === 0 ? chunk('IDAT', data) : chunk('fdAT', Buffer.concat([uint32(sequence++), data])));
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

const out = path.join(__dirname, '..', 'public', 'busy-spinner.png');
fs.writeFileSync(out, build());
console.log(`wrote ${out}`);
