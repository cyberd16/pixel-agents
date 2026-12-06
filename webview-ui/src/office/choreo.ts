import { transport } from '../transport/index.js';
import type { OfficeState } from './engine/officeState.js';

/**
 * Koreografi sederhana: pekerja menghadap CEO sebelum mulai, dan kembali
 * melapor setelah gilirannya selesai.
 *
 * Alurnya sengaja pendek supaya tidak melawan mesin gerak yang sudah ada:
 *   1. tool pertama pada satu giliran  → jalan ke ruang CEO, berhenti ~1,6 s
 *   2. kembali ke kursi sendiri        → bekerja seperti biasa (mesin yang atur)
 *   3. giliran selesai (status waiting)→ jalan lagi ke CEO untuk "melapor",
 *      lalu pulang dan duduk
 *
 * `choreo` pada karakter menahan auto-repath ke kursi selama kunjungan, jadi
 * karakter tidak "ditarik" balik ke meja di tengah jalan.
 */

/** Titik pertemuan di dalam ruang CEO (denah v3: ruang CEO kolom 1-4, baris 1-4). */
const TITIK_CEO = { col: 3, row: 3 };
const JEDA_HADAP_MS = 1600;
const JEDA_LAPOR_MS = 1500;
const TOTAL_KUNJUNGAN_MS = 5200;

const CEO_LABELS = new Set(['CEO', 'Wakil CEO']);
const sedangKunjungan = new Set<number>();

function bolehBergerak(os: OfficeState, id: number): boolean {
  const ch = os.characters.get(id);
  if (!ch) return false;
  if (ch.isSubagent) return false;
  if (ch.directoryName && CEO_LABELS.has(ch.directoryName)) return false;
  return true;
}

function kunjungi(os: OfficeState, id: number, jeda: number): void {
  const ch = os.characters.get(id);
  if (!ch) return;
  if (!os.walkToTile(id, TITIK_CEO.col, TITIK_CEO.row)) return;
  ch.choreo = true;
  sedangKunjungan.add(id);

  window.setTimeout(() => {
    const c = os.characters.get(id);
    if (!c) return;
    os.sendHome(id);
    window.setTimeout(() => {
      const cc = os.characters.get(id);
      if (cc) cc.choreo = false;
      sedangKunjungan.delete(id);
    }, TOTAL_KUNJUNGAN_MS - jeda);
  }, jeda);
}

/** Dipasang sekali setelah OfficeState siap. */
export function installChoreo(getOffice: () => OfficeState | null): void {
  transport.onMessage((msg) => {
    const os = getOffice();
    if (!os) return;

    if (msg.type === 'agentToolStart') {
      if (!bolehBergerak(os, msg.id) || sedangKunjungan.has(msg.id)) return;
      kunjungi(os, msg.id, JEDA_HADAP_MS);
      return;
    }

    if (msg.type === 'agentStatus' && msg.status === 'waiting') {
      if (!bolehBergerak(os, msg.id) || sedangKunjungan.has(msg.id)) return;
      kunjungi(os, msg.id, JEDA_LAPOR_MS);
    }
  });
}
