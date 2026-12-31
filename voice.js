/* 목소리 진단: 운전용 페이지와 아티팩트가 같이 쓰는 파일.
   녹음과 분석은 모두 이 기기 안에서 하고, 소리를 밖으로 보내지 않는다. */
window.VoiceLab = (() => {
const NN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'], KN = ['도','도#','레','레#','미','파','파#','솔','솔#','라','라#','시'];
const nName = m => { m = Math.round(m); return NN[(m % 12 + 12) % 12] + (Math.floor(m / 12) - 1) };
const kName = m => { m = Math.round(m); return (Math.floor(m / 12) - 3) + '옥 ' + KN[(m % 12 + 12) % 12] };
const toMidi = f => 69 + 12 * Math.log2(f / 440);
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.round((s.length - 1) * p)] };
const cl = v => Math.max(0, Math.min(100, Math.round(v)));
const std = a => { const u = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - u) ** 2, 0) / a.length) };

/* ---------- 음 높이 (YIN) ---------- */
function yin(x, sr, floor) {
  let e = 0; for (const v of x) e += v * v; const rms = Math.sqrt(e / x.length);
  if (rms < floor) return null;
  const maxT = Math.min(Math.floor(sr / 65), x.length >> 1), minT = Math.max(2, Math.floor(sr / 1100)), W = x.length - maxT, d = new Float32Array(maxT + 1);
  for (let t = 1; t <= maxT; t++) { let s = 0; for (let j = 0; j < W; j++) { const v = x[j] - x[j + t]; s += v * v } d[t] = s }
  let run = 0; d[0] = 1; for (let t = 1; t <= maxT; t++) { run += d[t]; d[t] = run ? d[t] * t / run : 1 }
  let tau = -1;
  for (let t = minT; t <= maxT; t++) if (d[t] < .15) { while (t < maxT && d[t + 1] < d[t]) t++; tau = t; break }
  if (tau < 0) { let mi = 1; for (let t = minT; t <= maxT; t++) if (d[t] < mi) { mi = d[t]; tau = t } if (mi > .3) return null }
  const a = d[tau - 1], b = d[tau], c = d[tau + 1] ?? b, den = a - 2 * b + c, f = sr / (den ? tau + (a - c) / (2 * den) : tau);
  return f > 60 && f < 1200 ? { m: toMidi(f), ap: b } : null;
}
function shrink(x, k) { if (k < 2) return x; const y = new Float32Array(Math.floor(x.length / k)); for (let i = 0; i < y.length; i++) { let s = 0; for (let j = 0; j < k; j++) s += x[i * k + j]; y[i] = s / k } return y }

/* ---------- 음색 (FFT) ---------- */
const FN = 2048, HANN = new Float32Array(FN).map((_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (FN - 1)));
function bands(x, sr) {
  const n = FN, re = new Float32Array(n), im = new Float32Array(n); for (let i = 0; i < n; i++) re[i] = x[i] * HANN[i];
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) [re[i], re[j]] = [re[j], re[i]] }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr } } }
  const E = [0, 0, 0, 0], edge = [80, 500, 2000, 4000, 8000];
  for (let k = 1; k < n / 2; k++) { const f = k * sr / n; if (f < 80 || f >= 8000) continue; const p = re[k] ** 2 + im[k] ** 2; for (let b = 0; b < 4; b++) if (f < edge[b + 1]) { E[b] += p; break } }
  return E;
}

/* ---------- 20ms마다 음 높이·크기·음색 ---------- */
const HOP = .02;
async function frames(part, prog) {
  if (!part) return [];
  const { data, sr } = part, k = Math.max(1, Math.floor(sr / 16000)), y = shrink(data, k), s2 = sr / k, N = 1024, hop = s2 * HOP, F = [], R = [];
  for (let i = 0; i + N < y.length; i += hop) { let e = 0; const a = Math.floor(i); for (let j = a; j < a + N; j++) e += y[j] * y[j]; R.push(Math.sqrt(e / N)) }
  if (!R.length) return [];
  const floor = Math.max(.0015, pct(R, .95) * .08);
  for (let i = 0; i < R.length; i++) {
    const a = Math.floor(i * hop), r = yin(y.subarray(a, a + N), s2, floor), b = a * k;
    F.push({ t: i * HOP, m: r ? r.m : null, ap: r ? r.ap : 1, db: 20 * Math.log10(R[i] + 1e-9), E: r && i % 2 === 0 && b + FN <= data.length ? bands(data.subarray(b, b + FN), sr) : null });
    if (i % 100 === 0) { prog?.(i / R.length); await new Promise(r => setTimeout(r)) }
  }
  // 한 옥타브씩 잘못 튄 점 지우기
  const M = F.map(f => f.m);
  F.forEach((f, i) => { if (f.m == null) return; const near = M.slice(Math.max(0, i - 6), i + 7).filter(v => v != null); if (near.length < 4 || Math.abs(f.m - med(near)) > 9) f.m = null });
  return F;
}
const steadyOnly = F => F.filter((f, i) => { if (f.m == null || f.ap > .2 || i < 2) return false; const w = F.slice(i - 2, i + 3).map(x => x.m); return w.length === 5 && w.every(v => v != null) && Math.max(...w) - Math.min(...w) < .8 });

function tone(F) {
  const f = F.filter(x => x.E && x.m != null); if (f.length < 10) return null;
  const tot = x => x.E[0] + x.E[1] + x.E[2] + x.E[3] + 1e-12;
  return { bright: cl((med(f.map(x => 10 * Math.log10((x.E[2] + 1e-12) / (x.E[0] + x.E[1] + 1e-12)))) + 35) / 30 * 100), depth: cl((med(f.map(x => x.E[0] / tot(x))) - .35) / .55 * 100), airy: cl((med(f.map(x => x.ap)) - .02) / .25 * 100) };
}

/* 진성 → 가성: 음이 갑자기 튀거나 숨이 확 섞이는 곳 */
function findBreak(F, bins) {
  let best = null;
  for (let i = 6; i < F.length - 6; i++) {
    const a = F.slice(i - 6, i - 1).map(f => f.m), b = F.slice(i + 1, i + 6).map(f => f.m); if ([...a, ...b].some(v => v == null)) continue;
    const j = Math.abs(med(b) - med(a)), flat = Math.max(...a) - Math.min(...a) < 1.2 && Math.max(...b) - Math.min(...b) < 1.2;
    if (flat && j >= 3 && j < 9 && (!best || j > best.j)) best = { j, m: Math.min(med(a), med(b)) };
  }
  if (best) return Math.round(best.m);
  const ks = [...bins.keys()].sort((a, b) => a - b); let d = .08, at = null;
  for (let i = 3; i < ks.length - 3; i++) { const av = z => z.reduce((s, k) => s + med(bins.get(k).map(f => f.ap)), 0) / z.length, x = av(ks.slice(i, i + 3)) - av(ks.slice(i - 3, i)); if (x > d) { d = x; at = ks[i] } }
  return at;
}

function holdOf(F) {
  let best = [], cur = [], gap = 0;
  for (const f of F) { if (f.m != null) { cur.push(f); gap = 0 } else if (++gap > 6) { if (cur.length > best.length) best = cur; cur = [] } }
  if (cur.length > best.length) best = cur;
  if (best.length < 75) return null;
  const sec = best[best.length - 1].t - best[0].t, core = best.slice(10, -8).map(f => f.m), n = core.length;
  const avg = (i, w) => { const s = core.slice(Math.max(0, i - w), i + w + 1); return s.reduce((a, b) => a + b, 0) / s.length };
  const slow = core.map((_, i) => avg(i, 12)), fast = core.map((v, i) => (v - slow[i]) * 100).slice(12, -12), z = Math.floor(n * .2);
  const drift = Math.round((med(core.slice(-z)) - med(core.slice(0, z))) * 100), wob = Math.round(std(slow.map((v, i) => v - drift / 100 * i / (n * .8)).slice(12, -12)) * 100);
  let vr = 0, vc = 0; const p0 = fast.reduce((s, v) => s + v * v, 0) || 1, dev = std(fast);
  if (dev > 10) { let top = .4; for (let L = 6; L <= 13; L++) { let s = 0; for (let i = L; i < fast.length; i++) s += fast[i] * fast[i - L]; const c = s / p0 * fast.length / (fast.length - L); if (c > top) { top = c; vr = Math.round(10 / (L * HOP)) / 10; vc = Math.round(dev * 1.41) } } }
  return { sec: Math.round(sec * 10) / 10, drift, wob, vr, vc };
}

/* ---------- 전체 분석 ---------- */
async function analyze(parts, prog) {
  const keys = ['glide', 'hold', 'song'].filter(k => parts[k]), F = {};
  for (let i = 0; i < keys.length; i++) F[keys[i]] = await frames(parts[keys[i]], p => prog?.((i + p) / keys.length));
  const all = [...(F.glide || []), ...(F.song || [])], st = [...steadyOnly(F.glide || []), ...steadyOnly(F.song || []), ...steadyOnly(F.hold || [])];
  if (st.length < 60) return null;
  const bins = new Map(); st.forEach(f => { const k = Math.round(f.m); (bins.get(k) || bins.set(k, []).get(k)).push(f) });
  for (const [k, v] of bins) if (v.length < 5) bins.delete(k);
  const ks = [...bins.keys()].sort((a, b) => a - b); if (!ks.length) return null;
  const low = ks[0], high = ks[ks.length - 1], db0 = med(st.map(f => f.db));
  let run = null, bestRun = null;
  for (const k of ks) { const v = bins.get(k); if (med(v.map(f => f.ap)) > .12 || med(v.map(f => f.db)) < db0 - 12) continue; run = run && k - run[1] <= 2 ? [run[0], k] : [k, k]; if (!bestRun || run[1] - run[0] > bestRun[1] - bestRun[0]) bestRun = run }
  let c = bestRun && [bestRun[0] + (bestRun[0] === low ? 2 : 0), bestRun[1] - (bestRun[1] === high ? 3 : 0)];
  if (!c || c[1] - c[0] < 5) { const ms = st.map(f => f.m); c = [Math.round(pct(ms, .15)), Math.round(pct(ms, .85))] }
  const v = all.filter(f => f.m != null), mid = med(v.map(f => f.m)), sing = (F.song || []).filter(f => f.m != null), T = sing.length > 60 ? sing : v;
  return { at: Date.now(), low, high, cLow: c[0], cHigh: c[1], brk: F.glide && !parts.single ? findBreak(F.glide, bins) : null, hold: F.hold ? holdOf(F.hold) : null, tone: tone(T), toneHigh: tone(v.filter(f => f.m > mid + 2)) };
}

/* ---------- 결과를 링크로 넘기기: 숫자와 - 만 쓴다 ---------- */
function toCode(r) {
  const h = r.hold, t = r.tone, g = r.toneHigh, x = v => v == null ? 'x' : Math.round(v);
  return 'v1-' + [r.low, r.high, r.cLow, r.cHigh, r.brk, h && h.sec * 10, h && h.drift + 1000, h && h.wob, h && h.vr * 10, h && h.vc, t?.bright, t?.depth, t?.airy, g?.bright, g?.depth, g?.airy].map(x).join('-');
}
function fromCode(s) {
  const q = String(s || '').match(/v1((?:-(?:\d{1,4}|x)){16})(?![\w-])/); if (!q) return null;
  const a = q[1].slice(1).split('-').map(v => v === 'x' ? null : +v), n = v => v != null && v >= 30 && v <= 100;
  if (!a.slice(0, 4).every(n) || a[0] > a[1] || a[2] > a[3]) return null;
  const T = i => a[i] == null ? null : { bright: cl(a[i]), depth: cl(a[i + 1]), airy: cl(a[i + 2]) };
  return { at: Date.now(), low: a[0], high: a[1], cLow: a[2], cHigh: a[3], brk: n(a[4]) ? a[4] : null, hold: a[5] == null ? null : { sec: a[5] / 10, drift: a[6] - 1000, wob: a[7], vr: a[8] / 10, vc: a[9] }, tone: T(10), toneHigh: T(13) };
}

/* ---------- 말로 풀기 ---------- */
function rows(r) {
  const o = [['편한 음역', `${kName(r.cLow)} ~ ${kName(r.cHigh)}`, `${nName(r.cLow)}–${nName(r.cHigh)}. 이 안에서 노는 노래가 가장 듣기 좋게 나와요.`],
    ['낼 수 있는 음', `${kName(r.low)} ~ ${kName(r.high)}`, `${nName(r.low)}–${nName(r.high)}`]];
  if (r.brk) o.push(['소리가 바뀌는 곳', kName(r.brk) + ' 근처', '진성에서 가성으로 넘어가는 자리로 보여요 (추정).']);
  const h = r.hold;
  if (h) {
    o.push(['길게 끌기', h.sec + '초', h.sec >= 12 ? '호흡이 넉넉해요.' : h.sec >= 7 ? '보통 노래 한 소절은 충분해요.' : '긴 소절에서는 숨이 모자랄 수 있어요.']);
    o.push(['음 흔들림', h.wob <= 15 ? '곧아요' : h.wob <= 35 ? '조금 흔들려요' : '많이 흔들려요', h.drift <= -30 ? '끝으로 갈수록 음이 처져요.' : h.drift >= 30 ? '끝으로 갈수록 음이 올라가요.' : '처음과 끝의 음이 잘 맞아요.']);
    o.push(['비브라토', h.vr ? '있어요' : '거의 없어요', h.vr ? `1초에 ${h.vr}번쯤 떨려요. ${h.vr < 4.8 ? '조금 느린 편이에요.' : h.vr > 7 ? '조금 빠른 편이에요.' : '듣기 편한 빠르기예요.'}` : '담백하게 들려요.']);
  }
  const t = r.tone, g = r.toneHigh;
  if (t) {
    o.push(['음색', t.bright >= 60 ? '밝고 또렷한 쪽' : t.bright <= 35 ? '어둡고 부드러운 쪽' : '중간', t.airy >= 45 ? '숨이 많이 섞인 소리예요.' : t.airy <= 15 ? '숨이 거의 안 새는 꽉 찬 소리예요.' : '숨이 적당히 섞여 있어요.']);
    if (g && g.airy - t.airy > 20) o.push(['높은 음에서', '숨이 늘어요', '가성 쪽으로 넘어가는 것으로 보여요.']);
  }
  return o;
}
function change(a, b) {
  const o = [], d = (v, u, t) => { if (v) o.push(`${t} ${v > 0 ? '+' : ''}${v}${u}`) };
  d(b.high - a.high, '반음', '최고음'); d(b.low - a.low, '반음', '최저음'); if (a.hold && b.hold) d(Math.round((b.hold.sec - a.hold.sec) * 10) / 10, '초', '길게 끌기');
  return o.length ? '지난번과 비교: ' + o.join(', ') : '지난번과 거의 같아요.';
}

/* ---------- 저장 ---------- */
const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) { } } };
const hist = () => { const h = ls.get('voice.hist'); return Array.isArray(h) ? h : [] };
const last = () => hist()[0] || null;
let dbp = null;
const db = () => dbp || (dbp = new Promise((ok, no) => { const r = indexedDB.open('voicelab', 1); r.onupgradeneeded = () => r.result.createObjectStore('rec'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) }));
async function idb(mode, f) { try { const s = (await db()).transaction('rec', mode).objectStore('rec'); return await new Promise((ok, no) => { const q = f(s); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error) }) } catch (e) { return null } }
async function keep(r, blob) {
  const h = [r, ...hist()], gone = h.splice(6); ls.set('voice.hist', h);
  if (blob) await idb('readwrite', s => s.put(blob, r.at)); for (const g of gone) await idb('readwrite', s => s.delete(g.at));
}

/* ---------- 녹음 ---------- */
const AC = window.AudioContext || window.webkitAudioContext;
async function decode(blob) {
  const ac = new AC();
  try { const raw = await blob.arrayBuffer(), b = await new Promise((ok, no) => { const p = ac.decodeAudioData(raw, ok, no); p?.then?.(ok, no) }), n = b.numberOfChannels, data = new Float32Array(b.length);
    for (let c = 0; c < n; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) data[i] += d[i] / n } return { data, sr: b.sampleRate } }
  finally { ac.close().catch(() => { }) }
}
const STEPS = [
  { k: 'glide', t: '낮은 소리에서 높은 소리까지', d: '“아~” 하고 가장 낮은 소리에서 시작해, 천천히 가장 높은 소리까지 올라가세요.', max: 25, quiet: 2.5, min: 3 },
  { k: 'hold', t: '한 음을 길게', d: '편한 높이로 “아~” 하고 숨이 다할 때까지 끌어 주세요.', max: 30, quiet: 1.5, min: 1.5 },
  { k: 'song', t: '노래 한 소절', d: '좋아하는 노래 한 소절을 반주 없이 불러 주세요.', max: 25, quiet: 3, min: 4 }];

const CSS = `.vl{--r:var(--red,#e5294d);--l:var(--line,#3a3140);--u:var(--mut,#b3a9b8)}.vl p{margin:6px 0}.vl .mu{color:var(--u);font-size:15px}
.vl button,.vl .go{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:8px 20px;border-radius:14px;border:2px solid currentColor;background:transparent;color:inherit;font:inherit;font-weight:700;text-decoration:none;cursor:pointer;text-align:center}
.vl .hot{background:#e5294d;border-color:#e5294d;color:#fff}.vl .wide{display:flex;width:100%;min-height:64px;font-size:20px;margin:12px 0}
.vl .bt{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0}.vl ol{padding-inline-start:24px;margin:10px 0}.vl li{margin:6px 0}
.vl .now{text-align:center;padding:24px 0}.vl .now h2{font-size:28px;line-height:1.2;margin:4px 0 8px}.vl .now b{display:block;font-size:60px;line-height:1.1;margin:18px 0 0;font-variant-numeric:tabular-nums}
.vl dl{margin:14px 0}.vl dl div{display:grid;grid-template-columns:7.5em minmax(0,1fr);gap:0 12px;padding:10px 0;border-bottom:1px solid var(--l)}.vl dt{color:var(--u);font-size:15px;padding-top:3px}.vl dd{margin:0;font-size:20px;font-weight:700}.vl dd small{display:block;font-size:15px;font-weight:400}
.vl .sc{position:relative;height:20px;border-radius:10px;background:var(--l);margin:18px 0 28px}.vl .sc i{position:absolute;top:0;bottom:0;border-radius:10px;background:#e58a9d}.vl .sc i.c{background:#e5294d}.vl .sc em{position:absolute;top:24px;font-size:13px;font-style:normal;color:var(--u);transform:translateX(-50%)}
.vl audio{width:100%;height:44px}.vl .er{color:var(--er,#ffd60a);font-weight:700}.vl .bar{height:8px;border-radius:4px;background:var(--l);overflow:hidden}.vl .bar i{display:block;height:100%;width:0;background:#e5294d}`;

/* 화면: mount(칸, {after(r) → 결과 아래에 붙일 HTML, wired(칸, r), denied: 마이크가 안 될 때 HTML, done(r)}) */
function mount(box, opt = {}) {
  if (!document.getElementById('vlcss')) { const s = document.createElement('style'); s.id = 'vlcss'; s.textContent = CSS; document.head.append(s) }
  box.classList.add('vl'); let run = 0, stop = null, urls = [];
  const free = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = [] };
  const q = s => box.querySelector(s);
  function home(err) {
    run++; free(); const r = last();
    box.innerHTML = (err ? `<p class="er" role="alert">${err}</p>` : '') + (r ? result(r) : `<p>1분이면 돼요. 조용한 곳에서, 운전 중이 아닐 때 하세요.</p><ol>${STEPS.map(s => `<li><b>${s.t}</b></li>`).join('')}</ol>`) +
      `<button class="${r ? '' : 'hot wide'}" data-a="go">${r ? '다시 진단하기' : '진단 시작'}</button>` +
      `<details class="mu" style="margin-top:14px"><summary style="min-height:44px;cursor:pointer">녹음 파일로 하기</summary><p>반주 없이 목소리만 녹음한 파일이어야 해요.</p><input type="file" accept="audio/*,video/*" aria-label="녹음 파일" style="max-width:100%;font-size:16px"></details>`;
    q('[data-a=go]').onclick = go; q('input[type=file]').onchange = e => { const f = e.target.files[0]; if (f) file(f) };
    if (r) { players(); opt.wired?.(box, r) }
  }
  const X = m => Math.max(0, Math.min(100, (m - 36) / 48 * 100));
  function result(r) {
    const h = hist();
    return `<div class="sc" role="img" aria-label="음역 그림"><i style="left:${X(r.low)}%;width:${X(r.high) - X(r.low)}%"></i><i class="c" style="left:${X(r.cLow)}%;width:${X(r.cHigh) - X(r.cLow)}%"></i>${[48, 60, 72].map(m => `<em style="left:${X(m)}%">${kName(m)}</em>`).join('')}</div>` +
      `<dl>${rows(r).map(([a, b, c]) => `<div><dt>${a}</dt><dd>${b}<small>${c}</small></dd></div>`).join('')}</dl>` + (h[1] ? `<p>${change(h[1], r)}</p>` : '') + '<div data-p></div>' + (opt.after?.(r) || '') +
      '<p class="mu">마이크로 잰 대략값이에요. 두성·비성 같은 울림 자리는 직접 잴 수 없어요.</p>';
  }
  async function players() {
    const el = q('[data-p]'), my = run; for (const [i, r] of hist().slice(0, 2).entries()) { const b = await idb('readonly', s => s.get(r.at)); if (!b || my !== run) continue; const u = URL.createObjectURL(b), p = document.createElement('p'), a = document.createElement('audio'); urls.push(u); a.controls = true; a.src = u; p.append(i ? '지난번 노래' : '이번 노래', a); el.append(p) }
  }
  async function finish(parts, blob, my) {
    box.innerHTML = '<div class="now"><h2>분석 중</h2><div class="bar"><i></i></div></div>';
    let r = null; try { r = await analyze(parts, p => { const i = q('.bar i'); if (i) i.style.width = Math.round(p * 100) + '%' }) } catch (e) { }
    if (my !== run) return; if (!r) return home('목소리가 너무 작거나 짧게 잡혔어요. 폰을 조금 가까이 두고 다시 해 주세요.');
    await keep(r, blob); if (my !== run) return; home(); opt.done?.(r); box.scrollIntoView({ block: 'start' });
  }
  async function file(f) {
    const my = ++run; box.innerHTML = '<div class="now"><h2>파일 읽는 중</h2></div>';
    let d; try { d = await decode(f) } catch (e) { return home('이 파일은 읽을 수 없어요. mp3, m4a, wav 녹음 파일로 해 주세요.') }
    d.data = d.data.subarray(0, d.sr * 90); finish({ song: d, single: true }, f, my);
  }
  async function go() {
    const my = ++run, alive = () => my === run; let stream, ac;
    const no = '이 화면에서는 마이크를 쓸 수 없어요. ' + (opt.denied || '주소창의 자물쇠를 눌러 마이크를 허용해 주세요.');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return home(no);
    box.innerHTML = '<div class="now"><h2>마이크를 허용해 주세요</h2></div>';
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }) } catch (e) { return alive() && home(e?.name === 'NotFoundError' ? '마이크를 찾지 못했어요.' : no) }
    const off = () => { stream.getTracks().forEach(t => t.stop()); ac?.close().catch(() => { }) };
    if (!alive()) return off();
    ac = new AC(); ac.resume(); const an = ac.createAnalyser(); an.fftSize = 2048; ac.createMediaStreamSource(stream).connect(an); const buf = new Float32Array(2048), blobs = {}; const k = Math.max(1, Math.floor(ac.sampleRate / 16000));
    try {
      for (const [i, s] of STEPS.entries()) {
        box.innerHTML = `<div class="now"><p class="mu">${i + 1} / 3</p><h2>${s.t}</h2><p>${s.d}</p><b data-n>3</b><p data-k class="mu">곧 시작해요</p></div><button class="hot wide" data-a="next" disabled>다 했어요</button><button data-a="quit">그만두기</button>`;
        q('[data-a=quit]').onclick = () => home();
        for (let c = 3; c > 0; c--) { q('[data-n]').textContent = c; await new Promise(r => setTimeout(r, 800)); if (!alive()) return }
        const rec = new MediaRecorder(stream), chunks = []; rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data) };
        const ended = new Promise(r => rec.onstop = r); rec.start(); const b = q('[data-a=next]'); b.disabled = false; let next = false; b.onclick = () => next = true;
        const t0 = performance.now(); let voiced = 0, lastV = t0, prev = t0;
        while (alive() && !next) {
          await new Promise(r => setTimeout(r, 60)); if (!alive()) break; const now = performance.now();
          an.getFloatTimeDomainData(buf); const p = yin(shrink(buf, k), ac.sampleRate / k, .003); if (p) { voiced += (now - prev) / 1000; lastV = now } prev = now;
          q('[data-n]').textContent = p ? nName(p.m) : '…'; q('[data-k]').textContent = p ? kName(p.m) : '듣고 있어요';
          if ((now - t0) / 1000 > s.max || voiced >= s.min && (now - lastV) / 1000 > s.quiet) break;
        }
        rec.stop(); await ended; if (!alive()) return; blobs[s.k] = new Blob(chunks, { type: rec.mimeType });
      }
    } catch (e) { return alive() && home('녹음이 끊겼어요. 다시 해 주세요.') } finally { off() }
    const parts = {}; try { for (const k in blobs) parts[k] = await decode(blobs[k]) } catch (e) { return alive() && home('녹음을 읽지 못했어요. 다시 해 주세요.') }
    if (alive()) finish(parts, blobs.song, my);
  }
  home(); return { home, quit() { run++; free() } };
}
return { mount, analyze, toCode, fromCode, last, keep, rows, nName, kName };
})();
