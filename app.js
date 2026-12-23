const $ = id => document.getElementById(id);
const KEY = "mantou.v1", HOUR = 3600000;
const LIMITS = { textMs: 8000, stopMs: 5 * 60000, waitMs: 15 * 60000, gapMs: 30 * 60000, coldMs: 6 * HOUR, sitAwakeMs: 10 * 60000 };
const DEFAULTS = { name: "馒头", model: "奥迪 Q3 35 TFSI（2024）", paint: "#f4f3ef", delivery: "", persona: "tsundere", pack: "q3", sound: true, voice: "chirp" };
const PERSONAS = { tsundere: "傲娇", gentle: "温柔", quiet: "话少" };

/* 只保留认识的、类型正确的字段，导入的文件也走这里。 */
function normalize(raw) {
  const pick = (base, from) => Object.fromEntries(Object.entries(base).map(([k, d]) => {
    const v = from && from[k];
    return [k, typeof v === typeof d && (typeof v !== "number" || Number.isFinite(v)) ? v : d];
  }));
  const r = raw && typeof raw === "object" ? raw : {};
  const cfg = pick(DEFAULTS, r.cfg), memory = pick(Core.newMemory(), r.memory);
  if (!PERSONAS[cfg.persona]) cfg.persona = DEFAULTS.persona;
  if (!Voice.STYLES[cfg.voice]) cfg.voice = DEFAULTS.voice;
  if (!/^#[0-9a-f]{6}$/i.test(cfg.paint)) cfg.paint = DEFAULTS.paint;
  memory.lastParkedAt = r.memory && Number.isFinite(r.memory.lastParkedAt) ? r.memory.lastParkedAt : null;
  const trips = (Array.isArray(r.trips) ? r.trips : []).filter(t => t && Number.isFinite(t.start) && Number.isFinite(t.end))
    .map(t => pick({ start: 0, end: 0, min: 0, km: 0, harsh: 0, gapSec: 0, wakeLine: "", endLine: "" }, t));
  const a = r.active, active = a && a.t && Number.isFinite(a.t.sec) && Number.isFinite(a.last) && a.t.m ? a : null;
  if (active && active.t.moodAt === null) active.t.moodAt = -Infinity;
  return { cfg, memory, trips, active, sit: pick(Sit.newSit(), r.sit) };
}

let store;
try { store = normalize(JSON.parse(localStorage.getItem(KEY))); } catch { store = normalize(null); }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); $("saveError").hidden = true; }
  catch { $("saveError").hidden = false; }
}

let view = "home", sensors = Sensors.create(), watchId = null, wakeLock = null, geoError = "", lockError = "";
let shown = { mood: "calm", text: "", phase: "wake" }, revealUntil = 0, lastSaved = 0, checking = false;

/* —— 声音 —— */
let audio = null, voice = null;
function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return Promise.resolve();
  /* ambient：和车里正在放的音乐混在一起，不打断它。 */
  try { if (navigator.audioSession) navigator.audioSession.type = "ambient"; } catch {}
  audio = audio || new AC();
  return audio.resume().catch(() => {});
}
function speak(sound, force) {
  if (!sound || !audio || audio.state !== "running" || !(store.cfg.sound || force)) return;
  if (voice) voice.disconnect();
  voice = Voice.build(audio, audio.destination, audio.currentTime + 0.05, sound.name, store.cfg.persona, sound.gain, store.cfg.voice);
  Face.hop(performance.now() / 1000);
}

/* —— 手机能力 —— */
function askMotion() {
  const D = window.DeviceMotionEvent;
  if (!D) return Promise.resolve();
  return (typeof D.requestPermission === "function" ? D.requestPermission() : Promise.resolve("granted"))
    .then(() => {}, () => {});
}
addEventListener("devicemotion", e => sensors.onMotion(e.acceleration, e.accelerationIncludingGravity, Date.now()));
function watch() {
  unwatch();
  if (!navigator.geolocation) { geoError = "这台设备没有定位"; return; }
  watchId = navigator.geolocation.watchPosition(p => {
    geoError = "";
    const c = p.coords;
    const m = sensors.onFix({ lat: c.latitude, lon: c.longitude, speed: c.speed, heading: c.heading, accuracy: c.accuracy }, Date.now());
    if (view === "trip" && store.active) store.active.km += m / 1000;
  }, e => { geoError = e.code === 1 ? "没有定位权限" : "暂时收不到定位"; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function unwatch() { if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; } }
async function keepAwake() {
  if (!navigator.wakeLock) { lockError = "不支持屏幕常亮"; return; }
  try {
    if (!wakeLock || wakeLock.released) wakeLock = await navigator.wakeLock.request("screen");
    lockError = "";
    if (view !== "trip" && view !== "sit" && !checking) letSleep();
  } catch { lockError = "屏幕常亮没有生效"; }
}
function letSleep() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }

/* —— 行程 —— */
async function go() {
  stopCheck();
  const sound = unlock(), motion = askMotion();
  await Promise.all([sound, motion]);
  if (view === "trip") return;
  const now = Date.now(), a = store.active, resumed = !!a;
  if (resumed && now - a.last > LIMITS.gapMs) { finish(a.last); return; }
  sensors = Sensors.create();
  if (!resumed) begin(now);
  else { const gap = Math.round((now - a.last) / 1000); a.gapSec += gap; a.t.sec += gap; a.last = now; a.stopAt = 0; }
  view = "trip";
  watch(); keepAwake(); save(); paint();
  if (!resumed) setTimeout(() => speak(store.active && store.active.t.sound), 400);
}
function begin(now) {
  const m = store.memory, month = new Date(now).getMonth() + 1;
  const parked = m.lastParkedAt === null ? 0 : now - m.lastParkedAt;
  const likelyCold = parked >= LIMITS.coldMs && (month >= 11 || month <= 3);
  const t = Core.startTrip(m, store.cfg, now, { likelyCold });
  /* 只顶替普通出发和冷启动的话，周年、记仇等留给它们自己说。 */
  if (["huh", "yawn"].includes(t.sound.name) && Sit.digested(store.sit, now)) {
    t.line = Sit.line(store.cfg.persona, "back", store.sit.total); t.sound = { name: "burp", gain: 1 };
    t.mood = t.wakeMood = "soft"; store.sit = Sit.release(store.sit);
  }
  store.active = { t, start: now, last: now, km: 0, stopAt: 0, gapSec: 0 };
}
function tick(now) {
  const a = store.active;
  if (view !== "trip" || !a) return;
  const gap = now - a.last;
  if (gap > LIMITS.gapMs) { finish(a.last); return; }
  const n = Math.floor(gap / 1000);
  if (n < 1) return;
  const s = sensors.read(now);
  let r;
  if (n > 5) { a.t.sec += n - 1; a.gapSec += n; a.stopAt = 0; }
  for (let i = n > 5 ? n - 1 : 0; i < n; i++) r = Core.step(a.t, now, s.out);
  a.last += n * 1000;
  if (!s.stopped) a.stopAt = 0; else if (!a.stopAt) a.stopAt = now;
  /* 收不到定位时可能判断不出已经开动，所以文字最多显示 8 秒。 */
  const text = r.text && now - a.start < LIMITS.textMs ? r.text : "";
  shown = { mood: r.mood, text, phase: a.t.started ? "drive" : "wake" };
  if (a.stopAt && now - a.stopAt >= (a.t.started ? LIMITS.stopMs : LIMITS.waitMs)) {
    a.t.sec = Math.max(0, a.t.sec - Math.round((now - a.stopAt) / 1000));
    finish(a.stopAt); return;
  }
  if (now - lastSaved > 10000) { lastSaved = now; save(); }
  paintTrip(s, now);
}
function finish(now) {
  const a = store.active;
  if (!a) return;
  a.t.km = a.km; a.t.hasKm = a.km > 0;
  const end = Core.endTrip(a.t, now);
  store.active = null;
  unwatch(); letSleep();
  if (!end.line) {
    view = "home"; shown = { mood: "calm", text: "", phase: "wake" };
    save(); paint(); note("不足 2 分钟，这趟没有记。"); return;
  }
  store.memory = end.memory;
  store.trips.push({ start: a.start, end: now, min: Math.round(a.t.sec / 60), km: Math.round(a.km * 10) / 10,
    harsh: a.t.harsh, gapSec: a.gapSec, wakeLine: a.t.line, endLine: end.line });
  view = "done"; shown = { mood: end.mood, text: end.line, phase: "arrive" };
  save(); paint();
  if (audio) audio.resume().then(() => speak(end.sound), () => {});
}
/* —— 坐一会儿 —— */
let sit = null, byeTimer;
function startSit() {
  stopCheck(); unlock(); clearTimeout(byeTimer);
  if (store.active) finish(store.active.last);
  const now = Date.now(), back = Sit.digested(store.sit, now);
  sit = { startAt: now, touchAt: now, holdAt: 0, ateAt: 0, ate: 0, textAt: now, text: back ? Sit.line(store.cfg.persona, "back", store.sit.total) : "" };
  if (back) store.sit = Sit.release(store.sit);
  store.sit.count++;
  view = "sit"; save(); paint(); keepAwake();
  if (back) setTimeout(() => speak({ name: "burp", gain: 0.7 }), 500);
}
function hold(e) {
  if (view !== "sit" || !e.isPrimary) return;
  e.preventDefault(); unlock();
  $("lcd").setPointerCapture(e.pointerId);
  Object.assign(sit, { holdAt: Date.now(), touchAt: Date.now(), text: "" });
}
function letGo(e) {
  if (view !== "sit" || !sit.holdAt || !e.isPrimary) return;
  const now = Date.now(), long = now - sit.holdAt >= Sit.RULES.holdMs;
  sit.holdAt = 0; sit.touchAt = now;
  if (!long) { Face.hop(performance.now() / 1000); return; }
  sit.ateAt = now; sit.ate++;
  store.sit = Sit.swallow(store.sit, now);
  $("sitHint").hidden = true;
  save(); speak({ name: "gulp", gain: 0.7 });
}
function leave() {
  const text = Sit.line(store.cfg.persona, sit.ate ? "held" : "quiet", store.sit.count);
  view = "bye"; letSleep(); unlock().then(() => speak({ name: "soft", gain: 0.7 }));
  Object.assign(sit, { holdAt: 0, ateAt: 0, text, textAt: Date.now() });
  paint();
  byeTimer = setTimeout(home, Sit.RULES.lineMs);
}
function home() { view = "home"; shown = { mood: "calm", text: "", phase: "wake" }; paint(); }

/* —— 界面 —— */
let noteTimer;
function note(text) { $("note").textContent = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $("note").textContent = ""; }, 6000); }
function rows(el, list) {
  el.replaceChildren(...list.flatMap(([k, v]) => [
    Object.assign(document.createElement("dt"), { textContent: k }), Object.assign(document.createElement("dd"), { textContent: v })]));
}
function paint() {
  document.body.dataset.view = view;
  document.body.classList.remove("moving");
  const { cfg, memory: m, active } = store;
  document.title = cfg.name || "馒头";
  $("title").textContent = cfg.name || "馒头";
  $("sub").textContent = cfg.model ? `住在${cfg.model}里` : "";
  $("go").textContent = active ? "继续这趟" : "出发";
  $("drop").hidden = !active;
  if (view === "sit") $("sitHint").hidden = store.sit.total > 2;
  rows($("mem"), [["一起出发", `${m.trips} 次`], ["总路程", `${Math.round(m.totalKm)} 公里`], ["最长旅程", `${Math.round(m.longestKm)} 公里`],
    ["深夜到达", `${m.lateNights} 次`], ["正在记仇", m.grudge ? "是" : "没有"],
    ["一起坐过", `${store.sit.count} 次`], ["替你咽下", `${store.sit.total} 件`]]);
  for (const b of document.querySelectorAll("[data-set]")) b.setAttribute("aria-pressed", String(cfg[b.dataset.set] === b.dataset.value));
  $("pack").checked = !!cfg.pack; $("sound").checked = cfg.sound;
}
function paintTrip(s, now) {
  document.body.classList.toggle("moving", s.out.moving && now > revealUntil);
  const bits = [s.gps ? "定位正常" : geoError || "等待定位"];
  if (!s.motion) bits.push("没有运动传感器");
  if (lockError) bits.push(lockError);
  $("tripStatus").textContent = bits.join(" · ");
}

/* —— 停车自检 —— */
async function check() {
  checking = true; sensors = Sensors.create(); $("checkBox").hidden = false;
  const motion = askMotion();
  await unlock(); await motion;
  if (!checking) return;
  watch(); keepAwake(); speak({ name: "happy", gain: 1 }, true); paintCheck();
}
function stopCheck() { if (checking) { checking = false; $("checkBox").hidden = true; unwatch(); letSleep(); } }
function paintCheck() {
  if (!checking) return;
  const s = sensors.read(Date.now());
  rows($("checks"), [
    ["定位", s.gps ? `正常，误差约 ${Math.round(s.accuracy)} 米` : geoError || "等待中，请到室外"],
    ["运动传感器", s.motion ? "正常" : "没有数据"],
    ["屏幕常亮", lockError || (wakeLock ? "已请求" : "等待中")],
    ["声音", audio && audio.state === "running" ? "已播放，没听到请看下方说明" : "没有启动"]
  ]);
}

/* —— 数据 —— */
async function exportData() {
  const name = `mantou-${new Date().toLocaleDateString("sv")}.json`;
  const file = new File([JSON.stringify({ app: "mantou", ...store, active: null }, null, 2)], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function importData(file) {
  let raw;
  try { raw = JSON.parse(await file.text()); } catch {}
  if (!raw || raw.app !== "mantou") { note("这不是馒头导出的文件。"); return; }
  const next = normalize({ ...raw, active: null });
  if (!confirm(`用这份备份（${next.trips.length} 趟）替换手机里现在的 ${store.trips.length} 趟？`)) return;
  store = next; save(); fillForm(); paint(); note("已恢复。");
}

function fillForm() { for (const k of ["name", "model", "paint", "delivery"]) $(k).value = store.cfg[k]; }
function set(patch) { Object.assign(store.cfg, patch); save(); paint(); }
function choices(id, key, options, after) {
  for (const [value, label] of Object.entries(options)) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label, onclick: () => { set({ [key]: value }); if (after) after(); } });
    b.dataset.set = key; b.dataset.value = value; $(id).append(b);
  }
}
const sample = () => unlock().then(() => speak({ name: "happy", gain: 1 }, true));
choices("persona", "persona", PERSONAS, sample);
choices("styles", "voice", Voice.STYLES, sample);
for (const b of document.querySelectorAll(".sit")) b.onclick = startSit;
$("leave").onclick = leave;
$("lcd").addEventListener("pointerdown", hold);
$("lcd").addEventListener("pointerup", letGo);
$("lcd").addEventListener("pointercancel", () => { if (sit) sit.holdAt = 0; });
$("lcd").addEventListener("contextmenu", e => { if (view === "sit") e.preventDefault(); });
/* iOS 长按会弹出放大镜，只能在 touchstart 里拦。 */
$("lcd").addEventListener("touchstart", e => { if (view === "sit") e.preventDefault(); }, { passive: false });
for (const k of ["name", "model", "paint", "delivery"]) $(k).oninput = e => set({ [k]: e.target.value });
$("pack").onchange = e => set({ pack: e.target.checked ? "q3" : "" });
$("sound").onchange = e => set({ sound: e.target.checked });
$("go").onclick = go;
$("drop").onclick = () => finish(store.active.last);
$("end").onclick = () => { unlock(); finish(Date.now()); };
$("skip").onclick = home;
$("check").onclick = () => checking ? stopCheck() : check();
$("export").onclick = exportData;
$("import").onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ""; };
$("wipe").onclick = () => {
  if (!confirm("清空所有记录和设置？无法恢复，建议先导出。")) return;
  store = normalize(null); save(); fillForm(); paint();
};
$("lcd").onclick = () => { if (view === "trip") { revealUntil = Date.now() + 6000; document.body.classList.remove("moving"); } };
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (view === "trip") save(); if (sit) sit.holdAt = 0; stopCheck(); return; }
  if (view === "sit") { if (Date.now() - sit.startAt < LIMITS.sitAwakeMs) keepAwake(); if (audio) audio.resume().catch(() => {}); }
  if (view === "trip") { tick(Date.now()); if (view === "trip") { watch(); keepAwake(); if (audio) audio.resume().catch(() => {}); } }
});

const ios = /iPhone|iPad/.test(navigator.userAgent), standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
$("install").hidden = !ios || standalone;
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

fillForm();
if (store.active && Date.now() - store.active.last > LIMITS.gapMs) finish(store.active.last); else paint();
setInterval(() => {
  tick(Date.now()); paintCheck();
  /* 10 分钟后不再拦着熄屏。 */
  if (view === "sit" && Date.now() - sit.startAt > LIMITS.sitAwakeMs) letSleep();
}, 1000);
let prev = performance.now();
requestAnimationFrame(function loop(now) {
  if (view === "sit" || view === "bye") shown = Sit.look(store.sit, sit, Date.now());
  Face.draw({ ...shown, now: Date.now() }, now / 1000, store.cfg, Math.min(0.1, Math.max(0, (now - prev) / 1000)));
  prev = now; requestAnimationFrame(loop);
});
