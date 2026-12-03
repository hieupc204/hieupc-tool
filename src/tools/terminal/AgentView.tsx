import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type AgentState,
  agentDot,
  backgroundCount,
  buildSteps,
  type DotState,
  filesChanged,
  formatDuration,
  isAgentActive,
  type Step,
  stepKind,
  type Subagent,
  stepsDone,
  taskTitle,
  toolLabel,
  type TurnRecord,
} from './agent.ts';
import { HookControl, useAgentSettings, useNow } from './AgentPanel.tsx';
import { GUBI, type GubiAction } from './gubi.js';
import { kindOfTool, STEP_KINDS, type StepKind } from './icons.ts';

// View Agent của panel phải: vòng tiến độ, việc đang làm, timeline các bước, footer có nút Dừng.

const PILL: Record<DotState, string> = { idle: 'Rảnh', run: 'Đang chạy', wait: 'Chờ bạn', ok: 'Xong', stop: 'Đã dừng', error: 'Lỗi' };
const BUBBLE: Record<DotState, string> = { idle: '', run: '', wait: '?', ok: '✓', stop: '■', error: '!' };
const BADGE: Partial<Record<Step['status'], string>> = { done: '✓', cur: '?', fail: '!', stop: '■' };


const CONFETTI_COLORS = ['#f0883e', '#3fa9d6', '#8b7cf6', '#2fb99a', '#e5b13d', '#e06c75'];

/** GUBI ở cỡ panel; chỉ vẽ lại khi đổi tư thế */
function Gubi({ action, size }: { action: GubiAction; size: number }) {
  return <span className="gbm" dangerouslySetInnerHTML={{ __html: GUBI.svg(action, { size }) }} />;
}

/** Mèo GUBI 52px diễn theo việc đang làm, nhãn tư thế bên dưới; xong thì bắn pháo giấy */
function Mascot({ dot, celebrate, act }: { dot: DotState; celebrate: number; act: GubiAction }) {
  return (
    <div className={`mascot is-${dot}`}>
      <Gubi action={act} size={52} />
      {BUBBLE[dot] && <span className={`bub is-${dot}`}>{BUBBLE[dot]}</span>}
      <span className="gbl">GUBI · {GUBI.LABEL[act].toUpperCase()}</span>
      {celebrate > 0 &&
        Array.from({ length: 18 }, (_, k) => {
          const angle = (k / 18) * Math.PI * 2;
          const r = 30 + ((k * 37) % 22);
          return (
            <i
              key={`${celebrate}-${k}`}
              className="conf"
              style={
                {
                  background: CONFETTI_COLORS[k % 6],
                  '--x': `${Math.cos(angle) * r}px`,
                  '--y': `${Math.sin(angle) * r}px`,
                } as CSSProperties
              }
            />
          );
        })}
    </div>
  );
}

/** Ô icon 32×32 của một bước */
export function StepTile({ step, small }: { step: Step; small?: boolean }) {
  const kind = STEP_KINDS[step.kind];
  return (
    <span
      className={small ? `md ${step.status}` : 'tile'}
      style={{ '--c': kind.color } as CSSProperties}
      title={small ? step.title : undefined}
    >
      <span className="tile-icon" dangerouslySetInnerHTML={{ __html: kind.svg }} />
      {!small && BADGE[step.status] && <span className="bd">{BADGE[step.status]}</span>}
    </span>
  );
}

interface Props {
  agent: AgentState | null;
  /** Gửi phím vào terminal: Esc để ngắt agent, phím trả lời câu hỏi… */
  onSend: (data: string) => void;
  /** Lịch sử tiến trình của tab (còn cả khi đã thoát claude) */
  history: TurnRecord[];
  onClearHistory: () => void;
}

export function AgentView({ agent, onSend, history, onClearHistory }: Props) {
  const historyView = <History records={history} onClear={onClearHistory} />;
  if (!agent) return <AgentEmpty history={history.length > 0 ? historyView : null} />;
  return <AgentDetail agent={agent} onSend={onSend} history={historyView} />;
}

/**
 * Các nút trả lời nhanh khi agent đang hỏi. Xin quyền: Có = phím 1 (Yes), Không = Esc (từ chối).
 * Câu hỏi có lựa chọn (AskUserQuestion): phím số của lựa chọn đó. Trả lời kiểu khác thì gõ trong terminal.
 */
export function answerChoices(agent: AgentState): { label: string; keys: string; tone?: 'yes' | 'no' }[] {
  if (agent.status !== 'waiting') return [];
  if (agent.waitingKind === 'permission') {
    return [
      { label: 'Có', keys: '1', tone: 'yes' },
      { label: 'Không', keys: '\x1b', tone: 'no' },
    ];
  }
  if (agent.waitingKind === 'question' && agent.waitingOptions?.length) {
    return agent.waitingOptions.slice(0, 9).map((label, i) => ({ label, keys: String(i + 1) }));
  }
  return [];
}

/** Khung hỏi màu vàng: câu hỏi + nút trả lời nhanh. Dùng trong panel và ngay trên vùng terminal. */
export function AskBox({ agent, onSend, compact }: { agent: AgentState; onSend: (data: string) => void; compact?: boolean }) {
  const choices = answerChoices(agent);
  return (
    <div className={`askbox${compact ? ' is-compact' : ''}`} role="group" aria-label="Agent đang hỏi bạn">
      <div className="ask-q">
        <b>?</b>
        <span title={agent.waitingFor ?? undefined}>{agent.waitingFor ?? 'Agent đang chờ bạn trả lời'}</span>
      </div>
      {choices.length > 0 ? (
        <div className="ask-btns">
          {choices.map((c) => (
            <button key={c.label} className={`ask-btn${c.tone ? ` is-${c.tone}` : ''}`} onClick={() => onSend(c.keys)}>
              {c.label}
            </button>
          ))}
        </div>
      ) : (
        <small className="ask-hint">Trả lời trong terminal</small>
      )}
    </div>
  );
}

function AgentEmpty({ history }: { history: ReactNode }) {
  const state = useAgentSettings();
  const ready = state.hooks?.installed;
  return (
    <div className="view">
      <div className="ab">
      <div className="agent-empty-state">
        <div className="mascot is-idle">
          <Gubi action="ngu" size={52} />
        </div>
        <p>
          {ready ? (
            <>
              Chưa thấy Claude Code chạy trong tab này. Chạy <code>claude</code> trong terminal, giao việc là các bước
              hiện ở đây.
            </>
          ) : (
            <>Bật theo dõi agent để xem Claude Code đang làm bước nào, bao nhiêu subagent đang chạy.</>
          )}
        </p>
        {!ready && <HookControl state={state} />}
        {state.error && <p className="agent-error">{state.error}</p>}
      </div>
      {history}
      </div>
      <div className="foot">
        <i className="dot d-idle" />
        <span className="t">Agent rảnh</span>
      </div>
    </div>
  );
}

function AgentDetail({ agent, onSend, history }: { agent: AgentState; onSend: (data: string) => void; history: ReactNode }) {
  const onStop = () => onSend('\x1b');
  const dot = agentDot(agent);
  const active = isAgentActive(agent);
  const now = useNow(active || agent.subagents.length > 0);
  const finishedSubs = agent.finishedSubagents ?? [];
  const allSubs = [...agent.subagents, ...finishedSubs];
  const subOrder = [...allSubs].sort((a, b) => a.startedAt - b.startedAt).map((s) => s.id);
  const elapsed = agent.turnStartedAt != null ? formatDuration((agent.turnEndedAt ?? now) - agent.turnStartedAt) : '0:00';
  const { steps, fromTodos, hidden } = buildSteps(agent);
  const done = stepsDone(steps);
  const edits = filesChanged(agent);
  const task = taskTitle(agent);
  const shells = backgroundCount(agent);
  const current = steps.find((s) => s.status === 'run' || s.status === 'cur');

  // Xong lượt (không phải bị ngắt): bắn pháo giấy một lần
  const [celebrate, setCelebrate] = useState(0);
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active && agent.status === 'done') {
      setCelebrate((n) => n + 1);
      const timer = setTimeout(() => setCelebrate(0), 1000);
      wasActive.current = active;
      return () => clearTimeout(timer);
    }
    wasActive.current = active;
  }, [active]);

  const background = agent.status === 'background';
  // Đang chạy: chưa gọi tool là đang nghĩ; có subagent mà agent chính rảnh tay là đang giao việc
  // Tư thế GUBI: đang chạy thì theo tool (chưa gọi tool là đang nghĩ), chờ bạn, xong (bước cuối lỗi thì Lỗi), rảnh thì ngủ
  const act: GubiAction =
    dot === 'wait'
      ? 'cho'
      : dot === 'error' || (dot === 'ok' && steps.at(-1)?.status === 'fail')
        ? 'loi'
        : dot === 'ok'
          ? 'xong'
          : dot === 'run' || background
            ? agent.currentTool
              ? (GUBI.map[kindOfTool(agent.currentTool.name, agent.currentTool.command)] ?? 'chay')
              : background
                ? 'chay'
                : 'nghi'
            : 'ngu';
  const footText =
    dot === 'wait'
      ? `Chờ bạn trả lời · ${task}`
      : dot === 'ok'
        ? `Xong · ${task}`
        : dot === 'stop'
          ? `Đã dừng · ${task}`
          : background
            ? `Chờ tác vụ nền (${shells} shell) · ${task}`
            : `Đang chạy · ${current?.title ?? task}`;
  const pill = background ? 'Chờ tác vụ nền' : PILL[dot];

  return (
    <div className="view">
      <div className="ag-top">
        <Mascot dot={dot} celebrate={celebrate} act={act} />
        <div className="ag-head">
          <span className={`pill is-${dot}`}>
            <i className={`dot d-${dot}`} />
            {pill}
          </span>
          <h3 title={task}>{task}</h3>
          <div className="stats">
            <span title="Thời gian lượt này">⏱ {elapsed}</span>
            <span title="Số lần gọi tool">⚙ {agent.toolCount}</span>
            <span title={agent.gitFilesChanged != null ? 'Số file đổi trong git từ đầu lượt' : 'Số file agent đã sửa'}>
              ✎ {edits}
            </span>
            {(agent.subagents.length > 0 || agent.subagentsDone > 0) && (
              <span title="Subagent đang chạy">◈ {agent.subagents.length}</span>
            )}
          </div>
        </div>
      </div>

      <div className="ab">
        {/* Việc đang làm đã hiện ở bước hiện tại, trạng thái ở pill và thanh dưới: chỉ cần ô trả lời khi agent hỏi */}
        {dot === 'wait' && <AskBox agent={agent} onSend={onSend} />}

        {allSubs.length > 0 && (
          <>
            <div className="sh">
              SUBAGENT
              <span>
                {agent.subagents.length > 0 ? `${agent.subagents.length} đang chạy` : ''}
                {agent.subagents.length > 0 && finishedSubs.length > 0 ? ' · ' : ''}
                {finishedSubs.length > 0 ? `${finishedSubs.length} xong` : ''}
              </span>
            </div>
            {allSubs.map((sub) => (
              <SubagentCard
                key={sub.id}
                sub={sub}
                now={now}
                defaultOpen={allSubs.length === 1}
                color={SUB_COLORS[subOrder.indexOf(sub.id) % SUB_COLORS.length]}
              />
            ))}
          </>
        )}

        <div className="sh">
          {fromTodos ? 'CÁC BƯỚC' : 'HOẠT ĐỘNG'}
          <span>{fromTodos ? `${done}/${steps.length}` : `${(agent.actions ?? []).length} việc`}</span>
        </div>
        {steps.length === 0 ? (
          <p className="steps-empty">Agent đang suy nghĩ, chưa làm việc gì…</p>
        ) : (
          <ol className="steps">
            {hidden > 0 && <li className="steps-more">{hidden} việc trước đó</li>}
            {steps.map((step) => (
              <li key={step.key} className={step.status} data-kind={step.kind}>
                <StepTile step={step} />
                <div>
                  <span className="tt">{step.title}</span>
                  <small title={step.detail}>{step.detail}</small>
                </div>
              </li>
            ))}
          </ol>
        )}

        {history}
      </div>

      <div className="foot">
        <i className={`dot d-${dot}`} />
        <span className="t" title={footText}>
          {footText}
        </span>
        <span className="tm">{elapsed}</span>
        {active && (
          <button className="stop-btn" title="Gửi Esc vào terminal để ngắt agent" onClick={onStop}>
            <i />
            Dừng
          </button>
        )}
      </div>
    </div>
  );
}

/** Màu của subagent theo thứ tự xuất hiện trong lượt, để các thẻ cạnh nhau luôn khác màu */
const SUB_COLORS = ['#e879a9', '#3fa9d6', '#2fb99a', '#e5b13d', '#8b7cf6', '#f0883e'];

/** Ô icon nhỏ 18px của một việc (dùng trong thẻ subagent và lịch sử) */
type TileStatus = 'done' | 'run' | 'fail' | 'pending' | 'stop';

function MiniTile({ kind, status }: { kind: StepKind; status: TileStatus }) {
  const info = STEP_KINDS[kind];
  return (
    <span className={`md ${status}`} style={{ '--c': info.color } as CSSProperties}>
      <span className="tile-icon" dangerouslySetInnerHTML={{ __html: info.svg }} />
    </span>
  );
}

const CHECK: Record<string, string> = { done: '✓', run: '●', fail: '!', stop: '■' };

/** Thẻ một subagent: tên, thời gian, việc được giao, các việc nó đã làm, việc đang làm */
function SubagentCard({ sub, now, defaultOpen, color }: { sub: Subagent; now: number; defaultOpen: boolean; color: string }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? defaultOpen;
  const finished = sub.endedAt != null;
  const actions = sub.actions ?? [];
  const failed = actions.some((a) => a.status === 'fail');
  const elapsed = formatDuration((sub.endedAt ?? now) - sub.startedAt);
  const current = sub.currentTool ? (sub.currentTool.command ?? toolLabel(sub.currentTool)) : 'Đang suy nghĩ…';
  const hidden = sub.toolCount - actions.length;
  return (
    <div className={`sub${finished ? ' ok' : ''}${isOpen ? '' : ' closed'}`} style={{ '--sc': color } as CSSProperties}>
      <button className="subh" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        <span className="spin" aria-hidden="true" />
        <b>
          {sub.type}
          <em>{sub.toolCount} việc</em>
        </b>
        <span className="tm">{elapsed}</span>
      </button>
      <button className="subt" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        <span>{sub.description || 'Subagent'}</span>
        <span className="cv">▾</span>
      </button>
      <div className={`sbar${finished ? '' : ' is-busy'}`}>
        <i />
      </div>
      {actions.length > 0 && (
        <ol className="ssteps">
          {hidden > 0 && <li className="ss-more">{hidden} việc trước đó</li>}
          {actions.map((a) => {
            const status = a.status === 'running' ? 'run' : a.status;
            const detail =
              a.status === 'running' ? (a.command ?? 'Đang chạy…') : a.status === 'fail' ? 'Lỗi' : (a.command ?? 'Xong');
            return (
              <li key={a.id} className={`ss ${status}`}>
                <MiniTile kind={kindOfTool(a.name, a.command)} status={status} />
                <div className="st2">
                  <span>{toolLabel(a)}</span>
                  <small title={detail}>{detail}</small>
                </div>
                <span className="ck2">{CHECK[status] ?? ''}</span>
              </li>
            );
          })}
        </ol>
      )}
      <div className="scur">
        <span>{finished ? (failed ? '! Xong, có việc lỗi · đã trả kết quả cho agent chính' : '✓ Xong · đã trả kết quả cho agent chính') : `› ${current}`}</span>
        <i />
      </div>
    </div>
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const clock = (t: number) => {
  const d = new Date(t);
  const sameDay = new Date().toDateString() === d.toDateString();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}${sameDay ? '' : ` ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`}`;
};

const HIST_STATUS = { ok: '✓', fail: '!', stop: '■' } as const;

/** Lịch sử tiến trình: các lượt đã xong hoặc bị dừng của tab này, mới nhất trên cùng */
function History({ records, onClear }: { records: TurnRecord[]; onClear: () => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Lượt vừa được cất vào lịch sử thì hiện lên có hiệu ứng
  const seen = useRef<Set<string> | null>(null);
  const fresh = seen.current ? records.filter((r) => !seen.current!.has(r.id)).map((r) => r.id) : [];
  useEffect(() => {
    seen.current = new Set(records.map((r) => r.id));
  }, [records]);
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <div className="sh hsh">
        LỊCH SỬ TIẾN TRÌNH
        <span className="hsh-r">
          {records.length > 0 && (
            <button className="hclr" onClick={onClear} title="Xoá lịch sử tiến trình của tab này">
              Xoá
            </button>
          )}
          <span>{records.length}</span>
        </span>
      </div>
      {records.length === 0 ? (
        <div className="hempty">Chưa có tiến trình nào trước đó.</div>
      ) : (
        [...records].reverse().map((rec) => {
          const isOpen = open.has(rec.id);
          const status = rec.outcome === 'interrupted' ? 'stop' : rec.failed > 0 ? 'fail' : 'ok';
          const passed = rec.steps.filter((s) => s.status === 'done' || s.status === 'fail').length;
          const dur = formatDuration(rec.endedAt - rec.startedAt);
          const steps = rec.steps.map((s) => {
            const title = rec.fromTodos ? s.title : toolLabel({ name: s.toolName ?? '', summary: s.title });
            const kind = rec.fromTodos
              ? stepKind(s.title, s.toolName ? { name: s.toolName, command: s.command } : undefined)
              : kindOfTool(s.toolName ?? '', s.command);
            const st: TileStatus = s.status === 'stopped' ? 'stop' : s.status;
            return { title, kind, st, detail: s.detail ?? '' };
          });
          return (
            <div key={rec.id} className={`hr${isOpen ? ' open' : ''}${fresh.includes(rec.id) ? ' new' : ''}`}>
              <button className="hrh" aria-expanded={isOpen} onClick={() => toggle(rec.id)}>
                <span className={`hst ${status}`}>{HIST_STATUS[status]}</span>
                <span className="hrt" title={rec.title}>
                  {rec.title}
                </span>
                <span className="hrm">
                  {clock(rec.startedAt)}
                  <span className="hcv">▾</span>
                </span>
              </button>
              {!isOpen ? (
                <div className="hrs">
                  <span className="strip">
                    {steps.slice(0, 14).map((s, i) => (
                      <MiniTile key={i} kind={s.kind} status={s.st} />
                    ))}
                  </span>
                  <small>
                    {passed}/{steps.length} · {dur}
                    {status === 'stop' ? ' · dừng' : ''}
                  </small>
                </div>
              ) : (
                <ol className="ssteps">
                  {steps.map((s, i) => (
                    <li key={i} className={`ss ${s.st}`}>
                      <MiniTile kind={s.kind} status={s.st} />
                      <div className="st2">
                        <span>{s.title}</span>
                        {s.detail && <small title={s.detail}>{s.detail}</small>}
                      </div>
                      <span className="ck2">{s.st === 'done' || s.st === 'fail' ? CHECK[s.st] : ''}</span>
                    </li>
                  ))}
                  <li className="ss-foot">
                    Bắt đầu {clock(rec.startedAt)} · {dur} · ⚙ {rec.toolCount} việc · ✎ {rec.filesChanged} file
                  </li>
                </ol>
              )}
            </div>
          );
        })
      )}
    </>
  );
}
