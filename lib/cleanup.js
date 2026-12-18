// Payment screenshots are kept for 60 days after they were uploaded, then erased from the disk, as Forefirst
// Booking does (kainlee worker.js shotsTick). The booking keeps that there was one (pay_file_gone / bal_file_gone).
// Runs every 6 hours, one unit at a time, on the indexes (unit_id, pay_uploaded_at) and (unit_id, bal_uploaded_at).
import { db } from './db.js';
import { bk } from './unit.js';
import { eraseFiles } from './files.js';

export const KEEP_DAYS = 60;

/** Erase screenshots older than KEEP_DAYS. Returns how many were erased. */
export async function shotsTick(now = new Date()) {
  const k = await db();
  const cut = new Date(now.getTime() - KEEP_DAYS * 86400e3);
  // only the last 30 days before the cut, so rows already cleaned are not read again and again
  const floor = new Date(cut.getTime() - 30 * 86400e3);
  let n = 0;
  for (const { id } of await k('units').select('id').orderBy('id')) {
    for (const [file, at, gone] of [['pay_file', 'pay_uploaded_at', 'pay_file_gone'], ['bal_file', 'bal_uploaded_at', 'bal_file_gone']]) {
      const rows = await bk(k, 'bk_bands', id).where(at, '<=', cut).where(at, '>', floor).whereNotNull(file).select('id', file).limit(500);
      if (!rows.length) continue;
      await eraseFiles(rows.map((r) => r[file]));
      await bk(k, 'bk_bands', id).whereIn('id', rows.map((r) => r.id)).update({ [file]: null, [gone]: true });
      n += rows.length;
    }
  }
  return n;
}

let timer = null;
export function startCleanup() {
  if (timer) return;
  const run = () => shotsTick().then((n) => n && console.log(`[regidesk] ${n} payment screenshot(s) older than ${KEEP_DAYS} days erased`)).catch((e) => console.error('[regidesk] cleanup', e.message));
  setTimeout(run, 60e3).unref?.();
  timer = setInterval(run, 6 * 3600e3);
  timer.unref?.();
}
