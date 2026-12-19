'use client';
import { useEffect, useRef, useState } from 'react';

export default function GoogleStep({ clientId, nonce, back, mode, unitName }) {
  const box = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => {
      try {
        window.google.accounts.id.initialize({
          client_id: clientId, nonce, ux_mode: 'popup', auto_select: false, use_fedcm_for_button: true,
          callback: (r) => { if (r?.credential) window.location.replace(`https://${back}/login/google#m=${mode}&c=${encodeURIComponent(r.credential)}`); },
        });
        window.google.accounts.id.renderButton(box.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', width: 300 });
      } catch { setError('Google sign-in could not start. Go back and use the WhatsApp code.'); }
    };
    s.onerror = () => setError('Google could not be reached. Go back and use the WhatsApp code.');
    document.head.appendChild(s);
  }, [clientId, nonce, back, mode]);
  const home = `https://${back}${mode === 'link' ? '/' : '/login'}`;
  return (
    <div className="card gstep">
      <span className="tag">{mode === 'link' ? 'Link Google' : 'Sign in'} · {unitName}</span>
      <h1>Choose your Google account</h1>
      <p>Regidesk only sees your Google ID, name and email, never your password. Then you go straight back to <b>{back}</b>.</p>
      <div ref={box} className="gbtn" />
      {error && <p className="banner bad" role="alert">{error}</p>}
      <a href={home}>Go back</a>
    </div>
  );
}
