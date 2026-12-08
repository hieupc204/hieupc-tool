import { spawn } from 'node:child_process';

// Chạy `claude -p` không tương tác, đọc output stream-json để báo tiến độ, lấy JSON ở câu trả lời cuối.
// Gọi bằng spawn với mảng tham số (không qua shell), prompt đưa vào stdin.

export interface ClaudeRunOptions {
  cwd: string;
  prompt: string;
  model?: string;
  timeoutMs?: number;
  /** Mỗi lần có thêm chữ Claude viết ra (toàn bộ chữ tới lúc đó) */
  onText?: (text: string) => void;
  signal?: AbortSignal;
}

/** Test thay bằng bản giả để không gọi claude thật */
export const claudeRunner = {
  run: runClaude,
};

async function runClaude(opts: ClaudeRunOptions): Promise<string> {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', opts.model ?? 'sonnet'];
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, WEB_TOOL_AGENT_TOKEN: '' } });
    let text = '';
    let result: string | null = null;
    let error: string | null = null;
    let rest = '';
    let stderr = '';
    const timer = setTimeout(() => {
      error = 'Claude chạy quá lâu, đã dừng';
      child.kill('SIGTERM');
    }, opts.timeoutMs ?? 10 * 60_000);
    opts.signal?.addEventListener('abort', () => {
      error = 'Đã huỷ';
      child.kill('SIGTERM');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let d: Record<string, unknown>;
        try {
          d = JSON.parse(line);
        } catch {
          continue;
        }
        if (d.type === 'stream_event') {
          const ev = d.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
          if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
            text += ev.delta.text;
            opts.onText?.(text);
          }
        } else if (d.type === 'result') {
          if (d.is_error || d.subtype !== 'success') error = typeof d.result === 'string' && d.result ? d.result : `Claude báo lỗi (${String(d.subtype)})`;
          else result = typeof d.result === 'string' ? d.result : '';
        }
      }
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr = (stderr + c.toString('utf8')).slice(-4000);
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new Error(err.code === 'ENOENT' ? 'Không tìm thấy lệnh claude trên máy' : err.message));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (error) reject(new Error(error));
      else if (result !== null) resolve(result);
      else reject(new Error(`claude thoát mã ${code}${stderr ? `: ${stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`));
    });
    child.stdin.end(opts.prompt);
  });
}

/** Lấy JSON trong câu trả lời: khối ```json … ``` hoặc từ dấu { / [ đầu tới dấu cuối */
export function extractJson(text: string): unknown {
  const fence = /```(?:json)?\s*\n([\s\S]*?)```/.exec(text);
  const body = fence ? fence[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('Claude không trả JSON');
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch (err) {
    throw new Error(`JSON Claude trả về bị hỏng: ${(err as Error).message}`);
  }
}
