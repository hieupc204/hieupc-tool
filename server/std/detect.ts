import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Template } from './templates.ts';

// Nhận diện stack (mục 5.2): chấm điểm từng mẫu theo detect (files, deps trong package.json, contains),
// chọn mẫu điểm cao nhất; không khớp mẫu nào thì dùng mẫu dự phòng (min).

/** Thư mục không bao giờ quét */
export const SKIP_DIRS = new Set(['node_modules', 'bin', 'obj', 'dist', '.git', 'build', 'target', '.next', 'vendor', '.venv', 'venv', '__pycache__', '.dart_tool', '.expo']);

/** Tên các file trong repo (đường dẫn tương đối, tối đa depth cấp) để nhận diện */
export async function listFiles(root: string, depth = 3, limit = 4000): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string, level: number) => {
    if (out.length >= limit) return;
    const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && level < depth) await walk(p, level + 1);
      } else if (e.isFile()) out.push(p);
      if (out.length >= limit) return;
    }
  };
  await walk('', 0);
  return out;
}

const globRe = (glob: string) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

export interface DetectHit {
  templateId: string;
  score: number;
  reason: string;
  /** Thư mục con khớp mẫu (monorepo); '' = gốc repo */
  dir: string;
}

export interface DetectResult {
  best: DetectHit;
  /** Gợi ý thêm: mẫu khác nhóm (FE + BE) cũng khớp, hoặc mẫu ngang điểm */
  others: DetectHit[];
}

interface PkgDeps {
  [name: string]: string;
}

async function readDeps(root: string, rel: string): Promise<PkgDeps | null> {
  try {
    const pkg = JSON.parse(await readFile(path.join(root, rel), 'utf8')) as {
      dependencies?: PkgDeps;
      devDependencies?: PkgDeps;
      peerDependencies?: PkgDeps;
    };
    return { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies };
  } catch {
    return null;
  }
}

/** Mẫu cụ thể hơn thắng khi ngang điểm (Next/Nest/Expo đều có react / express bên trong) */
const SPECIFIC: Record<string, number> = { next: 3, nest: 3, rn: 3, angular: 2, react: 1, vue: 1 };

/** Chấm một mẫu trên một thư mục (gốc repo hoặc thư mục con); null = không khớp */
async function scoreIn(root: string, dir: string, files: string[], t: Template): Promise<DetectHit | null> {
  const d = t.detect;
  if (d.fallback || !d.files?.length) return null;
  const prefix = dir ? `${dir}/` : '';
  // Các file nằm trong thư mục này (chỉ tính tới 2 cấp con, đủ cho *.csproj trong src/App.Api/)
  const local = files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
  const matched = new Map<string, string[]>();
  for (const pattern of d.files) {
    const re = globRe(pattern);
    const hits = local.filter((f) => f.split('/').length <= 3 && re.test(f.split('/').pop()!));
    if (hits.length) matched.set(pattern, hits);
  }
  if (!matched.size) return null;
  // "artisan + composer.json": cần đủ các file; "pom.xml hoặc build.gradle": một file là đủ
  const needAll = !d.deps?.length && !d.contains && / \+ /.test(t.detectLabel);
  if (needAll && matched.size < d.files.length) return null;
  let score = matched.size * 2;
  const why: string[] = [];
  if (d.deps?.length) {
    const pkg = local.includes('package.json') ? await readDeps(root, `${prefix}package.json`) : null;
    if (!pkg || !d.deps.every((dep) => dep in pkg)) return null;
    score += d.deps.length * 3;
  }
  if (d.contains && Object.keys(d.contains).length) {
    let ok = false;
    for (const [pattern, needle] of Object.entries(d.contains)) {
      const re = globRe(pattern);
      const candidates = local.filter((f) => f.split('/').length <= 3 && re.test(f.split('/').pop()!)).slice(0, 20);
      for (const f of candidates) {
        const text = await readFile(path.join(root, prefix, f), 'utf8').catch(() => '');
        if (text.includes(needle)) {
          ok = true;
          break;
        }
      }
      if (ok) break;
    }
    // Spring: pom.xml HOẶC build.gradle có spring-boot; build.gradle không có trong contains thì đọc thêm
    if (!ok && t.id === 'spring') {
      for (const f of local.filter((x) => /(^|\/)build\.gradle(\.kts)?$/.test(x)).slice(0, 5)) {
        if ((await readFile(path.join(root, prefix, f), 'utf8').catch(() => '')).includes('spring-boot')) ok = true;
      }
    }
    if (!ok) return null;
    score += 4;
  }
  why.push(t.detectLabel);
  return { templateId: t.id, score: score + (SPECIFIC[t.id] ?? 0) * 0.5, reason: dir ? `${dir}/: ${why.join(', ')}` : why.join(', '), dir };
}

/** Các thư mục con cấp 1 trông như một dự án riêng (monorepo: frontend/, backend/, apps/web…) */
function subprojects(files: string[]): string[] {
  const markers = /^(package\.json|go\.mod|pom\.xml|build\.gradle|pyproject\.toml|manage\.py|composer\.json|pubspec\.yaml|angular\.json|app\.json|[^/]+\.csproj|[^/]+\.sln)$/;
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length === 2 && markers.test(parts[1])) dirs.add(parts[0]);
    if (parts.length === 3 && (parts[0] === 'apps' || parts[0] === 'packages' || parts[0] === 'services') && markers.test(parts[2])) {
      dirs.add(`${parts[0]}/${parts[1]}`);
    }
  }
  return [...dirs];
}

export async function detectStack(root: string, templates: Template[], files?: string[]): Promise<DetectResult> {
  const all = files ?? (await listFiles(root));
  const hits: DetectHit[] = [];
  for (const dir of ['', ...subprojects(all)]) {
    for (const t of templates) {
      const hit = await scoreIn(root, dir, all, t);
      // Mẫu khớp ở gốc được ưu tiên hơn ở thư mục con
      if (hit) hits.push(dir ? { ...hit, score: hit.score - 0.25 } : hit);
    }
  }
  const fallback = templates.find((t) => t.detect.fallback) ?? templates.find((t) => t.id === 'min');
  if (!hits.length) {
    return { best: { templateId: fallback?.id ?? 'min', score: 0, reason: fallback?.detectLabel ?? 'Không khớp mẫu nào', dir: '' }, others: [] };
  }
  hits.sort((a, b) => b.score - a.score);
  const best = hits[0];
  const catOf = (id: string) => templates.find((t) => t.id === id)?.cat;
  const seen = new Set([best.templateId]);
  const others: DetectHit[] = [];
  for (const h of hits.slice(1)) {
    if (seen.has(h.templateId)) continue;
    // Monorepo: mẫu khác nhóm (FE ↔ BE / mobile) ở thư mục khác; hoặc mẫu ngang điểm
    const otherGroup = catOf(h.templateId) !== catOf(best.templateId) && h.dir !== best.dir;
    if (otherGroup || h.score === best.score) {
      others.push(h);
      seen.add(h.templateId);
    }
  }
  return { best, others: others.slice(0, 2) };
}
