// A unit's own settings (unit_settings), kept in memory for up to 60 seconds and cleared on every change.
import { db } from './db.js';
import { bk } from './unit.js';

const TTL = 60e3;
const g = globalThis;
g.__rdUnitSet ||= new Map();

async function load(unitId) {
  const hit = g.__rdUnitSet.get(unitId);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const k = await db();
  const rows = await bk(k, 'unit_settings', unitId).select('key', 'value'); // one query for all of a unit's settings
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  g.__rdUnitSet.set(unitId, { v, at: Date.now() });
  return v;
}

export async function unitSetting(unit, key, fallback = null) {
  const v = (await load(unit.id ?? unit))[key];
  return v == null ? fallback : v;
}

export async function unitJson(unit, key, fallback = {}) {
  try { return JSON.parse(await unitSetting(unit, key)) ?? fallback; } catch { return fallback; }
}

export async function setUnitSetting(unit, key, value) {
  const id = unit.id ?? unit;
  const k = await db();
  const v = value == null ? null : typeof value === 'string' ? value : JSON.stringify(value);
  await k.raw('insert into unit_settings (unit_id, `key`, value, updated_at) values (?, ?, ?, ?) on duplicate key update value = values(value), updated_at = values(updated_at)', [id, key, v, new Date()]);
  g.__rdUnitSet.delete(id);
}

export function clearUnitSettingsCache() { g.__rdUnitSet.clear(); }
