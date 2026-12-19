// Platform admin, on the platform's own address: sign in with a WhatsApp code, then units and settings.
import { notFound } from 'next/navigation';
import { onPlatform, currentAdmin } from '../../lib/adminVisit.js';
import { listUnits, adminSettings } from '../../lib/admin.js';
import { platformDomain } from '../../lib/platform.js';
import { supportCounts } from '../../lib/support.js';
import AdminLogin from './AdminLogin.jsx';
import AdminApp from './AdminApp.jsx';
import { LogoMark } from '../Logo.jsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Platform admin · Regidesk', robots: { index: false } };

export default async function Admin() {
  if (!(await onPlatform())) notFound();
  const admin = await currentAdmin();
  if (!admin) {
    return (
      <main className="signin">
        <section className="signin-side" style={{ '--tint': '#0F6B47' }}>
          <div className="orb" aria-hidden="true" />
          <div className="crest" aria-hidden="true"><LogoMark size={34} tone="reverse" /></div>
          <p className="kicker">REGIDESK</p>
          <h1>Platform admin</h1>
          <p className="lede">Approve new units, pause and restore them, and change the platform’s settings.</p>
        </section>
        <section className="signin-main"><AdminLogin /></section>
      </main>
    );
  }
  const [units, settings, sup] = await Promise.all([listUnits({ status: 'pending' }), adminSettings(), supportCounts()]);
  return <AdminApp me={{ id: admin.id, name: admin.name }} initialUnits={units} initialSettings={settings} domain={await platformDomain()} supportCounts={sup} />;
}
