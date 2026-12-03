// Tô màu code giống VS Code: Shiki dùng chung grammar TextMate và theme Dark+ của VS Code.
// Cả thư viện lẫn từng ngôn ngữ đều tải lười (chỉ khi mở file đầu tiên), không làm nặng trang lúc đầu.

import type { HighlighterGeneric, ThemedToken } from 'shiki';

export const THEME = 'dark-plus';
/** File lớn hơn mức này thì hiện chữ thường cho nhanh */
export const MAX_HIGHLIGHT_BYTES = 400_000;

/** Tên file đặc biệt → ngôn ngữ */
const BY_NAME: [RegExp, string][] = [
  [/^dockerfile(\..*)?$|\.dockerfile$/, 'docker'],
  [/^makefile$|\.mk$/, 'make'],
  [/^\.env(\..*)?$/, 'dotenv'],
  [/^\.(git|docker|npm|prettier|eslint)ignore$/, 'shellscript'],
  [/^\.(zshrc|bashrc|bash_profile|profile|zprofile)$/, 'shellscript'],
  [/^(tsconfig|jsconfig)(\..*)?\.json$|^\.vscode\/.*\.json$/, 'jsonc'],
];

/** Đuôi file → id ngôn ngữ của Shiki (đuôi nào trùng id/alias của Shiki thì không cần ghi) */
const BY_EXT: Record<string, string> = {
  mjs: 'js',
  cjs: 'js',
  mts: 'ts',
  cts: 'ts',
  htm: 'html',
  svg: 'xml',
  plist: 'xml',
  xaml: 'xml',
  csproj: 'xml',
  h: 'c',
  hpp: 'cpp',
  cc: 'cpp',
  kt: 'kotlin',
  kts: 'kotlin',
  gradle: 'groovy',
  conf: 'ini',
  cfg: 'ini',
  lock: 'json',
  jsonl: 'json',
  map: 'json',
  pks: 'plsql',
  pkb: 'plsql',
  prc: 'plsql',
  fnc: 'plsql',
  txt: 'text',
};

type Highlighter = HighlighterGeneric<string, string>;
let loading: Promise<{ hl: Highlighter; langs: Set<string> }> | null = null;

function highlighter() {
  loading ??= (async () => {
    const [{ createHighlighter, bundledLanguages }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki'),
      import('shiki/engine/javascript'),
    ]);
    const hl = (await createHighlighter({
      themes: [THEME],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    })) as unknown as Highlighter;
    return { hl, langs: new Set(Object.keys(bundledLanguages)) };
  })();
  return loading;
}

/** Đoán ngôn ngữ từ đường dẫn; 'text' = không tô màu */
export async function langOf(file: string): Promise<string> {
  const lower = file.toLowerCase();
  const name = lower.split('/').pop() ?? lower;
  for (const [re, lang] of BY_NAME) if (re.test(name) || re.test(lower)) return lang;
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  const guess = BY_EXT[ext] ?? ext;
  if (guess === 'text' || !guess) return 'text';
  const { langs } = await highlighter();
  return langs.has(guess) ? guess : 'text';
}

export interface Highlighted {
  lang: string;
  /** Mỗi dòng một mảng token có màu; null = không tô (file lớn / không rõ ngôn ngữ) */
  lines: ThemedToken[][] | null;
  bg: string;
}

export async function highlight(file: string, text: string): Promise<Highlighted> {
  const lang = await langOf(file);
  const { hl } = await highlighter();
  const bg = hl.getTheme(THEME).bg;
  if (lang === 'text' || text.length > MAX_HIGHLIGHT_BYTES) return { lang, lines: null, bg };
  await hl.loadLanguage(lang as never);
  const { tokens } = hl.codeToTokens(text, { lang, theme: THEME });
  return { lang, lines: tokens, bg };
}

/** Nhãn ngôn ngữ ở thanh trên popup */
export async function langLabel(lang: string): Promise<string> {
  if (lang === 'text') return 'Văn bản';
  const { bundledLanguagesInfo } = await import('shiki');
  const info = bundledLanguagesInfo.find((l) => l.id === lang || l.aliases?.includes(lang));
  return info?.name ?? lang;
}
