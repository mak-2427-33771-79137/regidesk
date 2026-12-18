'use client';
export default function SignOut() {
  return (
    <button className="ghost" style={{ height: 46, padding: '0 20px', marginTop: 18 }}
      onClick={async () => { await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }); window.location.replace('/login'); }}>
      Sign out
    </button>
  );
}
