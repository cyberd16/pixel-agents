import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { serverToken } from '../transport/serverToken.js';
import { Button } from './ui/Button.js';

/**
 * Hermes session detail.
 *
 * The office answers "who is working"; this panel answers "on what, and what
 * did it just do". It reads the provider's read-only HTTP view of Hermes'
 * state.db, so it never opens the database itself and never needs a second
 * copy of the token: `serverToken` is the one the page was opened with.
 *
 * Kept deliberately separate from the office state store: a detail panel that
 * re-renders on every hook event would be unreadable while an agent works, so
 * it polls on its own slow cadence instead.
 */

interface SessionSummary {
  id: string;
  name: string;
  model: string;
  status: string;
  toolName: string;
  toolCalls: number;
  tokens: number;
  endedAt: number | null;
}

interface SessionMessage {
  role: string;
  toolName: string | null;
  content: string;
  timestamp: number | null;
}

interface SessionDetail {
  session: SessionSummary | null;
  messages: SessionMessage[];
  error?: string;
}

const STATUS_STYLE: Record<string, string> = {
  menulis: 'text-accent-bright',
  membaca: 'text-text',
  kerja: 'text-status-success',
  berpikir: 'text-text-muted',
  menunggu: 'text-status-permission',
};

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function jam(ts: number | null): string {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toTimeString().slice(0, 8);
}

interface HermesSessionModalProps {
  onClose: () => void;
}

export function HermesSessionModal({ onClose }: HermesSessionModalProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pesanRef = useRef<HTMLDivElement>(null);

  const query = useMemo(() => (serverToken ? `?token=${encodeURIComponent(serverToken)}` : ''), []);

  const muatDaftar = useCallback(async () => {
    try {
      const res = await fetch(`/api/hermes/sessions${query}`);
      if (!res.ok) {
        setError(
          res.status === 401 ? 'Panel butuh URL bertoken.' : `Gagal memuat (${res.status}).`,
        );
        return;
      }
      const data = (await res.json()) as { sessions?: SessionSummary[] };
      const list = data.sessions ?? [];
      setSessions(list);
      setError(null);
      setSelected((prev) => prev ?? list[0]?.id ?? null);
    } catch {
      setError('Server tidak merespons.');
    }
  }, [query]);

  const muatDetail = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/hermes/session${query}&id=${encodeURIComponent(id)}`);
        if (!res.ok) return;
        setDetail((await res.json()) as SessionDetail);
      } catch {
        /* biarkan data lama tampil */
      }
    },
    [query],
  );

  useEffect(() => {
    void muatDaftar();
    const t = setInterval(() => void muatDaftar(), 4000);
    return () => clearInterval(t);
  }, [muatDaftar]);

  useEffect(() => {
    if (!selected) return;
    void muatDetail(selected);
    const t = setInterval(() => void muatDetail(selected), 4000);
    return () => clearInterval(t);
  }, [selected, muatDetail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (pesanRef.current) pesanRef.current.scrollTop = pesanRef.current.scrollHeight;
  }, [detail]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex h-[70vh] w-[min(900px,92vw)] flex-col border-2 border-border bg-bg shadow-pixel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Detail sesi Hermes"
      >
        <div className="flex items-center gap-3 border-b-2 border-border px-4 py-2">
          <span className="text-sm">Detail Sesi Hermes</span>
          <span className="text-xs text-text-muted">{sessions.length} sesi aktif</span>
          <div className="flex-1" />
          <Button size="sm" variant="ghost" onClick={onClose}>
            Tutup
          </Button>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1">
          <div className="w-64 shrink-0 overflow-y-auto border-r-2 border-border">
            {sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelected(s.id)}
                className={`block w-full cursor-pointer border-b border-border px-3 py-2 text-left text-xs hover:bg-btn-hover ${
                  selected === s.id ? 'bg-active-bg' : ''
                }`}
              >
                <div className="truncate text-text">{s.name}</div>
                <div className="flex items-center gap-2 text-[10px] text-text-muted">
                  <span className={STATUS_STYLE[s.status] ?? 'text-text-muted'}>{s.status}</span>
                  <span>{formatTokens(s.tokens)}</span>
                  {s.endedAt ? <span>selesai</span> : null}
                </div>
              </button>
            ))}
            {sessions.length === 0 && !error ? (
              <div className="px-3 py-4 text-xs text-text-muted">Belum ada sesi aktif.</div>
            ) : null}
            {error ? <div className="px-3 py-4 text-xs text-status-error">{error}</div> : null}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {detail?.session ? (
              <div className="border-b border-border px-4 py-2 text-xs text-text-muted">
                <span className="text-text">{detail.session.name}</span>
                <span className="mx-2">·</span>
                {detail.session.model || 'model tidak dicatat'}
                <span className="mx-2">·</span>
                {detail.session.toolCalls} tool
                <span className="mx-2">·</span>
                {formatTokens(detail.session.tokens)} token
                <span className="mx-2">·</span>
                <span className={STATUS_STYLE[detail.session.status] ?? ''}>
                  {detail.session.status}
                </span>
                {detail.session.toolName ? (
                  <span className="text-text-muted"> ({detail.session.toolName})</span>
                ) : null}
              </div>
            ) : null}

            <div
              ref={pesanRef}
              className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3"
              style={{ overflowX: 'hidden' }}
            >
              {(detail?.messages ?? []).map((m, i) => (
                <div
                  key={`${m.timestamp ?? i}-${i}`}
                  className="mb-2 min-w-0 border-l-2 border-border pl-2 text-xs text-text-muted"
                >
                  <div className="mb-0.5 flex gap-2">
                    <span className="text-accent-bright">
                      {m.toolName ? `tool:${m.toolName}` : m.role}
                    </span>
                    <span className="text-[10px]">{jam(m.timestamp)}</span>
                  </div>
                  <div
                    className="text-text"
                    style={{
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    {m.content.trim() ? m.content : '(tanpa isi)'}
                  </div>
                </div>
              ))}
              {detail && detail.messages.length === 0 ? (
                <div className="text-xs text-text-muted">Belum ada pesan pada sesi ini.</div>
              ) : null}
              {detail?.error ? (
                <div className="text-xs text-status-error">{detail.error}</div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
