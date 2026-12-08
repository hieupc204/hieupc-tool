import { open, stat } from 'node:fs/promises';

// Đọc transcript của phiên claude (~/.claude/projects/…/<phiên>.jsonl): tổng token để áp giới hạn,
// và câu trả lời cuối để gắn vào bình luận Review diff. Đọc dần từ chỗ lần trước dừng.

interface Cursor {
  offset: number;
  rest: string;
  tokens: number;
  /** message.id đã cộng (mỗi lượt gọi API ghi nhiều dòng cùng usage) */
  seen: Set<string>;
  lastText: string;
}

const cursors = new Map<string, Cursor>();

async function advance(file: string): Promise<Cursor> {
  let cur = cursors.get(file);
  if (!cur) {
    cur = { offset: 0, rest: '', tokens: 0, seen: new Set(), lastText: '' };
    cursors.set(file, cur);
  }
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return cur;
  }
  if (size < cur.offset) {
    // File bị ghi lại từ đầu
    cur.offset = 0;
    cur.rest = '';
    cur.tokens = 0;
    cur.seen.clear();
  }
  if (size === cur.offset) return cur;
  const handle = await open(file, 'r');
  try {
    const length = Math.min(size - cur.offset, 32 * 1024 * 1024);
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, cur.offset);
    cur.offset += length;
    const lines = (cur.rest + buf.toString('utf8')).split('\n');
    cur.rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line) continue;
      try {
        const d = JSON.parse(line) as { type?: string; message?: { id?: string; usage?: Record<string, number>; content?: unknown } };
        if (d.type !== 'assistant' || !d.message) continue;
        const u = d.message.usage;
        const id = d.message.id ?? '';
        if (u && !(id && cur.seen.has(id))) {
          if (id) cur.seen.add(id);
          cur.tokens +=
            (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        }
        const content = d.message.content;
        if (Array.isArray(content)) {
          const text = content
            .filter((c): c is { type: string; text: string } => c?.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('\n')
            .trim();
          if (text) cur.lastText = text;
        }
      } catch {
        // Dòng hỏng thì bỏ qua
      }
    }
  } finally {
    await handle.close();
  }
  return cur;
}

/** Tổng token (vào + ra + cache) của phiên */
export async function transcriptTokens(file: string | null): Promise<number> {
  if (!file) return 0;
  return (await advance(file)).tokens;
}

/** Đoạn chữ cuối claude trả lời trong phiên */
export async function lastAssistantText(file: string | null): Promise<string> {
  if (!file) return '';
  return (await advance(file)).lastText;
}
