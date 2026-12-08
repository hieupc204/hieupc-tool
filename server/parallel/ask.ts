import { writeToSession } from '../terminal.ts';
import { agentForPty, feedbackAgent, ParallelError } from './manager.ts';
import { allowPrompt } from './split.ts';

// Gửi một yêu cầu Web Tool soạn sẵn (bình luận review, nhờ sửa từ Xem trước) cho Claude đang chạy trong một phiên terminal.

/** Test thay để không gõ vào pty thật */
export const askIO = { write: writeToSession };

export async function askClaude(sessionId: string, text: string): Promise<void> {
  const agent = await agentForPty(sessionId);
  if (agent && agent.phase === 'live' && agent.flow) {
    // Agent theo quy trình: quay về bước viết code, sửa xong đi lại cổng test
    await feedbackAgent(agent.id, text);
    return;
  }
  // Prompt Web Tool tự gửi: không tách thành nhiều việc (AGT-10)
  allowPrompt(sessionId, text);
  if (!askIO.write(sessionId, `\x1b[200~${text}\x1b[201~`)) throw new ParallelError(409, 'Phiên terminal đã đóng');
  setTimeout(() => askIO.write(sessionId, '\r'), 120);
}
