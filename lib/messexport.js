// Mess bills as Excel files: a month's bills (Officers, the lines of each officer's bill, Guests), or one bill.
// The same people who see the bills in the app: mess staff and approvers; an officer only their own sent bill.
import { workbook } from './xlsx.js';
import { mayBill, monthGuests, guestBill } from './messbill.js';
import { monthOfficers, officerBill } from './messofficer.js';
import { unitModules } from './modules.js';
import { UserError } from './util.js';

const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m) => `${FULL[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const dayName = (d) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const ist = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const MODE = { upi: 'UPI', cash: 'Cash', pay: 'Pay roll', cheque: 'Cheque', bank: 'Bank transfer', card: 'Card', unit: 'Unit account' };
const OFF_STATE = { draft: 'Draft', sent: 'Sent', paid: 'Paid' };
const MEAL = { B: 'Breakfast', L: 'Lunch', D: 'Dinner', T: 'Tea' };
const money = (v) => ({ v: Number(v) || 0, money: true });
const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const fileSafe = (s) => String(s).replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
const billNo = (unit, b) => `${unit.slug.toUpperCase()}/${b.month}/${b.id}`;

function officerSheets(unit, month, data) {
  const head = ['Bill no.', 'Officer', 'Days in month', 'Days away', 'Days dined in', 'Daily messing (₹)', 'Messing (₹)', 'Extras (₹)', 'Subscriptions (₹)', 'Last month due (₹)', 'Total (₹)', 'Status', 'Paid by', 'Paid on'];
  const rows = [
    { cells: [`${unit.name} · Officers’ mess bills · ${monthName(month)}`], bold: true }, [],
    { cells: head, bold: true },
    ...data.bills.map((b) => [billNo(unit, b), b.who, b.days, b.away.map(dayName).join(', '), b.dined, money(b.daily), money(b.messing), money(b.extrasTotal), money(b.subsTotal), money(b.brought), money(b.total), OFF_STATE[b.status], b.status === 'paid' ? MODE[b.mode] || b.mode : '', b.status === 'paid' ? ist(b.paidAt) : '']),
  ];
  const sum = (k) => money(data.bills.reduce((s, b) => s + (b[k] || 0), 0));
  if (data.bills.length) rows.push({ cells: ['Total', `${data.bills.length} officers`, '', '', '', '', sum('messing'), sum('extrasTotal'), sum('subsTotal'), sum('brought'), sum('total')], bold: true });
  rows.push([], ['Paid', '', '', '', '', '', '', '', '', '', money(data.totals.paid)], ['Still due', '', '', '', '', '', '', '', '', '', money(data.totals.due)]);
  if (data.missing.length) rows.push([], [{ v: `No bill yet: ${data.missing.map((x) => x.who).join(', ')}`, wrap: true }]);
  const lines = [{ cells: [`${unit.name} · Officers’ mess bills · ${monthName(month)} · every line`], bold: true }, [], { cells: ['Bill no.', 'Officer', 'Part', 'Item', 'Amount (₹)'], bold: true }];
  for (const b of data.bills) {
    lines.push([billNo(unit, b), b.who, 'Messing', `${b.dined} days × ₹${b.daily}`, money(b.messing)]);
    for (const x of b.extras) lines.push([billNo(unit, b), b.who, 'Extras', x.name, money(x.amount)]);
    for (const x of b.subs) lines.push([billNo(unit, b), b.who, 'Subscriptions', x.name, money(x.amount)]);
    if (b.brought) lines.push([billNo(unit, b), b.who, 'From last month', 'Last month’s bill not paid', money(b.brought)]);
    lines.push({ cells: [billNo(unit, b), b.who, 'Total', '', money(b.total)], bold: true });
  }
  return [
    { name: 'Officers', rows, widths: [20, 24, 14, 22, 14, 18, 13, 12, 17, 19, 12, 9, 13, 13], freeze: 3 },
    { name: 'Officer bill lines', rows: lines, widths: [20, 24, 16, 34, 13], freeze: 3 },
  ];
}

function guestSheet(unit, month, data) {
  const rows = [
    { cells: [`${unit.name} · Guest room bills · ${monthName(month)}`], bold: true }, [],
    { cells: ['Bill no.', 'Guest', 'Unit', 'Room', 'Stay', 'Nights', 'Rent a night (₹)', 'Room rent (₹)', 'Meals (₹)', 'Extras (₹)', 'Total (₹)', 'Status', 'Paid by'], bold: true },
    ...data.bills.map((b) => [`${unit.slug.toUpperCase()}/G/${b.id}`, b.who, b.unit, b.room, b.span, b.nights, money(b.rate), money(b.rent), money(b.mealsTotal), money(b.extrasTotal), money(b.total),
      b.status === 'paid' ? 'Paid' : b.arrived && !b.departed ? 'In the room' : 'Not paid', b.status === 'paid' ? MODE[b.mode] || b.mode : '']),
  ];
  const sum = (k) => money(data.bills.reduce((s, b) => s + (b[k] || 0), 0));
  if (data.bills.length) rows.push({ cells: ['Total', `${data.bills.length} stays`, '', '', '', '', '', sum('rent'), sum('mealsTotal'), sum('extrasTotal'), sum('total')], bold: true });
  rows.push([], ['Paid', '', '', '', '', '', '', '', '', '', money(data.totals.paid)], ['Still due', '', '', '', '', '', '', '', '', '', money(data.totals.due)]);
  return { name: 'Guests', rows, widths: [16, 24, 16, 12, 26, 8, 16, 14, 11, 11, 12, 11, 13], freeze: 3 };
}

/** A month's bills: Officers, every line of the officers' bills, and Guests when the unit uses guest rooms. */
export async function monthWorkbook(unit, u, month) {
  if (!mayBill(u)) bad('Only mess staff and approvers can download the bills.', 403);
  const off = await monthOfficers(unit, u, { month });
  const sheets = officerSheets(unit, off.month, off);
  if ((await unitModules(unit)).rooms.on) sheets.push(guestSheet(unit, off.month, await monthGuests(unit, u, { month: off.month })));
  return { buf: workbook(sheets), name: `${fileSafe(unit.slug)}-mess-bills-${off.month}.xlsx` };
}

/** One officer's bill. */
export async function officerWorkbook(unit, u, id) {
  const r = await officerBill(unit, u, { id });
  const b = r.bill;
  if (!mayBill(u) && b.status === 'draft') bad('Bill not found.', 404);
  const rows = [
    { cells: [`${unit.name} · Officers’ mess · Mess bill ${monthName(b.month)}`], bold: true },
    ['Bill no.', billNo(unit, b)], ['Officer', b.who], ['Dined in', `${b.dined} of ${b.days} days`], ['Days away', b.away.map(dayName).join(', ') || 'None'], [],
    { cells: ['Part', 'Item', 'Amount (₹)'], bold: true },
    ['Messing', `Daily messing · ${b.dined} days × ₹${b.daily}`, money(b.messing)],
    ...b.extras.map((x) => ['Extras', x.name, money(x.amount)]),
    ...b.subs.map((x) => ['Subscriptions', x.name, money(x.amount)]),
    ...(b.brought ? [['From last month', 'Last month’s bill not paid', money(b.brought)]] : []),
    { cells: [b.status === 'paid' ? 'Total · paid' : 'Total to pay', '', money(b.total)], bold: true }, [],
    ['Status', OFF_STATE[b.status]], ...(b.status === 'paid' ? [['Paid by', MODE[b.mode] || b.mode], ['Paid on', ist(b.paidAt)]] : r.upi ? [['Pay by UPI', r.upi]] : []),
    ...(r.pmc ? [['PMC', r.pmc]] : []),
  ];
  return { buf: workbook([{ name: `Mess bill ${b.month}`, rows, widths: [18, 44, 14] }]), name: `${fileSafe(unit.slug)}-mess-bill-${b.month}-${fileSafe(b.who)}.xlsx` };
}

/** One guest's bill. */
export async function guestWorkbook(unit, u, id) {
  if (!(await unitModules(unit)).rooms.on) bad('Bill not found.', 404);
  const b = (await guestBill(unit, u, { id })).bill;
  const rows = [
    { cells: [`${unit.name} · Officers’ mess · Guest room bill`], bold: true },
    ['Bill no.', `${unit.slug.toUpperCase()}/G/${b.id}`], ['Guest', b.who], ['Unit', b.unit], ['Room', b.room], ['Stay', `${b.span} · ${b.nights} ${b.nights === 1 ? 'night' : 'nights'}`], [],
    { cells: ['Part', 'Item', 'Amount (₹)'], bold: true },
    ['Room', `Room rent · ${b.nights} × ₹${b.rate}`, money(b.rent)],
    ...b.days.filter((x) => x.meals).map((x) => ['Meals', `${dayName(x.day)} · ${[...x.meals].map((c) => MEAL[c]).join(', ')}`, money(x.amount)]),
    ...b.extras.map((x) => ['Extras', x.name, money(x.amount)]),
    { cells: [b.status === 'paid' ? 'Total · paid' : 'Total to pay', '', money(b.total)], bold: true }, [],
    ['Status', b.status === 'paid' ? `Paid by ${MODE[b.mode] || b.mode}` : 'Not paid'],
  ];
  return { buf: workbook([{ name: 'Guest bill', rows, widths: [16, 44, 14] }]), name: `${fileSafe(unit.slug)}-guest-bill-${b.id}-${fileSafe(b.who)}.xlsx` };
}
