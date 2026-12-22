// Generate public/taskbar-count/1.png to 9.png and 9plus.png: the count that
// taskbar-count.js puts over the app's taskbar icon on Windows.
//
// One size: Windows draws it at 16 to 32 pixels, by the scaling, and makes a
// larger picture smaller but a smaller one blurred.
//
// Usage: node scripts/generate-taskbar-count.js

const fs = require('fs');
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');

const SIZE = 32;
const OUT = path.join(__dirname, '..', 'public', 'taskbar-count');

function picture(text) {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#c42b1c';
  ctx.beginPath();
  ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${text.length > 1 ? 20 : 26}px "Segoe UI", Inter, Arial, sans-serif`;
  // Centred by what is drawn, not by the box of the letter.
  const m = ctx.measureText(text);
  ctx.fillText(text,
    (SIZE + m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
    (SIZE + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  return canvas.toBuffer('image/png');
}

fs.mkdirSync(OUT, { recursive: true });
for (let n = 1; n <= 9; n++) fs.writeFileSync(path.join(OUT, `${n}.png`), picture(String(n)));
fs.writeFileSync(path.join(OUT, '9plus.png'), picture('9+'));
