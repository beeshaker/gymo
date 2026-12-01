import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { claimInvite } from './ai';
import { activeSession, todayISO } from './db';
import { isIOS, isStandalone } from './ios';
import Diet from './screens/Diet';
import History from './screens/History';
import Routine from './screens/Routine';
import Runner from './screens/Runner';
import Settings, { ShareGlyph } from './screens/Settings';
import Today from './screens/Today';

type Tab = 'today' | 'diet' | 'history' | 'settings';

const LABELS: Record<Tab, string> = { today: 'Workout', diet: 'Diet', history: 'Progress', settings: 'Settings' };

export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [running, setRunning] = useState(false);
  const [routine, setRoutine] = useState(false);
  const session = useLiveQuery(activeSession, [], null);

  // App updates reload the page. If that happens mid-workout, go straight back
  // into it instead of dropping to the Workout tab. Checked once per load, so
  // "Back" still works afterwards.
  const checked = useRef(false);
  useEffect(() => {
    if (session === null || checked.current) return;
    checked.current = true;
    if (session && session.date === todayISO()) setRunning(true);
  }, [session]);

  // Invite links (…/gymo/#ai=<code>) switch on AI food logging.
  useEffect(() => {
    const code = claimInvite();
    if (code) {
      setTab('diet');
      alert(`AI food logging is on — describe a meal or snap a photo on the Diet tab.\n\nYour friend code is ${code}. If you add Gymo to your Home Screen, type it again there in Settings → AI food logging.`);
    }
  }, []);

  // Full-screen views start at the top, like a new page would.
  useEffect(() => {
    window.scrollTo(0, 0); // newer browsers return a promise here; an effect mustn't
  }, [tab, routine, running]);

  if (running && session) {
    return <Runner session={session} onExit={() => setRunning(false)} />;
  }
  if (routine) {
    return <Routine onBack={() => setRoutine(false)} />;
  }

  return (
    <div className="app">
      <main className="screen">
        {tab !== 'settings' && <InstallHint /> /* Settings has its own install card */}
        {tab === 'today' && <Today session={session ?? undefined} onRun={() => setRunning(true)} onRoutine={() => setRoutine(true)} />}
        {tab === 'diet' && <Diet />}
        {tab === 'history' && <History />}
        {tab === 'settings' && <Settings onRoutine={() => setRoutine(true)} />}
      </main>
      <nav className="tabs">
        {(Object.keys(LABELS) as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>
            {LABELS[t]}
          </button>
        ))}
      </nav>
    </div>
  );
}

const HINT_KEY = 'gymo.installHint';

/** iPhone Safari has no install prompt, so say how — once, dismissible. */
function InstallHint() {
  const [show, setShow] = useState(() => {
    if (!isIOS || isStandalone) return false;
    try {
      return !localStorage.getItem(HINT_KEY);
    } catch {
      return true;
    }
  });
  if (!show) return null;
  return (
    <div className="install-hint">
      <div>
        <strong>Add Gymo to your Home Screen</strong>
        <div className="muted small">
          Tap <ShareGlyph /> Share, then <b>Add to Home Screen</b>. It opens full-screen and keeps your data safe — Safari can clear site data after a week without a visit.
        </div>
      </div>
      <button
        className="x"
        aria-label="Dismiss"
        onClick={() => {
          setShow(false);
          try {
            localStorage.setItem(HINT_KEY, '1');
          } catch {
            /* ignore */
          }
        }}
      >
        ×
      </button>
    </div>
  );
}
