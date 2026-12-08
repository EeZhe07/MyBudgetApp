// Generates pixel-font PNG fixtures for extract testing (no canvas dependency).
import { deflateSync } from 'node:zlib';
import { writeFileSync, statSync, mkdirSync } from 'node:fs';

const font = {
  '0': ['01110','10001','10011','10101','11001','10001','01110'], '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00010','00100','01000','11111'], '3': ['01110','10001','00001','00110','00001','10001','01110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'], '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['00110','01000','10000','11110','10001','10001','01110'], '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'], '9': ['01110','10001','10001','01111','00001','00010','01100'],
  '.': ['00000','00000','00000','00000','00110','00110','00000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
  'A': ['01110','10001','10001','11111','10001','10001','10001'], 'B': ['11110','10001','10001','11110','10001','10001','11110'],
  'C': ['01110','10001','10000','10000','10000','10001','01110'], 'D': ['11110','10001','10001','10001','10001','10001','11110'],
  'E': ['11111','10000','10000','11110','10000','10000','11111'], 'F': ['11111','10000','10000','11110','10000','10000','10000'],
  'G': ['01110','10001','10000','10111','10001','10001','01111'], 'H': ['10001','10001','10001','11111','10001','10001','10001'],
  'I': ['01110','00100','00100','00100','00100','00100','01110'], 'K': ['10001','10010','10100','11000','10100','10010','10001'],
  'L': ['10000','10000','10000','10000','10000','10000','11111'], 'M': ['10001','11011','10101','10101','10001','10001','10001'],
  'N': ['10001','11001','10101','10011','10001','10001','10001'], 'O': ['01110','10001','10001','10001','10001','10001','01110'],
  'P': ['11110','10001','10001','11110','10000','10000','10000'], 'R': ['11110','10001','10001','11110','10100','10010','10001'],
  'S': ['01111','10000','10000','01110','00001','00001','11110'], 'T': ['11111','00100','00100','00100','00100','00100','00100'],
  'U': ['10001','10001','10001','10001','10001','10001','01110'], 'V': ['10001','10001','10001','10001','10001','01010','00100'],
  'W': ['10001','10001','10001','10101','10101','11011','10001'], 'Y': ['10001','10001','01010','00100','00100','00100','00100'],
  '/': ['00001','00010','00010','00100','01000','01000','10000'], '-': ['00000','00000','00000','11111','00000','00000','00000'],
};

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let crc = 0xFFFFFFFF;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

function makePng(width, height, drawPixel) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = drawPixel(x, y);
      const offset = y * (width * 3 + 1) + 1 + x * 3;
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function drawText(lines) {
  const scale = 3, pad = 20;
  const lineHeight = 9 * scale;
  // Each glyph is 5px wide plus 1px spacing at scale.
  const width = Math.max(...lines.map(line => line.length * 6 * scale + pad * 2), 480);
  const height = pad * 2 + lines.length * lineHeight;
  const white = [255, 255, 255], black = [20, 20, 20];
  return makePng(width, height, (x, y) => {
    const lineIndex = Math.floor((y - pad) / lineHeight);
    if (y < pad || lineIndex >= lines.length) return white;
    const text = lines[lineIndex];
    const localY = (y - pad) % lineHeight;
    const glyphRow = Math.floor(localY / scale);
    if (glyphRow >= 7) return white;
    let xOffset = 0;
    for (const character of text) {
      const glyph = font[character.toUpperCase()] ?? font[' '];
      const glyphWidth = glyph[0].length * scale;
      if (x >= pad + xOffset && x < pad + xOffset + glyphWidth) {
        const col = Math.floor((x - pad - xOffset) / scale);
        if (glyph[glyphRow][col] === '1') return black;
      }
      xOffset += glyphWidth + scale;
    }
    return white;
  });
}

mkdirSync('test/fixtures', { recursive: true });
writeFileSync('test/fixtures/receipt.png', drawText([
  'MAMAK CORNER SDN BHD',
  'RECEIPT NO 2024',
  'DATE 03/04/2026',
  '',
  'ROTI CANAI     2.50',
  'TEH TARI        2.80',
  'NASI LEMAK      6.50',
  '',
  'SUBTOTAL       11.80',
  'DISCOUNT       -0.80',
  'SST             0.71',
  'ROUNDING        0.01',
  'TOTAL PAID     12.51',
  '',
  'CASH           12.51',
  'CHANGE          0.00',
  'THANK YOU PLEASE COME AGAIN',
]));
writeFileSync('test/fixtures/statement.png', drawText([
  'MAYBANK STATEMENT',
  'ACCOUNT 5628 1234 5678',
  'OPENING BALANCE  3500.00',
  '',
  '01/04/2026 SALARY CREDIT     5000.00',
  '02/04/2026 TNG TOP UP         100.00',
  '03/04/2026 MAMAK CORNER        12.51',
  '05/04/2026 GIRO MRT TRANSIT    45.00',
  '',
  'SUBTOTAL OUT          157.51',
  'CLOSING BALANCE     8342.49',
]));
console.log('receipt.png', statSync('test/fixtures/receipt.png').size, 'bytes; statement.png', statSync('test/fixtures/statement.png').size, 'bytes');
