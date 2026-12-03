// Tạo src/tools/terminal/theme-library.json từ bộ iTerm2-Color-Schemes (MIT).
//
//   git clone --depth 1 https://github.com/mbadolato/iTerm2-Color-Schemes.git /tmp/schemes
//   node scripts/import-themes.mjs /tmp/schemes
//
// Đọc thư mục windowsterminal/*.json (định dạng gần với xterm.js nhất), chỉ giữ mã màu hợp lệ
// và ghi gọn mỗi theme thành một mảng để file nhỏ.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = process.argv[2];
if (!srcDir) {
  console.error('Cách dùng: node scripts/import-themes.mjs <thư mục iTerm2-Color-Schemes>');
  process.exit(1);
}

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/tools/terminal/theme-library.json');
const ANSI = [
  'black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightPurple', 'brightCyan', 'brightWhite',
];
const HEX = /^#[0-9a-f]{6}$/;

const color = (value) => {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return HEX.test(v) ? v : null;
};

let commit = '';
try {
  commit = execFileSync('git', ['-C', srcDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  // Không phải bản clone git thì bỏ qua
}

const dir = path.join(srcDir, 'windowsterminal');
const themes = [];
const skipped = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b))) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  } catch {
    skipped.push(file);
    continue;
  }
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : file.slice(0, -5);
  const bg = color(raw.background);
  const fg = color(raw.foreground);
  const ansi = ANSI.map((k) => color(raw[k]));
  if (!bg || !fg || ansi.some((c) => !c)) {
    skipped.push(file);
    continue;
  }
  const cursor = color(raw.cursorColor) ?? fg;
  const selection = color(raw.selectionBackground) ?? ansi[8];
  themes.push([name, bg, fg, cursor, selection, ...ansi]);
}

writeFileSync(
  OUT,
  `${JSON.stringify({
    source: 'https://github.com/mbadolato/iTerm2-Color-Schemes',
    license: 'MIT',
    commit,
    themes,
  })}\n`,
);
console.log(`Đã ghi ${themes.length} theme vào ${path.relative(process.cwd(), OUT)}`);
if (skipped.length) console.log(`Bỏ qua ${skipped.length} file thiếu màu: ${skipped.join(', ')}`);
