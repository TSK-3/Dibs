import { useEffect, useRef, useState } from 'react';
import { AppState, Button, Platform, StyleSheet, Text, TextInput, Vibration, View } from 'react-native';
import { fetch as nativeFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { connectWorkspace, type LiveState, type Notice, type Status } from './live';
import { normalizeIntent, parsePairing, type Intent, type Pairing } from './protocol';

const STORE_KEY = 'interlock.mobile.pairing.v1';
const EMPTY = { scope: '', summary: '', rationale: '' };
const labels = { connecting: 'Connecting…', online: 'Live', reconnecting: 'Offline · reconnecting…', revoked: 'Pairing expired or revoked' };

export default function WorkspacePanel({ extracted }: { extracted?: Intent }) {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [bundle, setBundle] = useState('');
  const [draft, setDraft] = useState<Intent>(EMPTY);
  const [status, setStatus] = useState<Status>('connecting');
  const [state, setState] = useState<LiveState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const client = useRef<ReturnType<typeof connectWorkspace> | null>(null);

  useEffect(() => {
    if (extracted) {
      setDraft({ scope: extracted.scope, summary: extracted.summary, rationale: extracted.rationale });
      setNotice({ message: 'Voice draft is ready. Review it before publishing.' });
    }
  }, [extracted]);

  useEffect(() => {
    let alive = true;
    if (Platform.OS === 'web') {
      setLoaded(true);
      return;
    }
    SecureStore.getItemAsync(STORE_KEY).then((value) => {
      if (alive && value) setPairing(parsePairing(value, __DEV__));
    }).catch(() => {
      if (alive) setNotice({ message: 'Saved phone pairing could not be read. Pair again.' });
    }).finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!pairing) return;
    const start = () => {
      if (client.current) return;
      client.current = connectWorkspace(pairing, {
        status(value) { setStatus(value); if (value !== 'online') setState(null); },
        state: setState,
        notice(value) {
          setNotice(value);
          if (value.collision) Vibration.vibrate(200);
        },
        busy: setBusy,
      }, { allowDev: __DEV__, fetchImpl: nativeFetch as typeof fetch });
    };
    const stop = () => {
      client.current?.close();
      client.current = null;
      setState(null);
      setStatus('connecting');
    };
    if (!AppState.currentState || AppState.currentState === 'active') start();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') start(); else stop();
    });
    return () => { subscription.remove(); stop(); };
  }, [pairing]);

  async function pair() {
    setPairingBusy(true);
    try {
      const candidate = parsePairing(bundle, __DEV__);
      await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(candidate), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      setNotice(null);
      setBundle('');
      setPairing(candidate);
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not save the phone key.' });
    } finally {
      setPairingBusy(false);
    }
  }

  async function forget() {
    setPairingBusy(true);
    try {
      await SecureStore.deleteItemAsync(STORE_KEY);
      setPairing(null);
      setNotice(null);
    } catch {
      setNotice({ message: 'Could not remove the key from this device. Revoke it in the web dashboard.' });
    } finally {
      setPairingBusy(false);
    }
  }

  const online = status === 'online' && Boolean(state);
  const claims = state?.claims ?? [];
  const ordered = [...claims].sort((a, b) => Number(b.user_id === state?.userId) - Number(a.user_id === state?.userId));

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Interlock Workspace</Text>
      {notice && <Text style={[styles.copy, notice.collision && styles.collision]} accessibilityLiveRegion="polite">{notice.message}</Text>}
      {Platform.OS === 'web' ? (
        <Text style={styles.copy}>Use the Interlock dashboard on the web. Phone pairing is available in the native app.</Text>
      ) : !loaded ? <Text style={styles.copy}>Loading workspace…</Text> : !pairing ? (
        <>
          <Text style={styles.copy}>In the web dashboard, open Pair Agent → Connect your phone. Paste the key from your trusted Interlock server here.</Text>
          <TextInput accessibilityLabel="Phone pairing key" autoCapitalize="none" autoCorrect={false} secureTextEntry style={styles.input}
            value={bundle} onChangeText={setBundle} placeholder="Paste phone pairing key" placeholderTextColor="#8490a3" maxLength={2048} />
          <Button title="Connect to workspace" disabled={pairingBusy || !bundle.trim()} onPress={() => void pair()} />
        </>
      ) : (
        <>
          <Text style={styles.copy} accessibilityLiveRegion="polite">{state ? `${state.workspaceName} · ` : ''}{labels[status]}</Text>
          <Text style={styles.subhead}>Claim a scope</Text>
          <TextInput accessibilityLabel="Claim scope" autoCapitalize="none" autoCorrect={false} style={styles.input} placeholder="Scope (e.g. auth)"
            placeholderTextColor="#8490a3" maxLength={64} value={draft.scope} onChangeText={(scope) => setDraft({ ...draft, scope })} />
          <TextInput accessibilityLabel="Claim summary" style={styles.input} placeholder="What are you doing?"
            placeholderTextColor="#8490a3" maxLength={512} value={draft.summary} onChangeText={(summary) => setDraft({ ...draft, summary })} />
          <TextInput accessibilityLabel="Claim rationale" style={styles.input} placeholder="Why? (optional)" multiline
            placeholderTextColor="#8490a3" maxLength={512} value={draft.rationale} onChangeText={(rationale) => setDraft({ ...draft, rationale })} />
          <Button title="Publish claim" disabled={!online || busy} onPress={() => {
            try {
              if (!client.current?.claim(normalizeIntent(draft))) setNotice({ message: 'Not connected. Nothing was sent.' });
            } catch (error) {
              setNotice({ message: (error as Error).message });
            }
          }} />
          <Text style={styles.subhead}>Live claims ({claims.length})</Text>
          {online && !claims.length && <Text style={styles.copy}>No active claims.</Text>}
          {ordered.slice(0, 30).map((claim) => (
            <View key={`${claim.user_id}:${claim.scope}`} style={styles.claim}>
              <Text style={styles.subhead}>{claim.scope}{claim.user_id === state?.userId ? ' · You' : ''}</Text>
              <Text style={styles.copy}>{claim.summary}</Text>
              {claim.rationale ? <Text style={styles.copy}>{claim.rationale}</Text> : null}
              {claim.user_id === state?.userId ? <Button title="Release claim" disabled={!online || busy} onPress={() => {
                if (!client.current?.release(claim.scope)) setNotice({ message: 'Not connected. Nothing was sent.' });
              }} /> : null}
            </View>
          ))}
          {ordered.length > 30 && <Text style={styles.copy}>Showing 30. See all claims in the web dashboard.</Text>}
          <Button title="Forget phone pairing" disabled={pairingBusy} onPress={() => void forget()} />
          <Text style={styles.copy}>Forgetting only removes the key from this device. Revoke it on the web if the key was shared.</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, borderRadius: 16, backgroundColor: '#14233b', gap: 12, marginBottom: 22 },
  title: { fontSize: 21, fontWeight: '700', color: '#f2f6ff' },
  subhead: { fontSize: 15, fontWeight: '700', color: '#f2f6ff' },
  copy: { color: '#d0daea', fontSize: 14 },
  collision: { color: '#ffd68a', fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#425371', borderRadius: 8, color: '#fff', padding: 10 },
  claim: { borderWidth: 1, borderColor: '#425371', borderRadius: 8, padding: 8, gap: 4 },
});
