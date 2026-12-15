import { execFile } from 'node:child_process';
import { access, appendFile, chmod, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type Harness, normalizeHarness, ruleOn, type RuleId } from '../../shared/harness.ts';

// Đọc / ghi cấu hình quy trình của một repo (.claude/harness/harness.json) và cài các script hook
// (.claude/harness/*.sh, khai báo trong .claude/settings.local.json). Chỉ ghi khi người dùng bấm lưu.
// Cả thư mục là file riêng của máy: có .gitignore riêng, không vào git.

const execFileAsync = promisify(execFile);

export const SCRIPTS_DIR = path.join('.claude', 'harness');
export const HARNESS_FILE = path.join(SCRIPTS_DIR, 'harness.json');
/** File settings riêng truyền cho Agent bằng `claude --settings` (đường dẫn tuyệt đối tới script ở repo gốc) */
export const AGENT_SETTINGS = path.join(SCRIPTS_DIR, 'agent-settings.json');
/** Settings cá nhân của Claude Code: phiên chính đọc hook ở đây, không commit */
export const LOCAL_SETTINGS = path.join('.claude', 'settings.local.json');
/** Dấu nhận biết hook của quy trình trong settings, để thay đúng phần của mình */
const MARK = '.claude/harness/';
/** Chỗ lưu cũ (trước khi đổi tên): đọc được để chuyển sang, lưu lại thì dọn */
const OLD_DIR = '.webtool';
const OLD_MARK = '.webtool/harness/';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Dò lệnh test / lint theo loại repo */
export async function detectCommands(repo: string): Promise<{ test: string; lint: string }> {
  try {
    const pkg = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    const runner = (await exists(path.join(repo, 'pnpm-lock.yaml'))) ? 'pnpm' : (await exists(path.join(repo, 'yarn.lock'))) ? 'yarn' : 'npm';
    const scripts = pkg.scripts ?? {};
    const hasTest = scripts.test && !/no test specified/.test(scripts.test);
    return {
      test: hasTest ? `${runner} test` : '',
      lint: scripts.lint ? `${runner} run lint` : scripts.typecheck ? `${runner} run typecheck` : '',
    };
  } catch {
    // Không phải repo Node
  }
  if (await exists(path.join(repo, 'go.mod'))) return { test: 'go test ./...', lint: 'go vet ./...' };
  if ((await exists(path.join(repo, 'pyproject.toml'))) || (await exists(path.join(repo, 'pytest.ini')))) return { test: 'pytest -q', lint: '' };
  if (await exists(path.join(repo, 'pom.xml'))) return { test: 'mvn -q test', lint: '' };
  if ((await exists(path.join(repo, 'build.gradle'))) || (await exists(path.join(repo, 'build.gradle.kts')))) return { test: './gradlew test', lint: '' };
  return { test: '', lint: '' };
}

/** Cấu hình quy trình của repo; chưa có file thì mặc định "An toàn" với lệnh tự dò */
export async function readHarness(repo: string): Promise<{ harness: Harness; saved: boolean }> {
  const commands = await detectCommands(repo);
  for (const file of [HARNESS_FILE, path.join(OLD_DIR, 'harness.json')]) {
    try {
      const raw = JSON.parse(await readFile(path.join(repo, file), 'utf8'));
      return { harness: normalizeHarness(raw, commands), saved: true };
    } catch {
      // Chưa có ở chỗ này, thử chỗ cũ
    }
  }
  return { harness: normalizeHarness(null, commands), saved: false };
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.web-tool.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

// ---- Script hook ----

/** Hàm đọc một trường JSON từ stdin: python3, không có thì node, không có nữa thì sed */
const JGET = `jget() {
  python3 -c 'import sys, json
d = json.load(sys.stdin)
for k in sys.argv[1].split("."):
    d = d.get(k, "") if isinstance(d, dict) else ""
print(d if isinstance(d, str) else json.dumps(d))' "$1" 2>/dev/null && return
  node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{let d=JSON.parse(s);for(const k of process.argv[1].split("."))d=d&&typeof d==="object"?d[k]:"";process.stdout.write(typeof d==="string"?d:JSON.stringify(d??""))})' "$1" 2>/dev/null && return
  key=\${1##*.}; sed -n "s/.*\\"$key\\"[[:space:]]*:[[:space:]]*\\"\\([^\\"]*\\)\\".*/\\1/p" | head -1
}`;

const HEAD = (title: string) => `#!/bin/sh
# Web Tool · quy trình Agent · ${title}
# File do Web Tool sinh ra (Quy trình › Lưu). Sửa ở màn Quy trình để không bị ghi đè.
${JGET}
block() { printf 'Web Tool chặn: %s\\n' "$1" >&2; exit 2; }
`;

function protectFiles(): string {
  return `${HEAD('Không cho sửa file bí mật và file cấu hình cá nhân (PreToolUse Edit|Write)')}
input=$(cat)
f=$(printf '%s' "$input" | jget tool_input.file_path)
[ -z "$f" ] && exit 0
root="\${CLAUDE_PROJECT_DIR:-$PWD}"
case "$f" in /*) abs="$f" ;; *) abs="$root/$f" ;; esac
case "$abs" in *"/../"*) block "đường dẫn có .. ($f)" ;; esac
name=$(basename "$abs")
case "$name" in .env|.env.*|CLAUDE.local.md) block "$name là file bí mật / cấu hình cá nhân" ;; esac
case "$abs" in */.claude/settings.local.json) block "settings.local.json là cấu hình cá nhân" ;; esac
case "$abs" in "$root"/*) ;; *) block "$f nằm ngoài thư mục làm việc của Agent" ;; esac
exit 0
`;
}

function guardBash(root: string): string {
  return `${HEAD('Không cho chạy lệnh nguy hiểm (PreToolUse Bash)')}
input=$(cat)
cmd=$(printf '%s' "$input" | jget tool_input.command)
[ -z "$cmd" ] && exit 0
if printf '%s' "$cmd" | grep -Eq '(^|[;&|[:space:]])rm[[:space:]]+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|-r[[:space:]]+-f|-f[[:space:]]+-r|--recursive[[:space:]]+--force|--force[[:space:]]+--recursive)'; then
  block "không chạy rm -rf"
fi
if printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+push([^;&|]*)([[:space:]]-f([[:space:]]|$)|--force)'; then
  block "không push --force"
fi
if printf '%s' "$cmd" | grep -Eq '(npm|pnpm|yarn)[[:space:]]+publish'; then
  block "không publish package"
fi
# Gọi mạng: chỉ cho các máy trong danh sách cho phép
allow="${path.join(root, SCRIPTS_DIR, 'allowed-hosts.txt')}"
for host in $(printf '%s' "$cmd" | grep -Eo '(curl|wget|http|https)[^;&|]*' | grep -Eo 'https?://[^/:"'"'"' ]+' | sed 's#https\\{0,1\\}://##'); do
  case "$host" in localhost|127.0.0.1|0.0.0.0|::1) continue ;; esac
  if [ -f "$allow" ] && grep -qx "$host" "$allow"; then continue; fi
  block "gọi mạng tới $host không có trong danh sách cho phép (.claude/harness/allowed-hosts.txt)"
done
exit 0
`;
}

function format(): string {
  return `${HEAD('Tự dọn code gọn sau mỗi lần sửa (PostToolUse Edit|Write)')}
input=$(cat)
f=$(printf '%s' "$input" | jget tool_input.file_path)
[ -z "$f" ] || [ ! -f "$f" ] && exit 0
cd "\${CLAUDE_PROJECT_DIR:-$PWD}" || exit 0
[ -x node_modules/.bin/prettier ] && node_modules/.bin/prettier --write --log-level silent "$f" >/dev/null 2>&1
case "$f" in *.js|*.jsx|*.ts|*.tsx|*.mjs|*.cjs)
  [ -x node_modules/.bin/eslint ] && node_modules/.bin/eslint --fix "$f" >/dev/null 2>&1 ;;
esac
exit 0
`;
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function stopGate(h: Harness): string {
  const checks = [h.commands.test, h.commands.lint].filter(Boolean);
  return `${HEAD('Test còn đỏ thì không được báo "xong" (Stop)')}
input=$(cat)
sid=$(printf '%s' "$input" | jget session_id)
state="\${TMPDIR:-/tmp}/webtool-gate-\${sid:-none}"
now=$(date +%s)
# Hook có thể được khai báo hai nơi (repo và --settings của Agent) và chạy song song:
# bản đến sau chờ bản đầu chạy xong rồi dùng lại kết quả của nó
if ! mkdir "$state.lock" 2>/dev/null; then
  i=0
  while [ -d "$state.lock" ] && [ $i -lt 900 ]; do sleep 1; i=$((i + 1)); done
  if [ -f "$state.result" ] && [ "$(head -1 "$state.result")" -ge "$now" ]; then
    code=$(sed -n 2p "$state.result"); tail -n +3 "$state.result" >&2; exit "$code"
  fi
  mkdir "$state.lock" 2>/dev/null
fi
trap 'rmdir "$state.lock" 2>/dev/null' EXIT
report() {
  [ -n "$WEB_TOOL_AGENT_TOKEN" ] || return 0
  curl -sf -m 2 -X POST "$WEB_TOOL_AGENT_URL/gate" -H "X-Web-Tool-Token: $WEB_TOOL_AGENT_TOKEN" \\
    -H "X-Gate-Result: $1" -H "X-Gate-Attempt: $2" -H "X-Gate-Max: ${h.limits.autoFixRetries}" \\
    -H 'Content-Type: text/plain' --data-binary @"$state.out" >/dev/null 2>&1
  return 0
}
finish() { { echo "$now"; echo "$1"; [ "$1" = 2 ] && cat "$state.msg"; } > "$state.result"; [ "$1" = 2 ] && cat "$state.msg" >&2; exit "$1"; }
cd "\${CLAUDE_PROJECT_DIR:-$PWD}" || exit 0
: > "$state.out"
ok=1
${checks.length === 0 ? '# Repo chưa có lệnh test / lint: luôn cho qua\n' : checks.map((c) => `if ! sh -c ${shq(c)} >> "$state.out" 2>&1; then ok=0; fi`).join('\n')}
if [ $ok = 1 ]; then
  rm -f "$state.count"; report pass 0; finish 0
fi
n=$(cat "$state.count" 2>/dev/null || echo 0); n=$((n + 1))
if [ $n -le ${h.limits.autoFixRetries} ]; then
  echo $n > "$state.count"; report fail $n
  { printf 'Test / kiểm tra code còn đỏ (lần tự sửa %s/%s). Sửa cho xanh rồi mới dừng. Kết quả cuối:\\n' $n ${h.limits.autoFixRetries}; tail -40 "$state.out"; } > "$state.msg"
  finish 2
fi
rm -f "$state.count"; report final $n; finish 0
`;
}

function notify(): string {
  return `${HEAD('Báo cho bạn khi Agent cần hỏi (Notification)')}
cat >/dev/null
# Trong Web Tool: Web Tool đã nhận sự kiện qua hook của nó (chấm vàng trên tab, panel, âm báo)
[ -n "$WEB_TOOL_AGENT_TOKEN" ] && exit 0
command -v osascript >/dev/null 2>&1 && osascript -e 'display notification "Agent đang chờ bạn" with title "Claude Code"' >/dev/null 2>&1
exit 0
`;
}

function logTokens(root: string): string {
  return `${HEAD('Ghi lại token và thời gian đã dùng (SubagentStop)')}
input=$(cat)
sid=$(printf '%s' "$input" | jget session_id)
tp=$(printf '%s' "$input" | jget transcript_path)
mkdir -p ${shq(path.join(root, SCRIPTS_DIR))} 2>/dev/null
printf '%s\\t%s\\t%s\\t%s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "\${CLAUDE_PROJECT_DIR:-$PWD}" "$sid" "$tp" >> ${shq(path.join(root, SCRIPTS_DIR, 'usage.log'))}
exit 0
`;
}

interface HookSpec {
  rule: RuleId;
  event: string;
  matcher?: string;
  file: string;
  timeout: number;
  body: string;
}

function specs(root: string, h: Harness): HookSpec[] {
  return [
    { rule: 'protect-files', event: 'PreToolUse', matcher: 'Edit|Write|MultiEdit', file: 'protect-files.sh', timeout: 10, body: protectFiles() },
    { rule: 'guard-bash', event: 'PreToolUse', matcher: 'Bash', file: 'guard-bash.sh', timeout: 10, body: guardBash(root) },
    { rule: 'format', event: 'PostToolUse', matcher: 'Edit|Write|MultiEdit', file: 'format.sh', timeout: 60, body: format() },
    { rule: 'tests-green', event: 'Stop', file: 'stop-gate.sh', timeout: 900, body: stopGate(h) },
    { rule: 'notify', event: 'Notification', file: 'notify.sh', timeout: 10, body: notify() },
    { rule: 'log-tokens', event: 'SubagentStop', file: 'log-tokens.sh', timeout: 10, body: logTokens(root) },
  ];
}

type HookEntry = { type?: string; command?: string; timeout?: number };
type HookGroup = { matcher?: string; hooks?: HookEntry[] };
type Settings = { hooks?: Record<string, HookGroup[]>; [key: string]: unknown };

/** Bỏ hook của quy trình khỏi settings, giữ nguyên mọi hook khác */
function withoutHarness(settings: Settings): Settings {
  const hooks: Record<string, HookGroup[]> = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    const kept = groups
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((x) => !(typeof x.command === 'string' && (x.command.includes(MARK) || x.command.includes(OLD_MARK)))) }))
      .filter((g) => g.hooks.length > 0);
    if (kept.length > 0) hooks[event] = kept;
  }
  const { hooks: _old, ...rest } = settings;
  return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

function withHarness(settings: Settings, list: HookSpec[], commandOf: (s: HookSpec) => string): Settings {
  const base = withoutHarness(settings);
  const hooks = { ...(base.hooks ?? {}) };
  for (const s of list) {
    const group: HookGroup = { hooks: [{ type: 'command', command: commandOf(s), timeout: s.timeout }] };
    if (s.matcher) group.matcher = s.matcher;
    hooks[s.event] = [...(hooks[s.event] ?? []), group];
  }
  return Object.keys(hooks).length > 0 ? { ...base, hooks } : base;
}

async function readSettings(file: string): Promise<Settings | null> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${path.relative(path.dirname(path.dirname(file)), file)} không phải JSON hợp lệ, chưa ghi được hook: ${(err as Error).message}`);
  }
}

/**
 * File riêng của máy (mặc định settings.local.json) chưa bị git bỏ qua thì thêm vào .git/info/exclude
 * (chỉ máy này, không đổi .gitignore của repo). Dùng chung với đồng bộ dữ liệu Claude CLI.
 */
export async function excludeLocal(repo: string, relFile: string = LOCAL_SETTINGS): Promise<void> {
  try {
    await execFileAsync('git', ['check-ignore', '-q', relFile], { cwd: repo, timeout: 5000 });
    return;
  } catch {
    // Chưa bị bỏ qua (hoặc không phải repo git)
  }
  try {
    const rel = (await execFileAsync('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: repo, timeout: 5000 })).stdout.trim();
    const file = path.resolve(repo, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `\n# Claude Code: file cá nhân\n/${relFile.split(path.sep).join('/')}\n`);
  } catch {
    // Không phải repo git: không có gì để bỏ qua
  }
}

/** Dọn chỗ lưu cũ (.webtool/): hook trong .claude/settings.json và file quy trình; góp ý khoanh vùng giữ nguyên */
async function removeOld(repo: string, written: string[]): Promise<void> {
  const shared = path.join(repo, '.claude', 'settings.json');
  const settings = await readSettings(shared);
  if (settings) {
    const next = withoutHarness(settings);
    if (JSON.stringify(next) !== JSON.stringify(settings)) {
      await writeAtomic(shared, `${JSON.stringify(next, null, 2)}\n`);
      written.push(path.join('.claude', 'settings.json'));
    }
  }
  const old = path.join(repo, OLD_DIR);
  for (const name of ['harness', 'harness.json', 'usage.log', '.gitignore']) await rm(path.join(old, name), { recursive: true, force: true });
  try {
    if ((await readdir(old)).length === 0) await rmdir(old);
  } catch {
    // Không có thư mục cũ
  }
}

/**
 * Lưu quy trình: ghi .claude/harness/ (cấu hình, script của các luật đang bật, settings cho Agent)
 * và khai báo hook trong .claude/settings.local.json (chỉ thay phần của quy trình, hook khác giữ nguyên).
 */
export async function saveHarness(repo: string, h: Harness): Promise<string[]> {
  // Đọc trước để settings hỏng thì báo lỗi khi chưa ghi gì
  const localPath = path.join(repo, LOCAL_SETTINGS);
  const local = (await readSettings(localPath)) ?? {};
  await readSettings(path.join(repo, '.claude', 'settings.json'));

  const written: string[] = [];
  // Cả thư mục là file riêng của máy (đường dẫn tuyệt đối, log): không vào git
  const ignore = path.join(repo, SCRIPTS_DIR, '.gitignore');
  await writeAtomic(ignore, '# Quy trình Agent: file riêng của máy, không commit\n*\n');
  written.push(path.join(SCRIPTS_DIR, '.gitignore'));

  const { preset: _p, ...stored } = h;
  await writeAtomic(path.join(repo, HARNESS_FILE), `${JSON.stringify({ preset: h.preset, ...stored }, null, 2)}\n`);
  written.push(HARNESS_FILE);

  const on = specs(repo, h).filter((s) => ruleOn(h, s.rule));
  for (const s of on) {
    const file = path.join(repo, SCRIPTS_DIR, s.file);
    await writeAtomic(file, s.body);
    await chmod(file, 0o755);
    written.push(path.join(SCRIPTS_DIR, s.file));
  }

  // Agent chạy trong worktree (không có thư mục này): trỏ thẳng tới script ở repo gốc
  const agentSettings = withHarness({}, on, (s) => shq(path.join(repo, SCRIPTS_DIR, s.file)));
  await writeAtomic(path.join(repo, AGENT_SETTINGS), `${JSON.stringify(agentSettings, null, 2)}\n`);
  written.push(AGENT_SETTINGS);

  await excludeLocal(repo);
  const next = withHarness(local, on, (s) => `"$CLAUDE_PROJECT_DIR"/${MARK}${s.file}`);
  await writeAtomic(localPath, `${JSON.stringify(next, null, 2)}\n`);
  written.push(LOCAL_SETTINGS);

  await removeOld(repo, written);
  return written;
}

/** Đường dẫn settings cho Agent nếu repo đã lưu quy trình */
export async function agentSettingsPath(repo: string): Promise<string | null> {
  for (const file of [path.join(repo, AGENT_SETTINGS), path.join(repo, OLD_DIR, 'harness', 'agent-settings.json')]) {
    if (await exists(file)) return file;
  }
  return null;
}

/** Nội dung script sẽ sinh (để test) */
export const scriptBodies = (repo: string, h: Harness) => Object.fromEntries(specs(repo, h).map((s) => [s.file, s.body]));
