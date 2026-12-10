// Google Drive storage: the whole database is one JSON file (shmira-db.json).
// Several managers can share the same file: the owner shares it in Drive, the others paste its link in Settings.
const Drive = (() => {
  const FILE_NAME = 'shmira-db.json';
  const SCOPE = 'https://www.googleapis.com/auth/drive';
  let accessToken = null, tokenExpiry = 0;
  let fileId = localStorage.getItem('shmira.fileId') || null;

  // The app's Google Client ID (not a secret – it only identifies the app to Google)
  const DEFAULT_CLIENT_ID = '305832396437-mpkgjndi78k9d28rl2lu7m02fn4bmdv3.apps.googleusercontent.com';
  const clientId = () => localStorage.getItem('shmira.clientId') || DEFAULT_CLIENT_ID;
  const wasConnected = () => localStorage.getItem('shmira.driveConnected') === '1';
  const isReady = () => !!accessToken && Date.now() < tokenExpiry - 60000;
  const needAuth = () => { const e = new Error('נדרשת התחברות מחדש – לחץ על כפתור הסנכרון'); e.needAuth = true; return e; };

  function waitForGis() {
    return new Promise((resolve, reject) => {
      let n = 0;
      const t = setInterval(() => {
        if (window.google && google.accounts && google.accounts.oauth2) { clearInterval(t); resolve(); }
        else if (++n > 100) { clearInterval(t); reject(new Error('לא ניתן לטעון את שירות ההתחברות של Google (בדוק אינטרנט)')); }
      }, 100);
    });
  }

  // Must be called from a button click (opens Google's window)
  async function connect() {
    if (isReady()) return accessToken;
    if (!clientId()) throw new Error('חסר Client ID – הגדר אותו במסך ההגדרות');
    await waitForGis();
    return new Promise((resolve, reject) => {
      const tc = google.accounts.oauth2.initTokenClient({
        client_id: clientId(), scope: SCOPE,
        callback: r => {
          if (r.error) return reject(new Error(r.error));
          accessToken = r.access_token;
          tokenExpiry = Date.now() + (r.expires_in || 3600) * 1000;
          localStorage.setItem('shmira.driveConnected', '1');
          resolve(accessToken);
        },
        error_callback: e => reject(new Error(e.type === 'popup_closed' ? 'החלון נסגר' : 'ההתחברות נכשלה'))
      });
      tc.requestAccessToken({ prompt: wasConnected() ? '' : 'consent' });
    });
  }

  async function api(url, opts = {}) {
    if (!isReady()) throw needAuth();
    const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + accessToken } });
    if (res.status === 401) { accessToken = null; throw needAuth(); }
    if (res.status === 404 && fileId && url.includes(fileId)) { setFileId(null); throw new Error('הקובץ ב-Drive לא נמצא – ייתכן שאין לך הרשאה אליו'); }
    if (!res.ok) throw new Error('שגיאת Drive ' + res.status);
    return res;
  }

  function setFileId(id) {
    fileId = id || null;
    if (fileId) localStorage.setItem('shmira.fileId', fileId); else localStorage.removeItem('shmira.fileId');
  }
  // Accepts a Drive link or a bare file id
  function setFileFromLink(link) {
    const m = String(link).match(/\/d\/([\w-]{20,})/) || String(link).match(/[?&]id=([\w-]{20,})/) || String(link).trim().match(/^([\w-]{20,})$/);
    if (!m) return false;
    setFileId(m[1]); return true;
  }

  async function findFile() {
    if (fileId) return fileId;
    const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
    const data = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id)`).then(r => r.json());
    setFileId(data.files && data.files[0] ? data.files[0].id : null);
    return fileId;
  }

  async function load() {
    const id = await findFile();
    if (!id) return null;
    return api(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`).then(r => r.json());
  }

  async function save(db) {
    const body = JSON.stringify(db);
    const id = await findFile();
    if (id) {
      await api(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      return;
    }
    const b = 'shmira' + Date.now();
    const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: FILE_NAME, mimeType: 'application/json' }) +
      `\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
    const created = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: multipart
    }).then(r => r.json());
    setFileId(created.id);
  }

  function disconnect() {
    if (accessToken && window.google) google.accounts.oauth2.revoke(accessToken, () => {});
    accessToken = null; tokenExpiry = 0;
    localStorage.removeItem('shmira.driveConnected');
  }

  const fileLink = () => fileId ? `https://drive.google.com/file/d/${fileId}/view` : '';

  return { connect, load, save, disconnect, wasConnected, isReady, clientId, setFileFromLink, fileLink };
})();
