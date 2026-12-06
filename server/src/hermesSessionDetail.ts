/**
 * Session detail endpoint for the Hermes provider.
 *
 * The office already knows which Hermes session each character belongs to, but
 * the webview has no way to read that session's transcript: the provider only
 * forwards hook events. This route answers the two questions a human asks when
 * a character is stuck — "what is it doing?" and "what did it just do?" — with
 * a read-only query against Hermes' own state database.
 *
 * Read-only by construction: the connection is opened with `readOnly: true`,
 * every statement is a SELECT, and nothing here writes to HERMES_HOME.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface HermesSessionSummary {
  id: string;
  name: string;
  model: string;
  status: string;
  toolName: string;
  toolCalls: number;
  tokens: number;
  startedAt: number;
  endedAt: number | null;
  cwd: string | null;
}

export interface HermesSessionMessage {
  role: string;
  toolName: string | null;
  content: string;
  timestamp: number | null;
}

export interface HermesSessionDetail {
  session: HermesSessionSummary | null;
  messages: HermesSessionMessage[];
  error?: string;
}

const TULIS = new Set(['write_file', 'patch', 'skill_manage', 'kanban_create', 'kanban_complete']);
const BACA = new Set([
  'read_file',
  'search_files',
  'web_search',
  'web_extract',
  'skill_view',
  'vision_analyze',
  'browser_exec',
]);
const KERJA = new Set(['terminal', 'execute_code', 'delegate_task', 'tool_call']);

/** Where Hermes keeps its state database, honouring HERMES_HOME. */
export function hermesStatePath(): string {
  const home = process.env.HERMES_HOME || path.join(process.env.HOME || '', '.hermes');
  return path.join(home, 'state.db');
}

function openReadOnly(file: string): DatabaseSync | null {
  if (!fs.existsSync(file)) return null;
  try {
    return new DatabaseSync(file, { readOnly: true });
  } catch {
    return null;
  }
}

/** Activity label for the office, derived from the newest message's tool. */
function statusFor(role: string, toolName: string): string {
  if (TULIS.has(toolName)) return 'menulis';
  if (BACA.has(toolName)) return 'membaca';
  if (KERJA.has(toolName)) return 'kerja';
  if (role === 'assistant') return 'berpikir';
  return 'menunggu';
}

/** Active sessions (anything not ended, or ended in the last 5 minutes). */
export function listHermesSessions(limit = 12): HermesSessionSummary[] {
  const db = openReadOnly(hermesStatePath());
  if (!db) return [];
  try {
    const rows = db
      .prepare(
        `SELECT id, COALESCE(display_name, source, 'sesi') AS nama, COALESCE(model, '') AS model,
                COALESCE(tool_call_count, 0) AS toolCalls,
                COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) AS tokens,
                COALESCE(started_at, 0) AS startedAt, ended_at AS endedAt, cwd
           FROM sessions
          WHERE ended_at IS NULL OR ended_at > (strftime('%s','now') - 300)
          ORDER BY COALESCE(ended_at, 9e18) DESC, started_at DESC
          LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const id = String(r.id);
      const last = db
        .prepare(
          `SELECT role, COALESCE(tool_name, '') AS tool FROM messages
            WHERE session_id = ? ORDER BY rowid DESC LIMIT 1`,
        )
        .get(id) as { role?: string; tool?: string } | undefined;
      const role = last?.role ?? 'assistant';
      const toolName = last?.tool ?? '';
      return {
        id,
        name: String(r.nama),
        model: String(r.model),
        status: statusFor(role, toolName),
        toolName,
        toolCalls: Number(r.toolCalls || 0),
        tokens: Number(r.tokens || 0),
        startedAt: Number(r.startedAt || 0),
        endedAt: r.endedAt === null ? null : Number(r.endedAt),
        cwd: r.cwd ? String(r.cwd) : null,
      };
    });
  } finally {
    db.close();
  }
}

/** One session plus its most recent messages, oldest first. */
export function hermesSessionDetail(id: string, messageLimit = 15): HermesSessionDetail {
  if (!/^[A-Za-z0-9_.:-]{4,80}$/.test(id)) {
    return { session: null, messages: [], error: 'id sesi tidak valid' };
  }
  const db = openReadOnly(hermesStatePath());
  if (!db) return { session: null, messages: [], error: 'state.db Hermes tidak ditemukan' };
  try {
    const row = db
      .prepare(
        `SELECT id, COALESCE(display_name, source, 'sesi') AS nama, COALESCE(model, '') AS model,
                COALESCE(tool_call_count, 0) AS toolCalls,
                COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) AS tokens,
                COALESCE(started_at, 0) AS startedAt, ended_at AS endedAt, cwd
           FROM sessions WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return { session: null, messages: [], error: 'sesi tidak ditemukan' };

    const msgs = db
      .prepare(
        `SELECT role, tool_name, COALESCE(content, '') AS content, timestamp
           FROM messages WHERE session_id = ? ORDER BY rowid DESC LIMIT ?`,
      )
      .all(id, messageLimit) as Array<Record<string, unknown>>;

    const messages: HermesSessionMessage[] = msgs.reverse().map((m) => ({
      role: String(m.role ?? ''),
      toolName: m.tool_name ? String(m.tool_name) : null,
      content: String(m.content ?? '').slice(0, 600),
      timestamp: m.timestamp === null || m.timestamp === undefined ? null : Number(m.timestamp),
    }));

    const lastTool = [...messages].reverse().find((m) => m.toolName)?.toolName ?? '';
    return {
      session: {
        id: String(row.id),
        name: String(row.nama),
        model: String(row.model),
        status: statusFor(messages.at(-1)?.role ?? 'assistant', lastTool),
        toolName: lastTool,
        toolCalls: Number(row.toolCalls || 0),
        tokens: Number(row.tokens || 0),
        startedAt: Number(row.startedAt || 0),
        endedAt: row.endedAt === null ? null : Number(row.endedAt),
        cwd: row.cwd ? String(row.cwd) : null,
      },
      messages,
    };
  } finally {
    db.close();
  }
}
