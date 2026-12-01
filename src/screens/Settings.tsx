import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { checkCode, getApiKey, getFriendCode, PROXY_URL, setApiKey, setFriendCode, testKey } from '../ai';
import { Card, Chips, Sheet } from '../components';
import { PHASES } from '../diet';
import {
  db, getDietPhase, getFoodPrefs, getInjury, getMealPlan, getStartDate, getTargets, hasCustomTargets, setFoodPrefs, setInjury, setMealPlan, setTargets,
} from '../db';
import { download, exportCSV, exportJSON, importJSON } from '../export';
import { cleanMacros } from '../food';
import { isIOS, isStandalone } from '../ios';
import { requestNotifications } from '../timer';
import type { DietPhase, Targets } from '../types';
import { TargetCalculator } from './Food';

export default function Settings({ onRoutine }: { onRoutine: () => void }) {
  const start = useLiveQuery(getStartDate);
  const phase = useLiveQuery(getDietPhase, [], 'arms');
  const mealPlan = useLiveQuery(getMealPlan);
  const injury = useLiveQuery(getInjury);
  const targets = useLiveQuery(getTargets);
  const custom = useLiveQuery(hasCustomTargets);
  const prefs = useLiveQuery(getFoodPrefs);
  const weight = useLiveQuery(async () => (await db.checkins.orderBy('week').reverse().toArray()).find((c) => c.avgWeight)?.avgWeight);
  const [calc, setCalc] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const stamp = new Date().toLocaleDateString('en-CA');

  if (mealPlan === undefined || injury === undefined || targets === undefined || prefs === undefined) return null;

  const notify = async () => {
    const p = await requestNotifications();
    if (p !== 'unsupported') alert(`Notifications: ${p}`);
    else if (isIOS && !isStandalone) alert('On iPhone, notifications work once Gymo is on your Home Screen: tap Share, then “Add to Home Screen”, and open it from there.');
    else alert('This browser can’t show notifications.');
  };

  const onImport = async (f?: File) => {
    if (!f) return;
    if (!confirm('Importing replaces ALL data on this phone with the backup. Continue?')) return;
    try {
      await importJSON(await f.text());
      alert('Backup restored.');
    } catch (e) {
      alert(`Import failed: ${(e as Error).message}`);
    }
    if (file.current) file.current.value = '';
  };

  return (
    <>
      <header className="head">
        <h1>Settings</h1>
      </header>

      {isIOS && !isStandalone && (
        <Card className="install">
          <h2>Install on your iPhone</h2>
          <p className="muted">In Safari, tap <b>Share</b> <ShareGlyph /> then <b>Add to Home Screen</b>. As a Home Screen app Gymo opens full-screen, can send rest-timer notifications, and keeps your data — Safari can clear data for sites you haven’t opened in a week.</p>
        </Card>
      )}

      <Card>
        <h2>Workout</h2>
        <button className="btn primary" onClick={onRoutine}>Edit routine — days &amp; exercises</button>
        <label>
          Start date (week 1)
          <input type="date" value={start ?? ''} onChange={(e) => db.meta.put({ key: 'startDate', value: e.target.value })} />
        </label>
        <label>
          <span>Injury check <span className="muted">— asked after each exercise; blank = off</span></span>
          <input key={injury ?? ''} defaultValue={injury ?? ''} placeholder="e.g. Knee, Lower back" enterKeyHint="done" onBlur={(e) => setInjury(e.target.value)} />
        </label>
        <button className="btn ghost" onClick={notify}>Enable rest-over notifications</button>
      </Card>

      <Card>
        <h2>Daily targets</h2>
        <TargetsForm key={JSON.stringify(targets)} targets={targets} />
        <button className="btn ghost" onClick={() => setCalc(true)}>Work them out for me…</button>
        {mealPlan && custom && (
          <button className="btn ghost" onClick={() => setTargets(null)}>Use the meal-plan phase ({PHASES[phase].kcal} kcal) instead</button>
        )}
      </Card>

      <Card>
        <h2>Meal plan</h2>
        <label className="toggle">
          <input type="checkbox" checked={mealPlan} onChange={(e) => setMealPlan(e.target.checked)} />
          <span>
            Built-in vegetarian meal plan <span className="muted">— Indian home-style recipes, a week plan and shopping list</span>
          </span>
        </label>
        {mealPlan && (
          <>
            <Chips<DietPhase>
              options={[{ value: 'arms', label: 'Arms (now)' }, { value: 'cut', label: 'Six-pack cut' }]}
              value={phase}
              onChange={(value) => db.meta.put({ key: 'dietPhase', value })}
            />
            <p className="muted">
              {PHASES[phase].kcal} kcal · {PHASES[phase].protein} g protein a day{custom ? ' (your own targets above take priority)' : ''}. Switch to the cut once the toe heals and you can add cardio.
            </p>
          </>
        )}
      </Card>

      <AISettings prefs={prefs} />

      <Card>
        <h2>Data</h2>
        <p className="muted">Everything is stored only on this phone. Back up regularly{isIOS ? ' — on iPhone, choose “Save to Files”' : ''}.</p>
        <div className="stack">
          <button className="btn primary" onClick={async () => download(`gymo-backup-${stamp}.json`, await exportJSON(), 'application/json')}>
            Back up (JSON)
          </button>
          <button className="btn ghost" onClick={() => file.current?.click()}>Restore from backup</button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
          <button className="btn ghost" onClick={async () => download(`gymo-log-${stamp}.csv`, await exportCSV(), 'text/csv')}>
            Export log (CSV, spreadsheet layout)
          </button>
        </div>
      </Card>

      {calc && (
        <Sheet title="Work out my targets" onClose={() => setCalc(false)}>
          <TargetCalculator weight={weight} onDone={() => setCalc(false)} />
        </Sheet>
      )}
    </>
  );
}

const str = (n?: number) => (n ? String(n) : '');

function TargetsForm({ targets }: { targets: Targets | null }) {
  const [v, setV] = useState({ kcal: str(targets?.kcal), protein: str(targets?.protein), carbs: str(targets?.carbs), fat: str(targets?.fat) });
  const t = cleanMacros(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parseFloat(x.replace(',', '.'))])));
  const fromMacros = Math.round(t.protein * 4 + t.carbs * 4 + t.fat * 9);
  const changed = JSON.stringify(t) !== JSON.stringify(targets && cleanMacros(targets));
  const field = (k: keyof typeof v, label: string) => (
    <label>
      {label}
      <input type="text" inputMode="decimal" value={v[k]} placeholder="—" onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </label>
  );
  return (
    <>
      <div className="grid2">
        {field('kcal', 'Calories (kcal)')}
        {field('protein', 'Protein (g)')}
        {field('carbs', 'Carbs (g)')}
        {field('fat', 'Fat (g)')}
      </div>
      {t.kcal > 0 && fromMacros > 0 && Math.abs(fromMacros - t.kcal) > 100 && (
        <p className="muted small warn">These macros add up to {fromMacros.toLocaleString()} kcal, not {t.kcal.toLocaleString()}.</p>
      )}
      {changed && (
        <button className="btn primary" disabled={!t.kcal} onClick={() => setTargets(t)}>Save targets</button>
      )}
    </>
  );
}

function AISettings({ prefs }: { prefs: string }) {
  return (
    <Card>
      <h2>AI food logging</h2>
      <p className="muted">Describe a meal or snap a photo (or a nutrition label) and Claude estimates calories and macros.</p>
      {PROXY_URL ? (
        <>
          <FriendCode />
          <details className="own-key">
            <summary className="muted">Or use your own Claude API key</summary>
            <OwnKey />
          </details>
        </>
      ) : (
        <OwnKey />
      )}
      <label>
        About your diet <span className="muted">— helps it guess recipes and portions</span>
        <textarea key={prefs} defaultValue={prefs} rows={2} placeholder="e.g. Vegetarian, Indian home cooking, no peanuts" onBlur={(e) => setFoodPrefs(e.target.value)} />
      </label>
    </Card>
  );
}

function FriendCode() {
  const [code, setCode] = useState(getFriendCode);
  const [saved, setSaved] = useState(getFriendCode);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const same = !!saved && code.trim().toLowerCase() === saved;

  const check = async () => {
    setBusy(true);
    setStatus('Checking…');
    try {
      const s = await checkCode(code);
      setFriendCode(code);
      setSaved(getFriendCode());
      setCode(getFriendCode());
      setStatus(`Code works (${s.name}) — ${Math.max(0, s.limit - s.used)} of ${s.limit} AI estimates left today.`);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label>
        Friend code <span className="muted">— from whoever shared Gymo with you</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="e.g. raj-k3f9x2m7qp"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
        />
      </label>
      <div className="row">
        <button className="btn primary grow" onClick={check} disabled={busy || !code.trim()}>{same ? 'Check code' : 'Save code'}</button>
        {saved && (
          <button
            className="btn ghost danger"
            onClick={() => {
              setFriendCode('');
              setCode('');
              setSaved('');
              setStatus('Code removed from this phone.');
            }}
          >
            Remove
          </button>
        )}
      </div>
      {status && <p className="muted small">{status}</p>}
    </>
  );
}

function OwnKey() {
  const [key, setKey] = useState(getApiKey);
  const [saved, setSaved] = useState(() => !!getApiKey());
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setApiKey(key);
    setSaved(!!key.trim());
    if (!key.trim()) return;
    setBusy(true);
    setStatus('Checking…');
    try {
      await testKey();
      setStatus('Key works. Log food by typing or with the camera on the Diet tab.');
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p className="muted">
        Get a key at <a href="https://platform.claude.com/" target="_blank" rel="noreferrer">platform.claude.com</a> (API keys) — usually a cent or two per estimate. It stays on this phone and isn’t included in backups{PROXY_URL ? ', and it’s used instead of a friend code' : ''}.
      </p>
      <label>
        Claude API key
        <input
          type="password"
          name="claude-api-key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-…"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <div className="row">
        <button className="btn primary grow" onClick={save} disabled={busy || (!key.trim() && !saved)}>{saved && key === getApiKey() ? 'Test key' : 'Save key'}</button>
        {saved && (
          <button
            className="btn ghost danger"
            onClick={() => {
              setApiKey('');
              setKey('');
              setSaved(false);
              setStatus('Key removed from this phone.');
            }}
          >
            Remove
          </button>
        )}
      </div>
      {status && <p className="muted small">{status}</p>}
    </div>
  );
}

/** The iOS share icon, so the instruction matches what's on screen. */
export function ShareGlyph() {
  return (
    <svg className="glyph" viewBox="0 0 24 24" width="16" height="16" aria-label="Share icon">
      <path fill="currentColor" d="M12 2 7.5 6.5l1.4 1.4L11 5.8V15h2V5.8l2.1 2.1 1.4-1.4L12 2Zm-7 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10h-4v2h2v8H7v-8h2v-2H5Z" />
    </svg>
  );
}
