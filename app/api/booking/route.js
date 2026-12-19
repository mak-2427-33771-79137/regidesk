// Guest rooms for the unit at this address. POST { action, ...data } from the signed-in booking screen.
import { sameOrigin, unitHere, answer } from '../../../lib/api.js';
import { userFromToken } from '../../../lib/signin.js';
import { readSessionCookie } from '../../../lib/session.js';
import { UserError } from '../../../lib/util.js';
import { bandData, requestBand, decideBand, cancelBand, updateBand, enterHours } from '../../../lib/bands.js';
import { setUnitModule, needModule } from '../../../lib/modules.js';
import { askPay, saveBandAccount } from '../../../lib/bandlink.js';
import { unitDomains, addDomain, checkDomain, makePrimary, removeDomain } from '../../../lib/domains.js';
import { bandPays, markPay, settlePay, setNoCharge, saveBandFees } from '../../../lib/bandpay.js';
import { sendNow, saveGuestWa } from '../../../lib/guestwa.js';
import { saveMessRates, guestBill, saveGuestBill, monthGuests } from '../../../lib/messbill.js';
import { monthOfficers, generateOfficerBills, officerBill, saveOfficerBill, sendOfficerBills, myMessBills } from '../../../lib/messofficer.js';
import { inviteList, inviteGet, saveInvite, cancelInvite, addInvitees, copyInvitees, removeInvitee, markSent, markReply } from '../../../lib/invites.js';
import { inviteToStay, myStayInvites } from '../../../lib/stayinvite.js';
import { people, savePerson, removePerson, approvePerson } from '../../../lib/people.js';
import { bookingData, whereCanStay, stay, requestRoom, decide, cancel, saveRoom, move, update, history, undo, mark, bill, occupancy } from '../../../lib/booking.js';

export const dynamic = 'force-dynamic';

const ACTIONS = {
  data: (unit, u, b) => bookingData(unit, u, b),
  fit: async (unit, u, b) => { const st = stay(b, null); return { rooms: await whereCanStay(unit, st.start, st.end, Number(b.exceptId) || null) }; },
  request: requestRoom,
  decide,
  cancel,
  'room.save': saveRoom,
  move,
  update,
  history,
  undo,
  mark,
  bill,
  occupancy,
  people,
  'person.save': savePerson,
  'person.remove': removePerson,
  'person.approve': approvePerson,
  'wa.send': sendNow,
  'wa.settings': saveGuestWa,
  bands: bandData,
  'band.request': requestBand,
  'band.decide': decideBand,
  'band.cancel': cancelBand,
  'band.update': updateBand,
  'module.set': setUnitModule,
  'band.hours': enterHours,
  'band.pays': bandPays,
  'band.pay': markPay,
  'band.pay.settle': settlePay,
  'band.nocharge': setNoCharge,
  'band.fees': saveBandFees,
  'band.ask': askPay,
  'band.account': saveBandAccount,
  domains: unitDomains,
  'domain.add': addDomain,
  'domain.check': checkDomain,
  'domain.primary': makePrimary,
  'domain.remove': removeDomain,
  'mess.rates': saveMessRates,
  'mess.guests': monthGuests,
  'mess.guest': guestBill,
  'mess.guest.save': saveGuestBill,
  'mess.officers': monthOfficers,
  'mess.officers.make': generateOfficerBills,
  'mess.officers.send': sendOfficerBills,
  'mess.officer': officerBill,
  'mess.officer.save': saveOfficerBill,
  'mess.mine': myMessBills,
  'inv.list': inviteList,
  'inv.get': inviteGet,
  'inv.save': saveInvite,
  'inv.cancel': cancelInvite,
  'inv.add': addInvitees,
  'inv.copy': copyInvitees,
  'inv.remove': removeInvitee,
  'inv.sent': markSent,
  'inv.mark': markReply,
  'stay.invite': inviteToStay,
  'stay.mine': myStayInvites,
};

// guest-room actions: refused while the Guest rooms module is off for the unit
const ROOM_ACTIONS = new Set(['fit', 'request', 'decide', 'cancel', 'room.save', 'move', 'update', 'undo', 'mark', 'bill', 'occupancy', 'wa.send', 'wa.settings', 'mess.guests', 'mess.guest', 'mess.guest.save', 'stay.invite', 'stay.mine']);

export async function POST(req) {
  return answer('booking', async () => {
    sameOrigin(req);
    const unit = await unitHere();
    const u = await userFromToken(unit, await readSessionCookie());
    if (!u) throw new UserError('Please sign in again.', 401);
    const b = await req.json().catch(() => ({}));
    const fn = ACTIONS[b.action];
    if (!fn) throw new UserError('Unknown action.');
    if (ROOM_ACTIONS.has(b.action)) await needModule(unit, 'rooms');
    return fn(unit, u, b);
  });
}
