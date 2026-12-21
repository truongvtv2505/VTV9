const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { Worker } = require('worker_threads');
const fs = require('fs'), path = require('path');
const { reportHTML } = require('./core.js');
let win, worker, flag, last;
app.whenReady().then(() => {
  win = new BrowserWindow({ width: 1100, height: 780, title: 'Kiểm duyệt video trước phát sóng', webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  win.setMenuBarVisibility(false); win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
ipcMain.handle('pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Chọn video', properties: ['openFile'], filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'mxf', 'mkv', 'avi', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', 'wmv', 'flv', 'webm', 'mp3', 'r3d', '*'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('run', (_, file, opt) => {
  flag = new Int32Array(new SharedArrayBuffer(4)); last = null;
  worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: { file, opt, flag: flag.buffer } });
  worker.on('message', m => { if (m.kind === 'done') last = m.result; win.webContents.send('ev', m.kind === 'done' ? { kind: 'done', coverage: m.result.coverage, fieldNote: m.result.fieldNote, issues: m.result.issues } : m); });
  worker.on('error', e => win.webContents.send('ev', { kind: 'error', text: e.message }));
});
ipcMain.handle('stop', () => { if (flag) Atomics.store(flag, 0, 1); });
ipcMain.handle('save', (_, states) => {
  if (!last) return null;
  const out = last.file + '.baocao-' + Date.now() + '.htm';
  fs.writeFileSync(out, reportHTML(last, states)); shell.showItemInFolder(out); return out;
});
