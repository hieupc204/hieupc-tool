import { useState } from 'react';
import type { SplitCard as Card } from '../../../../server/parallel/split.ts';
import { request } from '../repos.ts';

// Thẻ trong terminal khi yêu cầu có nhiều việc (mục 7, ảnh 25–27): 1 = chạy như bình thường, 2 = N Agent song song.

export type SplitCardData = Card;

const enc = encodeURIComponent;
export const splitApi = {
  choose: (session: string, choice: 1 | 2, n?: number) =>
    request<{ card: Card | null }>(`/api/parallel/split/${enc(session)}`, { method: 'POST', body: JSON.stringify({ choice, n }) }),
  agents: (session: string, n: number) =>
    request<{ card: Card }>(`/api/parallel/split/${enc(session)}/agents`, { method: 'POST', body: JSON.stringify({ n }) }),
  dismiss: (session: string) => request(`/api/parallel/split/${enc(session)}`, { method: 'DELETE' }),
};

const baseName = (f: string) => f.split('/').pop() ?? f;

interface Props {
  card: Card;
  onChoose: (choice: 1 | 2) => void;
  onOpenParallel?: () => void;
}

export function SplitCard({ card, onChoose, onOpenParallel }: Props) {
  const [error, setError] = useState<string | null>(null);
  const agentOf = new Map<number, number>();
  card.plan.agents.forEach((items, a) => items.forEach((i) => agentOf.set(i, a + 1)));
  const maxN = Math.min(card.plan.groups, card.maxAgents);
  const n = card.plan.agents.length;
  const ready = card.status === 'ready';
  const shared = card.plan.sharedFiles;
  const setN = (next: number) => {
    setError(null);
    splitApi.agents(card.sessionId, next).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };
  const close = () => void splitApi.dismiss(card.sessionId).catch(() => {});

  if (card.status === 'done' || card.status === 'error') {
    return (
      <div className={`sc sc-done${card.status === 'error' ? ' is-err' : ''}`} role="status">
        <span>{card.status === 'done' ? '✓' : '✕'}</span>
        <p>{card.message}</p>
        {card.status === 'done' && onOpenParallel && (
          <button className="sc-link" onClick={onOpenParallel}>
            Mở bảng Chạy song song
          </button>
        )}
        <button className="sc-x" aria-label="Đóng" onClick={close}>
          ✕
        </button>
      </div>
    );
  }

  return (
    <div className="sc" role="dialog" aria-label="Chọn cách chạy">
      <div className="sc-h">
        <b>
          <span className="sc-ico">⑂</span> Yêu cầu này có {card.items.length} việc, chia cho nhiều Agent được
        </b>
        <button className="sc-x" title="Bỏ yêu cầu này" aria-label="Bỏ" onClick={close}>
          ✕
        </button>
      </div>
      <p className="sc-sub">
        {card.status === 'analyzing' ? (
          'Claude đang đoán file mỗi việc sẽ sửa để gom việc trùng file…'
        ) : (
          <>
            {shared.length > 0 && (
              <>
                Có việc cùng sửa <code>{shared.slice(0, 2).join(', ')}</code> nên để chung 1 Agent.{' '}
              </>
            )}
            Gợi ý chạy <b>{Math.max(2, Math.min(card.plan.groups, card.maxAgents))} Agent</b>.
          </>
        )}
      </p>
      <ol className="sc-items">
        {card.items.map((it, i) => (
          <li key={i}>
            <span className="sc-n">{i + 1}</span>
            <span className="sc-t">{it.title}</span>
            <code>{it.files.slice(0, 2).map(baseName).join(', ')}</code>
            <span className="sc-agent">Agent {agentOf.get(i)}</span>
          </li>
        ))}
      </ol>
      <div className="sc-opts">
        <button className="sc-opt" disabled={card.status === 'working'} onClick={() => onChoose(1)}>
          <kbd>1</kbd>
          <b>Chạy như bình thường</b>
          <small>
            1 Agent làm lần lượt {card.items.length} việc ngay ở phiên này, trên nhánh hiện tại.
          </small>
          <code>
            ước ~{card.estimate.normal.minutes} phút · {card.estimate.normal.reviews} lần review
          </code>
        </button>
        <div
          className={`sc-opt is-rec${!card.repo || card.status === 'analyzing' ? ' is-off' : ''}`}
          role="button"
          tabIndex={0}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('.sc-step')) return;
            if (ready && card.repo) onChoose(2);
          }}
        >
          <kbd>2</kbd>
          <b>
            {card.status === 'working' ? 'Đang tạo Agent…' : `Chạy ${n} Agent song song`} <span className="sc-tag">Gợi ý</span>
          </b>
          <small>
            {card.repo ? 'Mỗi Agent một nhánh riêng, đi qua quy trình kế hoạch, test, review.' : 'Thư mục này chưa thuộc repo đã lưu trong Web Tool.'}
          </small>
          <code>
            ước ~{card.estimate.parallel.minutes} phút · {card.estimate.parallel.reviews} lần review
          </code>
          <span className="sc-step">
            Số Agent
            <button disabled={!ready || n <= 1} onClick={() => setN(n - 1)} aria-label="Bớt Agent">
              −
            </button>
            <b>{n}</b>
            <button disabled={!ready || n >= maxN} onClick={() => setN(n + 1)} aria-label="Thêm Agent">
              +
            </button>
            <small>
              tối đa {maxN}
              {shared.length > 0 && maxN < card.items.length ? ' vì có việc trùng file' : maxN === card.maxAgents ? ' theo quy trình' : ''}
            </small>
          </span>
        </div>
      </div>
      {error && <p className="sc-err">{error}</p>}
      {ready && <p className="sc-hint">Bấm phím 1 hoặc 2 để chọn.</p>}
    </div>
  );
}
