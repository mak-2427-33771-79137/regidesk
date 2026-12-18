// Modules: Guest rooms, the Jazz Band and the Pipe Band, switched on per unit in two steps.
//   1. The platform admin allows a module for a unit (Platform admin › Units › Modules).
//   2. The unit's CO, 2IC or Super Admin then turns an allowed module on or off for the unit (Settings tab).
// A module the platform has not allowed is greyed out in the unit, and its actions are refused by the server.
// Both are kept in unit_settings (cached for 60 seconds, so reading them costs no query on a busy page).
import { db } from './db.js';
import { unitJson, setUnitSetting } from './settings.js';
import { isCommand, log } from './booking.js';
import { UserError } from './util.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
export const MODULES = [
  { key: 'rooms', name: 'Guest rooms' },
  { key: 'jazz', name: 'Jazz Band' },
  { key: 'pipe', name: 'Pipe Band' },
];
const KEYS = MODULES.map((m) => m.key);
const NAME = Object.fromEntries(MODULES.map((m) => [m.key, m.name]));

/** { rooms: { allowed, on, name }, ... }: allowed by the platform, and on (allowed and turned on by the unit). */
export async function unitModules(unit) {
  const plat = await unitJson(unit, 'modules_platform', {});
  const own = await unitJson(unit, 'modules', {});
  return Object.fromEntries(KEYS.map((key) => {
    const allowed = plat[key] !== false; // allowed unless the platform switched it off
    return [key, { name: NAME[key], allowed, on: allowed && own[key] !== false }];
  }));
}

/** Refuses an action of a module that is off for this unit. */
export async function needModule(unit, key) {
  const m = (await unitModules(unit))[key];
  if (!m.allowed) bad(`${m.name} is not available for your unit.`, 403);
  if (!m.on) bad(`${m.name} is turned off for your unit.`, 403);
}

/** Platform admin: allow or stop a module for a unit. */
export async function setPlatformModule(unitId, key, allowed) {
  if (!KEYS.includes(key)) bad('Unknown module.');
  const k = await db();
  const unit = await k('units').where({ id: Number(unitId) }).first();
  if (!unit) bad('That unit is not there any more.', 404);
  const plat = await unitJson(unit, 'modules_platform', {});
  await setUnitSetting(unit, 'modules_platform', { ...plat, [key]: !!allowed });
  return unitModules(unit);
}

/** The unit's CO, 2IC or Super Admin: turn an allowed module on or off. */
export async function setUnitModule(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change this.', 403);
  if (!KEYS.includes(b.key)) bad('Unknown module.');
  const now = await unitModules(unit);
  if (!now[b.key].allowed) bad(`${NAME[b.key]} is not available for your unit. Ask the platform team.`, 403);
  const own = await unitJson(unit, 'modules', {});
  await setUnitSetting(unit, 'modules', { ...own, [b.key]: !!b.on });
  const k = await db();
  await log(k, unit, u, 'unit.module', `${NAME[b.key]} turned ${b.on ? 'on' : 'off'}`);
  return { modules: await unitModules(unit) };
}
