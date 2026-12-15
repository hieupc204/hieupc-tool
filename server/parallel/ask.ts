import path from 'node:path';
import { sessionAgent, sessionForeground, writeToSession } from '../terminal.ts';
import { agentForPty, feedbackAgent, ParallelError } from './manager.ts';
import { allowPrompt } from './split.ts';

// Gửi một yêu cầu Web Tool soạn sẵn (bình luận review, nhờ sửa từ Xem trước) cho Claude đang chạy trong một phiên terminal.

/** Test thay để không gõ vào pty thật */
export const askIO = { write: writeToSession, agentOf: sessionAgent, foreground: sessionForeground };

const SHELL = /^-?(zsh|bash|sh|fish|dash|ksh|tcsh|csh|nu|pwsh)$/;
/** Chuỗi trong nháy đơn cho shell: ' → '\'' */
export const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * Gửi yêu cầu cho Claude trong phiên. Phiên đang ở shell, chưa chạy claude: mở claude với yêu cầu làm prompt đầu.
 * Trả về 'started' khi vừa mở claude, 'sent' khi gửi vào claude đang chạy.
 */
export async function askClaude(sessionId: string, text: string): Promise<'sent' | 'started'> {
  const agent = await agentForPty(sessionId);
  if (agent && agent.phase === 'live' && agent.flow) {
    // Agent theo quy trình: quay về bước viết code, sửa xong đi lại cổng test
    await feedbackAgent(agent.id, text);
    return 'sent';
  }
  // Prompt Web Tool tự gửi: không tách thành nhiều việc (AGT-10)
  allowPrompt(sessionId, text);
  const fg = askIO.foreground(sessionId);
  if (fg && !askIO.agentOf(sessionId)) {
    const name = path.basename(fg);
    if (SHELL.test(name)) {
      // Shell đang rảnh: mở claude, yêu cầu là prompt đầu tiên
      if (!askIO.write(sessionId, `\x1b[200~claude ${shellQuote(text)}\x1b[201~`)) throw new ParallelError(409, 'Phiên terminal đã đóng');
      setTimeout(() => askIO.write(sessionId, '\r'), 120);
      return 'started';
    }
    // Chương trình khác đang chạy (dev server, test…): gõ vào sẽ lạc mất, không gửi
    if (!/claude|node/i.test(name)) {
      throw new ParallelError(409, `Phiên này đang chạy "${name}", chưa có Claude để nhận. Mở claude trong một tab terminal ở repo này rồi gửi lại.`);
    }
  }
  if (!askIO.write(sessionId, `\x1b[200~${text}\x1b[201~`)) throw new ParallelError(409, 'Phiên terminal đã đóng');
  setTimeout(() => askIO.write(sessionId, '\r'), 120);
  return 'sent';
}
