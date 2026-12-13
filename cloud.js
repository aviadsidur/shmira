// ===== Cloud storage: Firebase (login with Google + Firestore database) =====
// Every change is saved immediately and appears on all managers' devices within about a second.
// Works offline: changes wait on the device and are sent when the connection returns.
import { initializeApp } from './lib/firebase-app.js';
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut
} from './lib/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, setDoc, getDoc, onSnapshot, query, where, documentId, writeBatch, deleteField
} from './lib/firebase-firestore.js';

const cfg = window.FIREBASE_CONFIG;
const app = initializeApp(cfg);
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

const slotField = key => 's' + key.replace(':', '');
const listeners = [];
let status = { online: navigator.onLine, pending: false, fromCache: true };
const emitStatus = () => window.dispatchEvent(new CustomEvent('cloud-status', { detail: { ...status } }));
window.addEventListener('online', () => { status.online = true; emitStatus(); });
window.addEventListener('offline', () => { status.online = false; emitStatus(); });

// ----- converting between the app's day format and the database format -----
function dayToDoc(day) {
  const slots = {};
  const keys = new Set([...Object.keys(day.grid || {}), ...Object.keys(day.closed || {}),
    ...Object.keys(day.locked || {}).map(k => k.split('|')[0])]);
  keys.forEach(k => { slots[slotField(k)] = slotValue(day, k); });
  return {
    start: day.start, end: day.end, sw: +day.sw || 0,
    roster: day.roster || {}, opening: day.opening || [], early: day.early ?? null,
    closedAll: day.closedAll || [], notes: day.notes || '', slots, updatedAt: day.updatedAt || Date.now()
  };
}
function slotValue(day, k) {
  const locked = Object.keys(day.locked || {}).filter(l => l.startsWith(k + '|') && day.locked[l]).map(l => l.split('|')[1]);
  return { key: k, grid: day.grid?.[k] || {}, closed: day.closed?.[k] || [], locked };
}
function docToDay(d) {
  const day = {
    start: d.start, end: d.end, sw: d.sw || 0, roster: d.roster || {}, opening: d.opening || [], early: d.early ?? null,
    closedAll: d.closedAll || [], closed: {}, grid: {}, locked: {}, notes: d.notes || '', updatedAt: d.updatedAt || 1
  };
  Object.values(d.slots || {}).forEach(s => {
    if (!s || !s.key) return;
    day.grid[s.key] = s.grid || {};
    if (s.closed && s.closed.length) day.closed[s.key] = s.closed;
    (s.locked || []).forEach(p => { day.locked[s.key + '|' + p] = true; });
  });
  return day;
}

// Save only the parts of a day that changed (sections), so two managers never overwrite each other's work
async function saveDay(iso, day, sections) {
  const data = { updatedAt: day.updatedAt || Date.now() }, fields = ['updatedAt'], slots = {};
  sections.forEach(n => {
    if (n === 'roster') { Object.assign(data, { roster: day.roster || {}, opening: day.opening || [], early: day.early ?? null }); fields.push('roster', 'opening', 'early'); }
    else if (n === 'hours') { Object.assign(data, { start: day.start, end: day.end, sw: +day.sw || 0 }); fields.push('start', 'end', 'sw'); }
    else if (n === 'closedAll') { data.closedAll = day.closedAll || []; fields.push('closedAll'); }
    else if (n === 'notes') { data.notes = day.notes || ''; fields.push('notes'); }
    else if (n.startsWith('slot:')) {
      const k = n.slice(5), f = slotField(k);
      const empty = !Object.keys(day.grid?.[k] || {}).length && !(day.closed?.[k] || []).length && !Object.keys(day.locked || {}).some(l => l.startsWith(k + '|'));
      slots[f] = empty ? deleteField() : slotValue(day, k);
      fields.push('slots.' + f);
    }
  });
  data.slots = slots;
  return setDoc(doc(fs, 'days', iso), data, { mergeFields: fields }).catch(e => report(e));
}

async function saveMeta(meta) {
  return setDoc(doc(fs, 'app', 'meta'), meta).catch(e => report(e));
}

async function setManagers(emails) {
  const clean = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  return setDoc(doc(fs, 'config', 'managers'), { emails: clean });
}

// One-time move of all existing data (from this device) into the database
async function migrate(db) {
  const days = Object.entries(db.days || {}).filter(([, d]) => d.updatedAt);
  let batch = writeBatch(fs), n = 0;
  batch.set(doc(fs, 'app', 'meta'), { guards: db.guards, positions: db.positions, settings: db.settings, metaUpdatedAt: Date.now() }); n++;
  for (const [iso, d] of days) {
    batch.set(doc(fs, 'days', iso), dayToDoc(d)); n++;
    if (n >= 450) { await batch.commit(); batch = writeBatch(fs); n = 0; }
  }
  await batch.commit();
  return days.length;
}

function report(e) {
  console.error(e);
  window.dispatchEvent(new CustomEvent('cloud-error', { detail: e.code === 'permission-denied' ? 'אין הרשאה – המייל שלך לא ברשימת המנהלים' : (e.message || String(e)) }));
}

// Live updates from the database
function listen({ onMeta, onDays, onManagers }) {
  stop();
  const since = new Date(); since.setDate(since.getDate() - 400);
  const z = n => String(n).padStart(2, '0');
  const sinceIso = `${since.getFullYear()}-${z(since.getMonth() + 1)}-${z(since.getDate())}`;
  listeners.push(onSnapshot(doc(fs, 'app', 'meta'), { includeMetadataChanges: true }, s => {
    status.fromCache = s.metadata.fromCache; status.pending = s.metadata.hasPendingWrites; emitStatus();
    if (!s.metadata.hasPendingWrites) onMeta(s.exists() ? s.data() : null, s.metadata.fromCache);
  }, report));
  listeners.push(onSnapshot(query(collection(fs, 'days'), where(documentId(), '>=', sinceIso)), { includeMetadataChanges: true }, s => {
    status.pending = s.metadata.hasPendingWrites; status.fromCache = s.metadata.fromCache; emitStatus();
    // skip our own just-sent changes (already on screen); apply everything coming from other managers
    const changes = s.docChanges().filter(c => !c.doc.metadata.hasPendingWrites).map(c => ({ iso: c.doc.id, removed: c.type === 'removed', day: c.type === 'removed' ? null : docToDay(c.doc.data()) }));
    if (changes.length) onDays(changes);
  }, report));
  listeners.push(onSnapshot(doc(fs, 'config', 'managers'), s => onManagers(s.exists() ? (s.data().emails || []) : []), () => onManagers(null)));
}
function stop() { while (listeners.length) listeners.pop()(); }

// ----- login -----
async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { return await signInWithPopup(auth, provider); }
  catch (e) {
    // iPhone home-screen apps sometimes block the popup: fall back to Google's own sign-in button
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/internal-error'].includes(e.code)) {
      return gisFallback();
    }
    throw e;
  }
}
function gisFallback() {
  return new Promise((resolve, reject) => {
    const box = document.getElementById('gisBox');
    if (!window.google?.accounts?.id || !window.GOOGLE_CLIENT_ID) return reject(new Error('ההתחברות נכשלה – נסה לפתוח את האפליקציה ב-Safari/Chrome'));
    google.accounts.id.initialize({
      client_id: window.GOOGLE_CLIENT_ID, ux_mode: 'popup',
      callback: async r => {
        try { box.hidden = true; resolve(await signInWithCredential(auth, GoogleAuthProvider.credential(r.credential))); }
        catch (e) { reject(e); }
      }
    });
    box.hidden = false;
    google.accounts.id.renderButton(document.getElementById('gisButton'), { theme: 'filled_blue', size: 'large', text: 'signin_with', locale: 'he' });
  });
}

window.Cloud = {
  signIn, signOut: () => { stop(); return signOut(auth); }, user: () => auth.currentUser,
  onAuth: cb => onAuthStateChanged(auth, cb),
  listen, stop, saveDay, saveMeta, setManagers, migrate,
  hasMeta: async () => (await getDoc(doc(fs, 'app', 'meta'))).exists(),
  status: () => ({ ...status })
};
window.dispatchEvent(new Event('cloud-ready'));
