import { useEffect, useRef, useState } from 'react';
import { signInWithGoogle } from '../sync.js';

// Google sign-in the way the Watchlist and Planner do it: Google Identity Services draws its button on this page (no
// redirect to a supabase.co address), and the ID token it returns becomes a normal Supabase session. Google signs into
// the same account as the email code when the email matches, so your synced data stays yours.
// The client ID is public (it is in every page that shows the button), not a secret.
const GOOGLE_CLIENT_ID = '396397375935-p8b2cu90cank7mj5k77b8d4fsee0o88b.apps.googleusercontent.com';

function randomNonce() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
async function sha256Hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
function loadGis() {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let script = document.getElementById('gsi-client');
    if (!script) {
      script = document.createElement('script');
      script.id = 'gsi-client';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => { script.remove(); reject(new Error('gsi')); }, { once: true });
  });
}

export default function GoogleButton({ onError }) {
  const box = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadGis();
        // Nonce flow per Supabase's Google ID token docs: Google sees only the hash, Supabase checks the raw value.
        const raw = randomNonce();
        const hashed = await sha256Hex(raw);
        if (cancelled || !box.current) return;
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: hashed,
          use_fedcm_for_prompt: true,
          callback: async ({ credential }) => {
            try {
              await signInWithGoogle(credential, raw);
            } catch (error) {
              console.error('[GoogleButton] signInWithIdToken failed:', error);
              onError?.(error);
            }
          },
        });
        window.google.accounts.id.renderButton(box.current, {
          type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', logo_alignment: 'left', width: 240,
        });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [onError]);
  return (
    <div className="google-signin">
      <div ref={box} />
      {failed && <button type="button" className="btn-ghost" onClick={() => location.reload()}>Google sign-in unavailable. Retry</button>}
    </div>
  );
}
