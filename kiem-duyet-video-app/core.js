'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const jpeg = require('jpeg-js');
const ffmpeg = require('ffmpeg-static').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const pkgDir = n => path.join(__dirname, 'node_modules', n);
const unpacked = p => p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);

const LABEL = { co_vnch: 'Cờ Việt Nam Cộng Hòa', phan_cam: 'Hình ảnh phản cảm', tre_em: 'Trẻ em chưa che mờ', chinh_ta: 'Lỗi chính tả / tên, chức danh', field: 'Lệch field' };
const tc = s => new Date(s * 1000).toISOString().slice(11, 19);

/* ---------- FFmpeg ---------- */
const run = args => new Promise(ok => cp.execFile(ffmpeg, ['-hide_banner', '-nostats', ...args], { maxBuffer: 1 << 28 }, (e, so, se) => ok({ code: e ? e.code : 0, err: se })));

async function probe(file) {
  const r = (await run(['-i', file])).err;
  const m = r.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!m || !/Video:/.test(r)) throw new Error('FFmpeg không đọc được video này');
  const head = r.split('Output')[0];
  return { duration: +m[1] * 3600 + +m[2] * 60 + +m[3], declared: /top (coded )?first/.test(head) ? 'tff' : /bottom (coded )?first/.test(head) ? 'bff' : /progressive/.test(head) ? 'progressive' : '' };
}

/* Một lượt đọc toàn bộ video, đếm kiểu field theo từng đoạn 10 giây */
function fieldScan(file, declared, onProgress, isStopped) {
  return new Promise(ok => {
    const p = cp.spawn(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-an', '-vf', 'idet,metadata=mode=print:file=-:key=lavfi.idet.multiple.current_frame', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const seg = new Map(); let t = 0, buf = '';
    p.stdout.on('data', d => {
      if (isStopped()) p.kill();
      buf += d; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        const a = l.match(/pts_time:([\d.]+)/); if (a) { t = +a[1]; continue; }
        const b = l.match(/current_frame=(\w+)/); if (!b) continue;
        const k = Math.floor(t / 10), s = seg.get(k) || { tff: 0, bff: 0, progressive: 0 }; if (b[1] in s) s[b[1]]++; seg.set(k, s);
        if (onProgress) onProgress(t);
      }
    });
    p.on('close', () => {
      const all = [...seg.entries()].sort((x, y) => x[0] - y[0]);
      const sum = k => all.reduce((n, [, s]) => n + s[k], 0), inter = sum('tff') + sum('bff');
      const base = declared || (inter < (inter + sum('progressive')) * .2 ? 'progressive' : sum('tff') >= sum('bff') ? 'tff' : 'bff');
      const bad = [];
      for (const [k, s] of all) {
        const n = s.tff + s.bff + s.progressive; if (n < 10) continue;
        const wrong = base === 'tff' ? s.bff / n : base === 'bff' ? s.tff / n : (s.tff + s.bff) / n;
        if (wrong > .2) bad.push({ t: k * 10, base, found: base === 'tff' ? 'BFF' : base === 'bff' ? 'TFF' : 'interlace' });
      }
      ok({ base, checked: all.length, bad });
    });
  });
}

/* ---------- Cờ ba sọc đỏ trên nền vàng (không cần AI) ---------- */
function flagCheck(d, w, h) {
  let hits = 0;
  for (let x = 0; x < w; x += 4) {
    const runs = [];
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      const c = r > 160 && g > 140 && b < g * .65 ? 'Y' : r > 130 && g < r * .45 && b < r * .45 ? 'R' : '-';
      const l = runs[runs.length - 1]; l && l.c === c ? l.n++ : runs.push({ c, n: 1 });
    }
    const s = runs.filter(q => q.n > 1);
    for (let k = 0; k + 6 < s.length; k++) {
      const q = s.slice(k, k + 7); if (q.map(a => a.c).join('') !== 'YRYRYRY') continue;
      const m = q.slice(1, 6).map(a => a.n); if (Math.max(...m) <= Math.min(...m) * 2.2) { hits++; break; }
    }
  }
  return hits >= 4;
}

/* ---------- Chữ: tên/chức danh và chính tả ---------- */
const strip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const norm = s => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
function lev(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function refParts(text) {
  const out = new Set();
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim(); if (!t) continue; out.add(t);
    for (const p of t.split(/\s[-–—|:]\s|,/)) if (p.trim().length > 3) out.add(p.trim());
  }
  return [...out];
}
function textIssues(lines, refs, spell) {
  const out = [];
  for (const L of lines) {
    const raw = L.text.normalize('NFC').replace(/\s+/g, ' ').trim(); if (raw.length < 4 || L.confidence < 70) continue;
    const n = norm(raw); let matched = false;
    for (const ref of refs) {
      const rn = norm(ref); if (n === rn) { matched = true; break; }
      if (Math.abs(rn.length - n.length) > 3) continue;
      if (strip(n) === strip(rn)) { out.push({ type: 'chinh_ta', level: 'cao', desc: `Sai dấu: "${raw}" khác mục chuẩn "${ref}".`, fix: `Sửa thành "${ref}".` }); matched = true; break; }
      const dist = lev(n, rn);
      if (dist <= Math.max(1, Math.floor(rn.length * .1))) { out.push({ type: 'chinh_ta', level: 'cao', desc: `Có thể sai: "${raw}" gần giống mục chuẩn "${ref}".`, fix: `Đối chiếu và sửa thành "${ref}".` }); matched = true; break; }
    }
    if (matched || !spell) continue;
    const letters = (raw.match(/\p{L}/gu) || []).length; if (letters < raw.replace(/\s/g, '').length * .7) continue;
    const bad = [...new Set(raw.split(/[^\p{L}]+/u).filter(w => w.length >= 2 && !/^\p{Lu}{2,}$/u.test(w) && !spell.correct(w.toLowerCase())))];
    if (bad.length) out.push({ type: 'chinh_ta', level: 'vừa', desc: `Từ nghi sai chính tả: ${bad.map(w => `"${w}"`).join(', ')} trong dòng "${raw}".`, fix: 'Đối chiếu với bản gốc; có thể là tên riêng hoặc lỗi nhận dạng chữ.' });
  }
  return out;
}

/* ---------- Nạp mô hình (đều nằm trong ứng dụng, chạy ngoại tuyến) ---------- */
async function loadEngines(log) {
  const engines = {};
  log('Đang nạp mô hình AI…');
  const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js'); const tf = faceapi.tf;
  require('@tensorflow/tfjs-backend-wasm').setWasmPaths(unpacked(pkgDir('@tensorflow/tfjs-backend-wasm')) + path.sep + 'dist' + path.sep);
  await tf.setBackend('wasm'); await tf.ready();
  const fdir = unpacked(pkgDir('@vladmandic/face-api')) + path.sep + 'model';
  await faceapi.nets.ssdMobilenetv1.loadFromDisk(fdir); await faceapi.nets.ageGenderNet.loadFromDisk(fdir);
  const md = path.join(pkgDir('nsfwjs'), 'dist', 'models', 'mobilenet_v2');
  const m = require(path.join(md, 'model.min.js')), shard = Buffer.from(require(path.join(md, 'group1-shard1of1.min.js')), 'base64');
  const nsfw = await tf.loadLayersModel(tf.io.fromMemory({ modelTopology: m.modelTopology, weightSpecs: m.weightsManifest[0].weights, weightData: shard.buffer.slice(shard.byteOffset, shard.byteOffset + shard.length) }));
  const { createWorker } = require('tesseract.js');
  const ocr = await createWorker('vie', 1, { langPath: unpacked(pkgDir('@tesseract.js-data/vie')) + path.sep + '4.0.0_best_int', gzip: true, cachePath: os.tmpdir() });
  const dd = pkgDir('dictionary-vi'), NSpell = require('nspell');
  const spell = NSpell(fs.readFileSync(path.join(dd, 'index.aff')), fs.readFileSync(path.join(dd, 'index.dic')));
  return Object.assign(engines, { faceapi, tf, nsfw, ocr, spell });
}

function blurScore(rgba, w, x0, y0, bw, bh) { // phương sai Laplacian: thấp = mờ
  let n = 0, s = 0, s2 = 0;
  const g = (x, y) => { const i = (y * w + x) * 4; return .3 * rgba[i] + .59 * rgba[i + 1] + .11 * rgba[i + 2]; };
  for (let y = y0 + 1; y < y0 + bh - 1; y++) for (let x = x0 + 1; x < x0 + bw - 1; x++) { const v = 4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1); n++; s += v; s2 += v * v; }
  return n ? s2 / n - (s / n) ** 2 : 0;
}

async function frameIssues(E, img, refs) {
  const { tf, faceapi } = E, out = [], { width: w, height: h, data } = img;
  if (flagCheck(data, w, h)) out.push({ type: 'co_vnch', level: 'cao', desc: 'Phát hiện họa tiết ba sọc đỏ trên nền vàng.', fix: 'Kiểm tra bằng mắt, cắt hoặc che.' });
  tf.engine().startScope();
  try {
    const rgb = new Uint8Array(w * h * 3); for (let i = 0, j = 0; i < data.length; i += 4) { rgb[j++] = data[i]; rgb[j++] = data[i + 1]; rgb[j++] = data[i + 2]; }
    const t = tf.tensor3d(rgb, [h, w, 3], 'int32');
    const p = await tf.tidy(() => E.nsfw.predict(tf.image.resizeBilinear(t.toFloat(), [224, 224]).div(255).expandDims(0))).data();
    const [, hentai, , porn, sexy] = p;
    if (porn + hentai > .5) out.push({ type: 'phan_cam', level: 'cao', desc: `Hình ảnh nhạy cảm (xác suất ${Math.round((porn + hentai) * 100)}%).`, fix: 'Xem lại cảnh và cắt hoặc che.' });
    else if (sexy > .6) out.push({ type: 'phan_cam', level: 'vừa', desc: `Hình ảnh hở hang, gợi cảm (xác suất ${Math.round(sexy * 100)}%).`, fix: 'Xem lại cảnh.' });
    const faces = await faceapi.detectAllFaces(t, new faceapi.SsdMobilenetv1Options({ minConfidence: .6 })).withAgeAndGender();
    for (const f of faces) {
      const b = f.detection.box, x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y)), bw = Math.min(w - x, Math.round(b.width)), bh = Math.min(h - y, Math.round(b.height));
      if (bw < 40 || f.age >= 18) continue;
      const sharp = blurScore(data, w, x, y, bw, bh); if (sharp < 40) continue;
      out.push({ type: 'tre_em', level: f.age < 13 ? 'cao' : 'vừa', desc: `Khuôn mặt có vẻ ${Math.round(f.age)} tuổi, nhìn rõ (độ nét ${Math.round(sharp)}).`, fix: 'Xác nhận tuổi, kiểm tra sự đồng ý hoặc quy chế rồi làm mờ nếu cần.' });
    }
    t.dispose();
  } finally { tf.engine().endScope(); }
  const r = await E.ocr.recognize(Buffer.from(img.jpg), {}, { blocks: true });
  const lines = (r.data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({ text: l.text, confidence: l.confidence })) || [];
  return out.concat(textIssues(r.data.lines || lines, refs, E.spell));
}

/* ---------- Quy trình chính ---------- */
async function analyze(file, opt, emit, isStopped) {
  const info = await probe(file), step = opt.step || 3, issues = [];
  emit({ kind: 'info', duration: info.duration });
  emit({ kind: 'status', text: 'Đang dò lệch field…' });
  const fld = await fieldScan(file, info.declared, t => emit({ kind: 'progress', value: Math.min(.3, t / info.duration * .3) }), isStopped);
  for (const f of fld.bad) issues.push({ t: f.t, type: 'field', level: 'cao', desc: `Đoạn 10 giây có tín hiệu ${f.found}, khác chuẩn ${f.base.toUpperCase()}.`, fix: 'Kiểm tra field order khi dựng và xuất lại.', thumb: '' });
  const fieldNote = `đã kiểm tra ${fld.checked} đoạn 10 giây, chuẩn đối chiếu ${fld.base.toUpperCase()}${info.declared ? ' (theo file)' : ' (theo đa số)'}`;
  emit({ kind: 'status', text: 'Đang trích khung hình…' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-'));
  await run(['-y', '-i', file, '-map', '0:v:0', '-an', '-vf', `yadif=deint=interlaced,fps=1/${step},scale=960:-2`, '-q:v', '3', path.join(dir, 'f%06d.jpg')]);
  const frames = fs.readdirSync(dir).filter(n => n.endsWith('.jpg')).sort();
  emit({ kind: 'status', text: 'Đang nạp mô hình AI…' });
  const E = await loadEngines(t => emit({ kind: 'status', text: t })), refs = refParts(opt.names || '');
  const last = {}; let done = 0, failed = 0;
  for (let i = 0; i < frames.length && !isStopped(); i++) {
    const t = i * step, fp = path.join(dir, frames[i]);
    try {
      const jpg = fs.readFileSync(fp), img = jpeg.decode(jpg, { useTArray: true, formatAsRGBA: true }); img.jpg = jpg;
      for (const q of await frameIssues(E, img, refs)) {
        const key = q.type + '|' + q.desc;
        if (last[key] !== undefined && t - last[key] <= step * 2) { last[key] = t; continue; }
        last[key] = t; const it = { ...q, t, thumb: 'data:image/jpeg;base64,' + jpg.toString('base64') }; issues.push(it); emit({ kind: 'issue', issue: it });
      }
      done++;
    } catch (e) { failed++; }
    emit({ kind: 'progress', value: .3 + .7 * (i + 1) / frames.length }); emit({ kind: 'status', text: `Đang phân tích khung ${i + 1}/${frames.length} (${tc(t)})` });
  }
  await E.ocr.terminate(); fs.rmSync(dir, { recursive: true, force: true });
  issues.sort((a, b) => a.t - b.t);
  return { file, duration: info.duration, issues, fieldNote, coverage: `${done}/${frames.length} khung hình (mỗi ${step} giây)${failed ? `, ${failed} khung lỗi` : ''}${isStopped() ? ', ĐÃ DỪNG GIỮA CHỪNG' : ''}` };
}

/* ---------- Báo cáo HTM ---------- */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function reportHTML(r, states = {}) {
  const rows = r.issues.map((i, n) => `<tr><td>${tc(i.t)}</td><td>${i.thumb ? `<img src="${i.thumb}" width="220">` : ''}</td><td>${esc(LABEL[i.type])}</td><td>${esc(i.level)}</td><td>${esc(i.desc)}<br><i>${esc(i.fix)}</i></td><td>${{ ok: 'Xác nhận lỗi', skip: 'Bỏ qua' }[states[n]] || 'Chưa duyệt'}</td></tr>`).join('');
  return `<!doctype html><html lang="vi"><meta charset="utf-8"><title>Báo cáo kiểm duyệt</title><style>body{font-family:Segoe UI,Arial,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px;vertical-align:top}th{background:#eee}</style><h1>Báo cáo kiểm duyệt</h1><p>Video: <b>${esc(path.basename(r.file))}</b><br>Lập lúc: ${new Date().toLocaleString('vi-VN')}<br>Phạm vi quét: ${esc(r.coverage)}<br>Lệch field: ${esc(r.fieldNote)}<br>Số cảnh báo: ${r.issues.length}<br><small>Không kiểm tra âm thanh. Chưa có mô hình nhận diện bạo lực. Kết quả là gợi ý, người duyệt quyết định cuối cùng.</small></p><table><tr><th>Thời điểm</th><th>Hình</th><th>Loại</th><th>Mức</th><th>Mô tả / đề xuất</th><th>Kết luận</th></tr>${rows || '<tr><td colspan=6>Không phát hiện vấn đề.</td></tr>'}</table></html>`;
}
module.exports = { analyze, reportHTML, LABEL, tc };

if (require.main === module) { // thử nhanh: node core.js video.mp4
  analyze(process.argv[2], { step: +process.argv[3] || 3, names: process.argv[4] || '' }, e => { if (e.kind === 'issue') console.log(tc(e.issue.t), e.issue.type, e.issue.desc); else if (e.kind === 'status') process.stdout.write('\r' + e.text + '   '); }, () => false)
    .then(r => { fs.writeFileSync('/tmp/test-report.htm', reportHTML(r)); console.log('\n', r.coverage, '|', r.fieldNote, '| issues', r.issues.length); process.exit(0); }).catch(e => { console.error('LỖI', e); process.exit(1); });
}
