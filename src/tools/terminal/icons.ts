// Bảng icon dùng chung: loại bước của agent, icon file theo đuôi, màu thư mục theo tên.
// Thêm loại mới chỉ cần thêm một dòng vào bảng tương ứng. SVG ở đây là hằng số, không chứa dữ liệu người dùng.

// ---- Bước của agent ----

export type StepKind =
  | 'read'
  | 'find'
  | 'edit'
  | 'build'
  | 'test'
  | 'bug'
  | 'commit'
  | 'push'
  | 'git'
  | 'cloud'
  | 'agent'
  | 'other';

const svg24 = (body: string, width = 2) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** Màu ô và icon của từng loại bước. Phần tử có class a-* chỉ chuyển động khi bước đang chạy. */
export const STEP_KINDS: Record<StepKind, { color: string; svg: string }> = {
  read: {
    color: '#7f93b0',
    svg: svg24(
      '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 17h4"/><rect class="a-scan" x="7.5" y="8.5" width="9" height="2.4" rx="1" fill="currentColor" stroke="none" opacity=".9"/>',
    ),
  },
  find: {
    color: '#3fa9d6',
    svg: svg24('<g class="a-orb"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></g>'),
  },
  edit: {
    color: '#8b7cf6',
    svg: svg24('<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/><path class="a-draw" d="M14 5 10 19"/>'),
  },
  build: {
    color: '#f0883e',
    svg: svg24(
      '<g class="a-ham"><path d="M5 19 13 11"/><path d="m11 7 3-3 6 6-3 3z" fill="currentColor"/></g><path class="a-spark" d="M18 18l2 1M17 20l1 2M20 16l2 0"/>',
    ),
  },
  test: {
    color: '#2fb99a',
    svg: svg24(
      '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/><path d="M7 15h10" opacity=".6"/><g><circle class="a-bub" cx="10.5" cy="18" r="1" fill="currentColor"/><circle class="a-bub" cx="13.5" cy="18.5" r="1" fill="currentColor"/><circle class="a-bub" cx="12" cy="17" r=".8" fill="currentColor"/></g>',
    ),
  },
  bug: {
    color: '#e06c75',
    svg: svg24(
      '<g class="a-crawl"><ellipse cx="12" cy="14" rx="4.5" ry="5.5" fill="currentColor" fill-opacity=".25"/><path d="M12 8.5V19.5M9.5 6.5 8 4.5M14.5 6.5 16 4.5"/><circle cx="12" cy="7.5" r="2.5"/><g class="a-leg"><path d="M7.5 12H4M7.5 15.5l-3 1.5M16.5 12H20M16.5 15.5l3 1.5"/></g></g>',
    ),
  },
  commit: {
    color: '#d9a441',
    svg: svg24('<path d="M2 12h6M16 12h6"/><circle class="a-pls" cx="12" cy="12" r="4" fill="currentColor" fill-opacity=".3"/>'),
  },
  push: {
    color: '#8b7cf6',
    svg: svg24(
      '<path class="a-flm" d="M10 19l2 3.5 2-3.5" fill="#ffd27a" stroke="#ffd27a"/><path d="M12 2c3 2 5 6 5 10l-2 4H9l-2-4c0-4 2-8 5-10z"/><circle cx="12" cy="9" r="1.6"/><path d="M7 12l-3 3v3l3-1M17 12l3 3v3l-3-1"/>',
    ),
  },
  git: {
    color: '#f0883e',
    svg: svg24(
      '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-6 4-11 8"/>',
      2.2,
    ),
  },
  cloud: {
    color: '#2fb99a',
    svg: svg24('<path d="M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/><path d="m9.5 13.5 2 2 3.5-3.5"/>', 2.2),
  },
  agent: {
    color: '#c678dd',
    svg: svg24(
      '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4"/><circle cx="12" cy="3.5" r="1"/><circle class="a-pls" cx="9.5" cy="13" r="1.2" fill="currentColor"/><circle class="a-pls" cx="14.5" cy="13" r="1.2" fill="currentColor"/><path d="M2.5 13v2M21.5 13v2"/>',
    ),
  },
  other: {
    color: '#78909c',
    svg: svg24('<path d="m5 8 4 4-4 4"/><path class="a-cur" d="M12 16h7"/>'),
  },
};

/** Lệnh Bash → loại bước. Thứ tự quan trọng: "git push" phải khớp push trước git. */
const COMMAND_KINDS: [RegExp, StepKind][] = [
  [/\bgit\s+push\b/, 'push'],
  [/\bgit\s+commit\b/, 'commit'],
  [/\b(test|tests|jest|vitest|pytest|playwright|mocha|spec)\b/i, 'test'],
  [/\b(build|tsc|compile|webpack|vite build|msbuild|gradle|mvn)\b/i, 'build'],
  [/\b(deploy|kubectl|docker|helm|ssh|scp|curl|wget)\b/i, 'cloud'],
  [/(^|[;&|]\s*)git\s/, 'git'],
  [/\b(grep|rg|find|ls|tree)\b/, 'find'],
  [/\b(cat|head|tail|less|sed -n)\b/, 'read'],
];

/**
 * Tên bước do agent tự viết (danh sách todo) → loại bước.
 * Sửa lỗi / push / commit thắng ở bất cứ đâu trong câu ("Sửa test sai" là sửa lỗi, không phải chạy test).
 * Còn lại thì động từ đứng trước quyết định: "Tạo sum.js và test" là tạo file, "Chạy test" là test.
 */
const PRIORITY_TEXT_KINDS: [RegExp, StepKind][] = [
  [/(sửa lỗi|lỗi|\bfix|\bbug|debug|sửa\s.*\b(sai|hỏng|fail)|\bfail)/i, 'bug'],
  [/\bpush\b/i, 'push'],
  [/\bcommit\b/i, 'commit'],
];
const TEXT_KINDS: [RegExp, StepKind][] = [
  [/(\btest|kiểm thử)/i, 'test'],
  [/(\bbuild\b|biên dịch|compile)/i, 'build'],
  [/(deploy|triển khai|remote)/i, 'cloud'],
  [/(\bgit\b|merge|rebase|nhánh|branch)/i, 'git'],
  [/(tìm|search|\bfind\b|grep|khảo sát|explore)/i, 'find'],
  [/(đọc|\bread\b|xem|phân tích|analy[sz]e|review|kiểm tra)/i, 'read'],
  [/(sửa|viết|thêm|tạo|cập nhật|đổi|edit|write|add|create|update|implement|refactor)/i, 'edit'],
];

const TOOL_KINDS: Record<string, StepKind> = {
  Read: 'read',
  NotebookRead: 'read',
  WebFetch: 'read',
  Grep: 'find',
  Glob: 'find',
  WebSearch: 'find',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Agent: 'agent',
  Task: 'agent',
  Workflow: 'agent',
};

export function kindOfTool(name: string, command?: string): StepKind {
  if (name === 'Bash') {
    const hit = COMMAND_KINDS.find(([re]) => re.test(command ?? ''));
    return hit ? hit[1] : 'other';
  }
  return TOOL_KINDS[name] ?? 'other';
}

export function kindOfText(text: string): StepKind {
  const priority = PRIORITY_TEXT_KINDS.find(([re]) => re.test(text));
  if (priority) return priority[1];
  // Loại nào xuất hiện sớm nhất trong câu
  let best: { at: number; kind: StepKind } | null = null;
  for (const [re, kind] of TEXT_KINDS) {
    const at = text.search(re);
    if (at >= 0 && (!best || at < best.at)) best = { at, kind };
  }
  return best?.kind ?? 'other';
}

// ---- Cây thư mục ----

const svg16 = (body: string) => `<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;

/** Ô bo góc có chữ: kiểu icon mặc định cho phần lớn ngôn ngữ */
const badge = (bg: string, fg: string, text: string, size = 7) =>
  svg16(
    `<rect x="1" y="1.5" width="14" height="13" rx="3" fill="${bg}"/><text x="8" y="11" text-anchor="middle" font-family="JetBrains Mono,monospace" font-weight="700" font-size="${size}" fill="${fg}">${text}</text>`,
  );

const ICON_REACT = svg16(
  '<g fill="none" stroke="#61dafb" stroke-width="1"><ellipse cx="8" cy="8" rx="6.8" ry="2.6"/><ellipse cx="8" cy="8" rx="6.8" ry="2.6" transform="rotate(60 8 8)"/><ellipse cx="8" cy="8" rx="6.8" ry="2.6" transform="rotate(120 8 8)"/></g><circle cx="8" cy="8" r="1.3" fill="#61dafb"/>',
);
const ICON_IMAGE = svg16(
  '<rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="#26a69a"/><circle cx="5.5" cy="6" r="1.3" fill="#fff"/><path d="M2 12l4-4 3 3 2-2 3.5 3.5" fill="none" stroke="#fff" stroke-width="1.2"/>',
);
const ICON_FILE = svg16(
  '<path d="M3.5 1.5h6l3 3v10h-9z" fill="none" stroke="#90a4ae" stroke-width="1.2"/><path d="M9.5 1.5v3h3" fill="none" stroke="#90a4ae" stroke-width="1.2"/>',
);

/** Theo tên file đầy đủ (chữ thường), xét trước đuôi file */
const FILE_NAMES: [(name: string) => boolean, string][] = [
  [
    (n) => n === 'claude.md',
    svg16(
      `<g fill="#d97757">${[0, 45, 90, 135].map((a) => `<rect x="7" y="1.5" width="2" height="13" rx="1" transform="rotate(${a} 8 8)"/>`).join('')}</g>`,
    ),
  ],
  [
    (n) => n.startsWith('.gitlab'),
    svg16('<path d="M8 14.5 1.2 9.6l1.6-6.9 1.8 4.6h6.8l1.8-4.6 1.6 6.9z" fill="#fc6d26"/><path d="M8 14.5 4.6 7.3h6.8z" fill="#e24329"/>'),
  ],
  [
    (n) => n.startsWith('.git'),
    svg16(
      '<rect x="2.3" y="2.3" width="11.4" height="11.4" rx="2" transform="rotate(45 8 8)" fill="#f05133"/><circle cx="6.2" cy="6.2" r="1.2" fill="#fff"/><circle cx="9.8" cy="9.8" r="1.2" fill="#fff"/><path d="M6.2 6.2 9.8 9.8" stroke="#fff" stroke-width="1.1"/>',
    ),
  ],
  [
    (n) => n.includes('docker'),
    svg16(
      '<path d="M1 8.5h13c-.5 3-3 5-7 5-3.5 0-5.5-2-6-5z" fill="#2496ed"/><g fill="#2496ed"><rect x="3" y="6" width="2" height="2"/><rect x="5.5" y="6" width="2" height="2"/><rect x="8" y="6" width="2" height="2"/><rect x="5.5" y="3.5" width="2" height="2"/><rect x="8" y="3.5" width="2" height="2"/></g>',
    ),
  ],
  [(n) => n.startsWith('.env'), badge('#3d3a2a', '#ecd53f', 'env', 5)],
];

/** Theo đuôi file */
const FILE_EXTS: Record<string, string> = {
  sln: badge('#5c2d91', '#fff', 'sln', 5.5),
  csproj: badge('#5c2d91', '#fff', 'proj', 4.8),
  cs: badge('#68217a', '#fff', 'C#', 6.5),
  cshtml: badge('#512bd4', '#fff', '@', 9),
  razor: badge('#512bd4', '#fff', '@', 9),
  tsx: ICON_REACT,
  jsx: ICON_REACT,
  ts: badge('#3178c6', '#fff', 'TS', 6.5),
  mts: badge('#3178c6', '#fff', 'TS', 6.5),
  js: badge('#f7df1e', '#222', 'JS', 6.5),
  mjs: badge('#f7df1e', '#222', 'JS', 6.5),
  cjs: badge('#f7df1e', '#222', 'JS', 6.5),
  vue: svg16('<path d="M1 2.5h3.2L8 9l3.8-6.5H15L8 14.5z" fill="#41b883"/><path d="M4.2 2.5h2.4L8 5l1.4-2.5h2.4L8 9z" fill="#35495e"/>'),
  html: badge('#e44d26', '#fff', '&lt;/&gt;', 5.5),
  css: badge('#2965f1', '#fff', '#', 9),
  scss: badge('#cd6799', '#fff', 'S', 8.5),
  json: badge('#3b3a2a', '#f9c74f', '{}', 7),
  md: badge('#1e6fd9', '#fff', 'M↓', 6),
  yml: badge('#cb171e', '#fff', 'Y', 8),
  yaml: badge('#cb171e', '#fff', 'Y', 8),
  props: badge('#3a2a1a', '#ff9800', '&lt;&gt;', 6),
  xml: badge('#3a2a1a', '#ff9800', '&lt;&gt;', 6),
  py: svg16(
    '<path d="M8 1.2c-3 0-3 1.3-3 1.3V4.5h3.1v.6H3.2S1 4.8 1 8.1s1.9 3.2 1.9 3.2H4V9.7s-.1-1.9 1.9-1.9h3.2s1.8 0 1.8-1.8V3S11.2 1.2 8 1.2z" fill="#3776ab"/><path d="M8 14.8c3 0 3-1.3 3-1.3v-2h-3.1v-.6h4.9S15 11.2 15 7.9s-1.9-3.2-1.9-3.2H12v1.6s.1 1.9-1.9 1.9H6.9s-1.8 0-1.8 1.8V13s-.3 1.8 2.9 1.8z" fill="#ffd43b"/><circle cx="6.3" cy="2.9" r=".6" fill="#fff"/><circle cx="9.7" cy="13.1" r=".6" fill="#333"/>',
  ),
  java: badge('#b07219', '#fff', 'J', 8.5),
  go: badge('#00add8', '#fff', 'go', 6.5),
  php: badge('#777bb4', '#fff', 'php', 5),
  sh: badge('#2b2b2b', '#4cc26b', '&gt;_', 6),
  sql: svg16(
    '<ellipse cx="8" cy="3.5" rx="5.5" ry="2" fill="#f29111"/><path d="M2.5 3.5v9c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2v-9c0 1.1-2.5 2-5.5 2s-5.5-.9-5.5-2z" fill="#e48e00"/><path d="M2.5 7.5c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2M2.5 10.5c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" fill="none" stroke="#fff6" stroke-width=".8"/>',
  ),
  xlsx: badge('#1d6f42', '#fff', 'X', 8.5),
  xls: badge('#1d6f42', '#fff', 'X', 8.5),
  csv: badge('#1d6f42', '#fff', 'X', 8.5),
  png: ICON_IMAGE,
  jpg: ICON_IMAGE,
  jpeg: ICON_IMAGE,
  gif: ICON_IMAGE,
  webp: ICON_IMAGE,
  svg: ICON_IMAGE,
  ico: ICON_IMAGE,
  lock: badge('#555', '#ddd', '🔒', 6),
};

export function fileIconSvg(name: string): string {
  const lower = name.toLowerCase();
  const byName = FILE_NAMES.find(([test]) => test(lower));
  if (byName) return byName[1];
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  return FILE_EXTS[ext] ?? ICON_FILE;
}

/** Màu thư mục theo tên */
const FOLDER_COLORS: Record<string, string> = {
  '.claude': '#d97757',
  '.githooks': '#f05133',
  '.github': '#f05133',
  '.orchestrator': '#8b7cf6',
  '.playwright-test': '#2ead33',
  build: '#8d6e63',
  dist: '#8d6e63',
  db: '#e5b13d',
  sql: '#e5b13d',
  docs: '#42a5f5',
  css: '#42a5f5',
  styles: '#42a5f5',
  js: '#fbc02d',
  Controllers: '#ab47bc',
  Models: '#26a69a',
  Views: '#ef5350',
  Page: '#ef5350',
  Pages: '#ef5350',
  Shared: '#ef5350',
  wwwroot: '#29b6f6',
  public: '#29b6f6',
  'admin-ui': '#61dafb',
  src: '#42a5f5',
  server: '#7e57c2',
  scripts: '#78909c',
  tools: '#78909c',
  test: '#2ead33',
  tests: '#2ead33',
  node_modules: '#8d6e63',
};

const FOLDER_SUFFIXES: [string, string][] = [
  ['.Tests', '#2ead33'],
  ['.Domain', '#26a69a'],
  ['.Application', '#7e57c2'],
  ['.Infrastructure', '#8d6e63'],
];

/** Thư mục ẩn hay ít dùng: hiện mờ */
export const DIM_FOLDERS = new Set(['.claude', '.playwright-test', 'sql', 'node_modules', '.git', 'dist', 'bin', 'obj']);

export function folderIconSvg(name: string, open: boolean, root = false): string {
  const color = root
    ? '#8b7cf6'
    : (FOLDER_COLORS[name] ?? FOLDER_SUFFIXES.find(([suffix]) => name.endsWith(suffix))?.[1] ?? '#90a4ae');
  return svg16(
    open
      ? `<path d="M1.5 3.5a1 1 0 0 1 1-1h3.6l1.4 1.5h5.9a1 1 0 0 1 1 1V6H1.5z" fill="${color}" opacity=".75"/><path d="M1 6.5h14l-1.4 6.2a1 1 0 0 1-1 .8H2.4a1 1 0 0 1-1-.8z" fill="${color}"/>`
      : `<path d="M1.5 3.5a1 1 0 0 1 1-1h3.6l1.4 1.5h5.9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="${color}"/><path d="M1.5 6h13" stroke="#0003"/>`,
  );
}

// ---- Logo pixel (banner, vòng tiến độ) ----

export const PIXEL_LOGO =
  '<g fill="#d97757"><rect x="2" y="0" width="12" height="1"/><rect x="1" y="1" width="14" height="5"/><rect x="0" y="3" width="1" height="2"/><rect x="15" y="3" width="1" height="2"/><rect x="2" y="6" width="1" height="2"/><rect x="5" y="6" width="1" height="2"/><rect x="10" y="6" width="1" height="2"/><rect x="13" y="6" width="1" height="2"/></g><g fill="var(--panel)"><rect x="4" y="2" width="1" height="2"/><rect x="11" y="2" width="1" height="2"/></g>';
