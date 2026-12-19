'use client';
// Platform admin: units waiting to go live, setting up, live and paused; and the platform's settings.
// In-page dialogs and toasts only: no alert(), confirm() or prompt().
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import '../booking.css';
import './admin.css';
import Support from './Support.jsx';

async function call(action, data = {}) {
  const r = await fetch('/api/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { window.location.replace('/admin'); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

const ist = (iso) => (iso ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '');
const initials = (name) => String(name).replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).map((w) => (/^\d+$/.test(w) ? w : w[0])).join('').slice(0, 3).toUpperCase();
const SEG = [['pending', 'Waiting'], ['setup', 'Setting up'], ['live', 'Live'], ['suspended', 'Paused']];
const CHIP = { pending: 'Waiting', setup: 'Setting up', live: 'Live', suspended: 'Paused' };

function Dialog({ title, children, onClose }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return createPortal(
    <div className="bk-veil" onClick={onClose}>
      <div className="bk-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="bk-dialog-head"><h3>{title}</h3><button className="bk-x" onClick={onClose} aria-label="Close">×</button></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export default function AdminApp({ me, initialUnits, initialSettings, domain, supportCounts }) {
  const [tab, setTab] = useState('units');
  const [toast, setToast] = useState(null);
  const say = useCallback((t, bad = false) => setToast({ t, bad, at: Date.now() }), []);
  useEffect(() => { if (!toast) return undefined; const id = setTimeout(() => setToast(null), 4200); return () => clearTimeout(id); }, [toast]);
  const [units, setUnits] = useState(initialUnits);
  const [settings, setSettings] = useState(initialSettings);
  const [sup, setSup] = useState(supportCounts || { needs: 0 });

  const out = async () => { await call('logout'); window.location.replace('/admin'); };
  return (
    <div className="bk">
      <header className="bk-top">
        <div className="bk-id"><span className="bk-unit">Platform admin</span><span className="bk-who">{me.name}</span>
          <button className="link bk-out" onClick={out}>Sign out</button></div>
        <nav className="bk-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'units'} className={tab === 'units' ? 'on' : ''} onClick={() => setTab('units')}>Units{units.counts.pending ? ` · ${units.counts.pending} waiting` : ''}</button>
          <button role="tab" aria-selected={tab === 'support'} className={tab === 'support' ? 'on' : ''} onClick={() => setTab('support')}>Support{sup.needs ? ` · ${sup.needs}` : ''}</button>
          <button role="tab" aria-selected={tab === 'settings'} className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}>Settings</button>
        </nav>
      </header>
      <main className="bk-main">
        {tab === 'units' && <Units units={units} setUnits={setUnits} domain={settings.domain || domain} say={say} />}
        {tab === 'support' && <Support me={me} say={say} onCounts={setSup} />}
        {tab === 'settings' && <Settings s={settings} setS={setSettings} me={me} say={say} />}
      </main>
      {toast && <div key={toast.at} className={`bk-toast${toast.bad ? ' bad' : ''}`} role="status">{toast.t}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- units
function Units({ units, setUnits, domain, say }) {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // { unit, move } needing a reason
  const [who, setWho] = useState({}); // unit id → Super Admins
  const [mods, setMods] = useState(null); // the unit whose modules are open
  const [doms, setDoms] = useState(null); // the unit whose own addresses are open
  const [waiting, setWaiting] = useState([]); // own addresses verified, to connect on the hosting
  useEffect(() => { call('domains.waiting').then(setWaiting).catch(() => {}); }, []);
  const load = async (status, before = null) => {
    setBusy(true);
    try {
      const r = await call('units', { status, before });
      setUnits(before ? { ...r, units: [...units.units, ...r.units] } : r);
    } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const move = async (u, m, reason = '') => {
    setBusy(true);
    try {
      await call('move', { id: u.id, move: m, reason });
      say({ approve: `${u.name} is live.`, back: `${u.name} is back to setting up.`, suspend: `${u.name} is paused.`, restore: `${u.name} is live again.` }[m]);
      setAsk(null);
      await load(units.status);
    } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const contacts = async (u) => {
    try { const r = await call('contacts', { id: u.id }); setWho((w) => ({ ...w, [u.id]: r })); } catch (e) { say(e.message, true); }
  };

  return (
    <section>
      <div className="bk-bar">
        <h2>Units</h2>
        <div className="ad-seg" role="tablist">
          {SEG.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={units.status === k} className={units.status === k ? 'on' : ''} disabled={busy} onClick={() => load(k)}>
              {label}<b>{units.counts[k] || 0}</b>
            </button>
          ))}
        </div>
      </div>
      {waiting.length > 0 && (
        <div className="ad-wait">
          <b>Own addresses to connect on the hosting · {waiting.length}</b>
          <p className="muted">Each unit proved the domain is theirs. Add it to the website on Hostinger (with SSL); the unit can then make it its main address.</p>
          <ul>{waiting.map((w) => <li key={w.id}><code>{w.host}</code> · {w.unit} <small>verified {ist(w.verifiedAt)}</small></li>)}</ul>
        </div>
      )}
      {!units.units.length ? (
        <div className="bk-empty"><h2>{units.status === 'pending' ? 'Nothing waiting' : 'No units here'}</h2>
          <p>{units.status === 'pending' ? 'When a unit’s Super Admin asks to go live, it shows here for you to approve.' : 'Units with this status will show here.'}</p></div>
      ) : (
        <ul className="ad-units">
          {units.units.map((u, i) => (
            <li key={u.id} style={{ '--tint': u.tint || '#0F6B47', animationDelay: `${Math.min(i, 8) * 40}ms` }}>
              <div className="ad-crest" aria-hidden="true">{initials(u.name)}</div>
              <div className="ad-body">
                <div className="ad-name"><b>{u.name}</b><span className={`ad-chip ${u.status}`}>{CHIP[u.status]}</span></div>
                {domain && <a className="ad-addr" href={`https://${u.slug}.${domain}`} target="_blank" rel="noreferrer">{u.slug}.{domain}</a>}
                <small>Registered {ist(u.createdAt)}{u.askedLiveAt && ` · asked to go live ${ist(u.askedLiveAt)}`}{u.approvedAt && ` · live since ${ist(u.approvedAt)}`}</small>
                {u.reason && <small className="ad-reason">{u.status === 'suspended' ? 'Paused: ' : 'Sent back: '}{u.reason}</small>}
                {who[u.id] && (
                  <small className="ad-who">{who[u.id].length ? who[u.id].map((p) => <span key={p.mobile}>{p.name} · <a href={`tel:+91${p.mobile}`}>{p.mobile.replace(/(\d{5})(\d{5})/, '$1 $2')}</a></span>) : 'No Super Admin on record.'}</small>
                )}
              </div>
              <div className="ad-acts">
                <button className="ghost sm" onClick={() => setMods(u)}>Modules</button>
                <button className="ghost sm" onClick={() => setDoms(u)}>Addresses</button>
                {!who[u.id] && <button className="ghost sm" onClick={() => contacts(u)}>Super Admin</button>}
                {u.status === 'pending' && <><button className="ghost sm" disabled={busy} onClick={() => setAsk({ unit: u, move: 'back' })}>Not yet</button>
                  <button className="primary sm" disabled={busy} onClick={() => move(u, 'approve')}>Approve</button></>}
                {u.status === 'setup' && <button className="ghost sm" disabled={busy} onClick={() => move(u, 'approve')}>Make live</button>}
                {['live', 'setup', 'pending'].includes(u.status) && <button className="ghost sm danger" disabled={busy} onClick={() => setAsk({ unit: u, move: 'suspend' })}>Pause</button>}
                {u.status === 'suspended' && <button className="primary sm" disabled={busy} onClick={() => move(u, 'restore')}>Restore</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {units.more && <button className="ghost sm ad-more" disabled={busy} onClick={() => load(units.status, units.more)}>Show more</button>}
      {mods && <ModulesDialog unit={mods} say={say} close={() => setMods(null)} />}
      {doms && <DomainsDialog unit={doms} say={say} close={() => { setDoms(null); call('domains.waiting').then(setWaiting).catch(() => {}); }} />}
      {ask && <ReasonDialog ask={ask} busy={busy} close={() => setAsk(null)} go={(r) => move(ask.unit, ask.move, r)} />}
    </section>
  );
}

const MOD_TEXT = { rooms: 'Calendar, requests, approvals and the mess screen.', jazz: 'Book the Jazz Band.', pipe: 'Book the Pipe Band.' };
function ModulesDialog({ unit, say, close }) {
  const [m, setM] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call('modules', { id: unit.id }).then(setM).catch((e) => say(e.message, true)); }, [unit.id, say]);
  const flip = async (key, allowed) => {
    setBusy(true);
    try { setM(await call('module.allow', { id: unit.id, key, allowed })); say(`${m[key].name} ${allowed ? 'allowed' : 'stopped'} for ${unit.name}.`); } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  return (
    <Dialog title={`Modules · ${unit.name}`} onClose={close}>
      <p className="muted">What this unit may use. Its CO or Super Admin can then turn each allowed module on or off. A module you stop shows greyed out in the unit.</p>
      {!m ? <p className="muted">Loading…</p> : Object.entries(m).map(([key, x]) => (
        <label key={key} className="ad-switch">
          <input type="checkbox" checked={x.allowed} disabled={busy} onChange={(e) => flip(key, e.target.checked)} />
          <span className="ad-knob" aria-hidden="true" />
          <span><b>{x.name}</b><small>{x.allowed ? `${MOD_TEXT[key]} ${x.on ? 'On in the unit.' : 'Allowed, but the unit has it off.'}` : 'Stopped: greyed out in the unit.'}</small></span>
        </label>
      ))}
      <button className="ghost" onClick={close}>Done</button>
    </Dialog>
  );
}

const DOM_TEXT = { dns: 'Waiting for the unit’s DNS records', verified: 'Verified: connect it on the hosting', main: 'Main address' };
function DomainsDialog({ unit, say, close }) {
  const [d, setD] = useState(null);
  const [rm, setRm] = useState(null);
  const load = useCallback(() => call('domains', { id: unit.id }).then(setD).catch((e) => say(e.message, true)), [unit.id, say]);
  useEffect(() => { load(); }, [load]);
  const remove = async (x) => {
    try { await call('domain.remove', { unitId: unit.id, id: x.id }); say(`${x.host} removed from ${unit.name}.`); setRm(null); load(); } catch (e) { say(e.message, true); }
  };
  return (
    <Dialog title={`Addresses · ${unit.name}`} onClose={close}>
      {!d ? <p className="muted">Loading…</p> : (
        <>
          <p className="muted">Sub-address: <b>{d.sub}</b></p>
          {!d.domains.length && <p className="muted">No own address added.</p>}
          {d.domains.map((x) => (
            <div key={x.id} className="ad-dom">
              <span><b>{x.host}</b><small>{DOM_TEXT[x.state]}</small></span>
              {rm === x.id ? <button className="ghost sm danger" onClick={() => remove(x)}>Yes, remove</button> : <button className="ghost sm" onClick={() => setRm(x.id)}>Remove</button>}
            </div>
          ))}
        </>
      )}
      <button className="ghost" onClick={close}>Done</button>
    </Dialog>
  );
}

function ReasonDialog({ ask, busy, close, go }) {
  const [reason, setReason] = useState('');
  const pause = ask.move === 'suspend';
  return (
    <Dialog title={pause ? `Pause ${ask.unit.name}?` : `Send ${ask.unit.name} back?`} onClose={close}>
      <p className="muted">{pause ? 'Nobody in this unit can sign in or book until you restore it. Bookings are kept.' : 'The unit goes back to setting up. Its Super Admin sees your note and can ask again.'}</p>
      <label className="field"><span>{pause ? 'Why (the unit sees this)' : 'What is missing (the unit sees this)'}</span>
        <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={pause ? 'e.g. Asked by the CO' : 'e.g. Add the guest rooms first'} autoFocus /></label>
      <div className="bk-actions">
        <button className={`primary${pause ? ' ad-bad' : ''}`} disabled={busy || !reason.trim()} onClick={() => go(reason)}>{pause ? 'Pause unit' : 'Send back'}</button>
        <button className="ghost" onClick={close}>Cancel</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- settings
function Settings({ s, setS, me, say }) {
  const [domain, setDomain] = useState(s.domain || '');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [add, setAdd] = useState({ name: '', mobile: '' });
  const [gid, setGid] = useState(s.googleClientId || '');
  const save = async (data, ok) => {
    setBusy(true);
    try { const r = await call('settings.save', data); setS(r); setDomain(r.domain || ''); setGid(r.googleClientId || ''); say(ok); setSure(false); } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const admins = async (action, data, ok) => {
    setBusy(true);
    try { setS(await call(action, data)); say(ok); if (action === 'admin.add') setAdd({ name: '', mobile: '' }); } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const changed = domain.trim().toLowerCase() !== (s.domain || '');

  return (
    <section className="ad-settings">
      <div className="ad-card">
        <h3>Platform address</h3>
        <p className="muted">Units live at <b>name.{s.domain || 'your-domain'}</b>. Change it here when you move to a new domain.</p>
        <div className="ad-line">
          <label className="field"><span>Domain</span><input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="regidesk.in" autoCapitalize="none" spellCheck={false} /></label>
          <button className="primary sm" disabled={busy || !changed || !domain.trim()} onClick={() => setSure(true)}>Change</button>
        </div>
      </div>

      <div className="ad-card">
        <h3>New units</h3>
        <label className="ad-switch">
          <input type="checkbox" checked={s.approval} disabled={busy} onChange={(e) => save({ approval: e.target.checked }, e.target.checked ? 'New units now wait for approval.' : 'New units now go live without approval.')} />
          <span className="ad-knob" aria-hidden="true" />
          <span><b>Approve each unit before it goes live</b><small>{s.approval ? 'When a Super Admin asks to go live, the unit waits here for you.' : 'A unit goes live as soon as its Super Admin asks.'}</small></span>
        </label>
      </div>

      <div className="ad-card">
        <h3>Google sign-in</h3>
        <p className="muted">People link Google in My account after one WhatsApp sign-in; Google never adds anyone. In Google Cloud, create an OAuth client ID of type <b>Web application</b> and add <b>https://{s.domain || 'your-domain'}</b> under Authorized JavaScript origins. That one address covers every unit, own domains too. No client secret is needed.</p>
        {s.googleEnv ? <p className="banner">The Client ID comes from GOOGLE_CLIENT_ID on the host, which wins over this box.</p> : (
          <form className="ad-line" onSubmit={(e) => { e.preventDefault(); save({ googleClientId: gid.trim() }, gid.trim() ? 'Google Client ID saved.' : 'Google Client ID removed.'); }}>
            <label className="field"><span>OAuth Client ID</span><input value={gid} onChange={(e) => setGid(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" autoCapitalize="none" spellCheck={false} /></label>
            <button className="primary sm" disabled={busy || gid.trim() === (s.googleClientId || '')}>Save</button>
          </form>
        )}
        <label className="ad-switch">
          <input type="checkbox" checked={s.googleOn} disabled={busy} onChange={(e) => save({ googleOn: e.target.checked }, e.target.checked ? 'Continue with Google is back on unit sign-in pages.' : 'Continue with Google is hidden everywhere.')} />
          <span className="ad-knob" aria-hidden="true" />
          <span><b>Show Continue with Google on unit sign-in pages</b><small>{s.googleClientId || s.googleEnv ? 'Turn off to stop Google sign-in for every unit at once.' : 'It shows once a Client ID is set.'}</small></span>
        </label>
      </div>

      <div className="ad-card">
        <h3>Platform admins</h3>
        <ul className="ad-admins">
          {s.admins.map((a) => (
            <li key={a.id}><span><b>{a.name}</b><small>{a.mobile.replace(/(\d{5})(\d{5})/, '$1 $2')}{a.id === me.id && ' · you'}</small></span>
              {a.id !== me.id && <button className="ghost sm danger" disabled={busy} onClick={() => admins('admin.remove', { id: a.id }, `${a.name} removed.`)}>Remove</button>}</li>
          ))}
        </ul>
        <form className="ad-line" onSubmit={(e) => { e.preventDefault(); admins('admin.add', add, `${add.name} can now sign in here.`); }}>
          <label className="field"><span>Name</span><input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} maxLength={120} /></label>
          <label className="field"><span>Mobile</span><input type="tel" inputMode="numeric" value={add.mobile} onChange={(e) => setAdd({ ...add, mobile: e.target.value.replace(/[^\d ]/g, '').slice(0, 12) })} placeholder="98123 45678" /></label>
          <button className="primary sm" disabled={busy || !add.name.trim() || add.mobile.replace(/\D/g, '').length !== 10}>Add</button>
        </form>
      </div>

      {sure && (
        <Dialog title="Change the platform address?" onClose={() => setSure(false)}>
          <p className="muted">Every unit moves to <b>name.{domain.trim().toLowerCase()}</b>. Old addresses under {s.domain || 'the old domain'} forward to the new ones for 90 days.</p>
          <p className="banner">Before you change it, point <b>{domain.trim().toLowerCase()}</b> and <b>*.{domain.trim().toLowerCase()}</b> at this site and set up their SSL, or units will not open.</p>
          <div className="bk-actions">
            <button className="primary" disabled={busy} onClick={() => save({ domain: domain.trim() }, 'Platform address changed.')}>Change address</button>
            <button className="ghost" onClick={() => setSure(false)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
