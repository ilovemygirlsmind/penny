// Penny desktop shell: a calm window around index.html.
// The page is served from its own app:// origin, so its saved documents live in
// this app's user-data folder and survive updates.
//
// Updates: the page's files (index.html, vendor/) can be replaced without a new
// installer. The shell reads version.json from two places and takes whichever
// is newest:
//   1. the Dropbox updates folder  (~/Dropbox/penny/updates, or the macOS
//      CloudStorage Dropbox) — instant on Sethy's own machines
//   2. the GitHub repo ilovemygirlsmind/penny — for everyone else
// Every downloaded file is checked against its SHA-256 in version.json and kept
// in the user-data folder, where it is served instead of the installer's copy.
const { app, BrowserWindow, Menu, protocol, shell, ipcMain, net, nativeTheme, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');

const SHELL = 1;   // raise when desktop/ changes in a way the page depends on: older shells then ask for a new installer
const REPO = 'ilovemygirlsmind/penny';
const INSTALLER_PAGE = `https://github.com/${REPO}/releases/latest`;
const CHECK_EVERY = 30 * 60 * 1000;
const LOCAL_DIRS = [
  process.env.PENNY_UPDATES,
  path.join(os.homedir(), 'Dropbox', 'penny', 'updates'),
  path.join(os.homedir(), 'Library', 'CloudStorage', 'Dropbox', 'penny', 'updates'),
].filter(Boolean);

const ROOT = path.join(__dirname, '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml',
};

app.setAppUserModelId('com.ilovemygirlsmind.penny');
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);
if (!app.requestSingleInstanceLock()) app.quit();

/* ------------------------------------------------------------ versions */
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const cmp = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
};
const bundled = readJson(path.join(ROOT, 'version.json')) || { version: '0', files: {} };
let contentDir = null;        // <user data>/content: downloaded files, named by their hash
let active = null;            // downloaded version being served now (null = the installer's own files)
let pending = null;           // downloaded and verified, served after the next reload
let checking = null, win = null, lastCheckAt = 0;

const usable = (m) => m && m.files && m.stored && cmp(m.version, bundled.version) > 0 ? m : null;
const current = () => (active || bundled);

/* ------------------------------------------------------------- serving */
async function serve(request) {
  const url = new URL(request.url);
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  let file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) return new Response('Forbidden', { status: 403 });
  const hash = active && active.stored[rel];
  if (hash) file = path.join(contentDir, hash);
  try {
    const data = await fsp.readFile(file);
    const headers = { 'content-type': TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream', 'content-length': String(data.length), 'cache-control': 'no-store' };
    return new Response(request.method === 'HEAD' ? null : data, { status: 200, headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

/* ------------------------------------------------------------- updates */
// A source is something that can hand over a file by its relative path.
const localSource = (dir) => ({ name: dir, get: async (rel) => fsp.readFile(path.join(dir, ...rel.split('/'))) });
async function githubSource() {
  // Files under ".../main/" are cached by GitHub for five minutes; reading at the newest commit never is.
  let ref = 'main';
  try {
    const r = await net.fetch(`https://api.github.com/repos/${REPO}/commits/main`, { headers: { accept: 'application/vnd.github.sha' }, cache: 'no-store' });
    const sha = r.ok ? (await r.text()).trim() : '';
    if (/^[0-9a-f]{40}$/.test(sha)) ref = sha;
  } catch { /* fall back to main */ }
  const base = `https://raw.githubusercontent.com/${REPO}/${ref}/`;
  return {
    name: 'GitHub',
    get: async (rel) => { const r = await net.fetch(base + rel, { cache: 'no-store' }); if (!r.ok) throw new Error(`${rel}: HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); },
  };
}

async function newestManifest() {
  let best = null;
  const consider = async (src) => {
    try {
      const m = JSON.parse((await src.get('version.json')).toString('utf8'));
      if (m && m.files && (!best || cmp(m.version, best.m.version) > 0)) best = { src, m };
    } catch { /* not there / offline */ }
  };
  for (const d of LOCAL_DIRS) if (fs.existsSync(path.join(d, 'version.json'))) await consider(localSource(d));
  if (!app.isPackaged && process.env.PENNY_NO_GITHUB) return best;
  await consider(await githubSource());
  return best;
}

async function runCheck() {
  const found = await newestManifest();
  const have = pending || current();
  if (!found) return pending ? { state: 'ready', version: pending.version } : { state: 'offline', version: current().version };
  const remote = found.m;
  if (cmp(remote.version, have.version) <= 0) {
    return pending ? { state: 'ready', version: pending.version } : { state: 'current', version: current().version };
  }
  if ((remote.shell || 1) > SHELL) return { state: 'installer', version: remote.version };
  const stored = {};
  try {
    await fsp.mkdir(contentDir, { recursive: true });
    for (const [rel, hash] of Object.entries(remote.files)) {
      if (!/^[0-9a-f]{64}$/.test(hash) || rel.includes('..') || path.isAbsolute(rel)) throw new Error('bad manifest');
      if (bundled.files[rel] === hash) continue;
      stored[rel] = hash;
      const blob = path.join(contentDir, hash);
      if (fs.existsSync(blob)) continue;
      const data = await found.src.get(rel);
      if (crypto.createHash('sha256').update(data).digest('hex') !== hash) throw new Error(`${rel}: does not match version.json yet`);
      await fsp.writeFile(blob + '.part', data); await fsp.rename(blob + '.part', blob);
    }
    pending = { version: remote.version, shell: remote.shell || 1, files: remote.files, stored };
    await fsp.writeFile(path.join(contentDir, 'version.json'), JSON.stringify(pending));
  } catch (e) {
    // e.g. Dropbox is still syncing the new files: try again on the next check
    return { state: 'offline', version: current().version, detail: String(e && e.message || e) };
  }
  return { state: 'ready', version: pending.version, from: current().version };
}

function check() {
  lastCheckAt = Date.now();
  if (!checking) checking = runCheck().finally(() => { checking = null; });
  return checking;
}
async function autoCheck() {
  const s = await check();
  if ((s.state === 'ready' || s.state === 'installer') && win && !win.isDestroyed()) win.webContents.send('penny:update', s);
}
async function tidy() {
  try {
    const keep = new Set(Object.values((pending || active || { stored: {} }).stored));
    for (const name of await fsp.readdir(contentDir)) {
      if (name !== 'version.json' && !keep.has(name)) await fsp.rm(path.join(contentDir, name), { force: true });
    }
  } catch { /* nothing downloaded yet */ }
}

/* -------------------------------------------------------------- window */
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function savedBounds() {
  const s = readJson(stateFile());
  if (!s || !s.width) return { width: 1100, height: 820 };
  const onScreen = screen.getAllDisplays().some((d) => {
    const a = d.workArea; return s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y >= a.y - 20 && s.y < a.y + a.height - 80;
  });
  return onScreen ? s : { width: s.width, height: s.height, maximized: s.maximized };
}
function rememberBounds() {
  if (!win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() })); } catch { /* not important */ }
}

function contextMenu(params) {
  const items = [];
  for (const w of params.dictionarySuggestions.slice(0, 5)) items.push({ label: w, click: () => win.webContents.replaceMisspelling(w) });
  if (params.misspelledWord) {
    if (!items.length) items.push({ label: 'No suggestions', enabled: false });
    items.push({ label: 'Add to dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    items.push({ type: 'separator' });
  }
  const f = params.editFlags;
  if (params.isEditable) items.push({ role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste }, { type: 'separator' }, { role: 'selectAll' });
  else if (params.selectionText) items.push({ role: 'copy' });
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

function createWindow() {
  const b = savedBounds();
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, minWidth: 420, minHeight: 360,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181b' : '#fcfbf8',
    title: 'Penny', autoHideMenuBar: true, show: false,
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, preload: path.join(__dirname, 'preload.js') },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.webContents.on('context-menu', (_e, params) => contextMenu(params));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    if (input.key === 'F11') { e.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
    else if (mod && (input.key === '=' || input.key === '+')) { e.preventDefault(); win.webContents.setZoomLevel(Math.min(4, win.webContents.getZoomLevel() + 0.5)); }
    else if (mod && input.key === '-') { e.preventDefault(); win.webContents.setZoomLevel(Math.max(-3, win.webContents.getZoomLevel() - 0.5)); }
  });
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, () => { clearTimeout(win._st); win._st = setTimeout(rememberBounds, 400); });
  win.on('close', rememberBounds);
  win.on('focus', () => { if (Date.now() - lastCheckAt > 10 * 60 * 1000) autoCheck(); });
  win.webContents.on('did-finish-load', () => { pageReady = true; const q = queued; queued = []; sendFiles(q); });
  win.loadURL('app://penny/index.html');
}

// Markdown files opened with Penny (double-click, "Open with") arrive as arguments.
const fileArgs = (argv) => argv.slice(1).filter((a) => /\.(md|markdown|txt)$/i.test(a) && fs.existsSync(a));
let queued = fileArgs(process.argv), pageReady = false;
async function sendFiles(list) {
  for (const f of list) {
    try { const text = await fsp.readFile(f, 'utf8'); win.webContents.send('penny:openfile', { name: path.basename(f), text }); } catch { /* unreadable */ }
  }
}
app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  const list = fileArgs(argv); if (pageReady) sendFiles(list); else queued.push(...list);
});
app.on('open-file', (e, f) => { e.preventDefault(); if (pageReady) sendFiles([f]); else queued.push(f); });

app.whenReady().then(() => {
  contentDir = path.join(app.getPath('userData'), 'content');
  active = usable(readJson(path.join(contentDir, 'version.json')));
  protocol.handle('app', serve);
  ipcMain.handle('penny:info', () => ({ version: current().version, shell: SHELL, pending: pending && pending.version }));
  ipcMain.handle('penny:check', () => check());
  ipcMain.handle('penny:apply', () => {
    if (pending) { active = usable(pending); pending = null; tidy(); }
    if (win && !win.isDestroyed()) win.webContents.reload();
    return true;
  });
  ipcMain.handle('penny:installer', () => { shell.openExternal(INSTALLER_PAGE); return true; });
  // Windows / Linux: no menu bar (Alt stays free); macOS keeps the standard menu for copy, paste and quit.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  tidy();
  setTimeout(autoCheck, 2500);
  setInterval(autoCheck, CHECK_EVERY);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
