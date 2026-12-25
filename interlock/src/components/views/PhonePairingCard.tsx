import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { ApiError, apiDelete, apiPost, describeApiError } from '../../lib/apiClient';

export function PhonePairingCard({ workspaceId }: { workspaceId: string }) {
  const [bundle, setBundle] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function change(action: 'pair' | 'revoke') {
    if (!window.confirm(action === 'pair'
      ? 'Create a new phone key? It replaces any previous phone connection for your account in this workspace.'
      : 'Revoke the current phone key for this workspace?')) return;
    setVisible(false);
    setBusy(true);
    setBundle('');
    setNotice('');
    try {
      const path = `/workspaces/${encodeURIComponent(workspaceId)}/mobile-pairing`;
      if (action === 'revoke') {
        await apiDelete(path);
        setNotice('Phone key revoked. An open connection may remain active for up to five minutes.');
      } else {
        const data = await apiPost<{ token: string; expiresAt: number }>(path);
        setBundle(JSON.stringify({ version: 1, origin: window.location.origin, token: data.token }));
        setNotice(`This key expires ${new Date(data.expiresAt).toLocaleDateString()}. Keep it private.`);
      }
    } catch (error) {
      setNotice(error instanceof ApiError && error.code === 'mobile_not_configured'
        ? 'This server has not enabled phone pairing yet.'
        : describeApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div>
        <h2 className="text-xl font-semibold flex gap-3 items-center"><Smartphone size={22} />Connect your phone</h2>
        <p className="text-sm text-white mt-2">
          Create a key for this workspace, then paste it into Interlock Mobile. The phone and dashboard share the same
          claims and collision alerts. Phone keys do not grant coding-agent access.
        </p>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <button type="button" className="primary-action" disabled={busy} onClick={() => void change('pair')}>
          Create phone key
        </button>
        <button type="button" className="secondary-action" disabled={busy} onClick={() => void change('revoke')}>
          Revoke phone key
        </button>
      </div>
      {bundle && (
        <div className="flex flex-col gap-2">
          <button type="button" className="self-start text-sm subtle-action" onClick={() => setVisible(!visible)}>
            {visible ? 'Hide phone key' : 'Reveal phone key'}
          </button>
          {visible && <textarea aria-label="Phone pairing key" className="w-full font-mono text-xs p-3 bg-black text-white rounded-lg" readOnly value={bundle} onFocus={(event) => event.target.select()} />}
          <button type="button" className="self-start text-sm subtle-action text-white" onClick={async () => {
            try { await navigator.clipboard.writeText(bundle); setNotice('Copied. Paste it into the phone app, then clear your clipboard.'); }
            catch { setNotice('Reveal and copy the complete key above.'); }
          }}>Copy phone key</button>
        </div>
      )}
      {notice && <p role="status" className="text-sm text-white">{notice}</p>}
    </section>
  );
}
