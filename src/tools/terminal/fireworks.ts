import { type AgentState, filesChanged, type FireworksSettings } from './agent.ts';

/** Ngưỡng của từng tình huống */
export const FAST_MS = 30_000;
export const SLOW_MS = 10 * 60_000;
export const MANY_FILES = 10;

/** Lượt vừa xong có bước / lệnh lỗi không (lỗi rồi agent tự sửa vẫn tính) */
const hadFailure = (agent: AgentState) =>
  agent.todos.some((t) => t.failed) || (agent.actions ?? []).some((a) => a.status === 'fail');

/**
 * Chọn chữ cho pháo hoa theo tình huống của lượt vừa xong, ưu tiên: có lỗi → sửa nhiều file → chạy lâu →
 * xong nhanh → rút ngẫu nhiên. Tình huống nào để trống thì xét tiếp; hết chữ thì chỉ bắn pháo, không ghép chữ.
 */
export function pickFireworksText(agent: AgentState, settings: FireworksSettings, random = Math.random): string {
  const ms = agent.turnStartedAt != null && agent.turnEndedAt != null ? agent.turnEndedAt - agent.turnStartedAt : null;
  const cases: [boolean, string][] = [
    [hadFailure(agent), settings.failed],
    [filesChanged(agent) >= MANY_FILES, settings.manyFiles],
    [ms != null && ms > SLOW_MS, settings.slow],
    [ms != null && ms < FAST_MS, settings.fast],
  ];
  for (const [hit, word] of cases) if (hit && word.trim()) return word.trim();
  const words = settings.random.map((w) => w.trim()).filter(Boolean);
  return words.length ? words[Math.floor(random() * words.length)] : '';
}
