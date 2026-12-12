const NTFY = "https://ntfy.sh";
// ntfy.sh'in herkese açık Web Push anahtarı (https://ntfy.sh/config.js → web_push_public_key)
const VAPID = "BEMjM0sNxh41x0a6Lz3YaqkJ7AUhZefxsOQgw-at69i0fM1CybVBcj7-QQXf4N_tPCgFnOXdRbQ5jrSrr9Yg9Lc";
const APP_URL = location.origin + location.pathname;
const LV_ICON = { 1: "flower", 2: "fire", 3: "pepper" };

/* ---------- durum ----------
   cfg = { code: "fisilti-k7p2qx", pair: "K7P2QX", role: "a"|"b", nameA, nameB, pending, pub }
   a = kodu başlatan, b = kodu giren. a'ya giden mesajlar "<code>-a", b'ye gidenler "<code>-b" konusuna yazılır.
   "<code>-s" sessiz konudur: kimse bildirimle dinlemez (günün sorusu ataması, onarım).
   cfg, anahtar ve olaylar IndexedDB'de (store.js); arka plan betiği de aynılarını okur. */
let cfg = {}, key = null, S = reduce([]), events = [];
const $ = id => document.getElementById(id);
const topic = r => `${cfg.code}-${r}`;
const me = () => cfg.role, them = () => otherRole(cfg.role);
const nameOf = r => (r === "a" ? cfg.nameA : cfg.nameB) || (r === cfg.role ? "Sen" : "Sevgilin");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ico = (id, cls = "i") => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const fmtPair = p => (p ? `${p.slice(0, 3)}-${p.slice(3)}` : "—");
const cleanPair = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
const publish = body => fetch(NTFY, { method: "POST", body: JSON.stringify(body) });
const persist = () => metaSet("cfg", cfg).catch(() => {});
const paired = () => !!(cfg.code && key && !cfg.pending);

/* ---------- Türkçe ekler (isimlere ünlü uyumuyla) ---------- */
const lastVowel = s => { const m = s.toLocaleLowerCase("tr").match(/[aıoueiöü](?=[^aıoueiöü]*$)/); return m ? m[0] : "e"; };
const endsVowel = s => /[aıoueiöü]$/i.test(s.toLocaleLowerCase("tr"));
const back = v => "aıou".includes(v);
const gen = n => { const v = lastVowel(n), suf = { a: "ın", ı: "ın", o: "un", u: "un", e: "in", i: "in", ö: "ün", ü: "ün" }[v]; return `${n}'${endsVowel(n) ? "n" : ""}${suf}`; };
const abl = n => { const hard = /[fstkçşhp]$/i.test(n); return `${n}'${hard ? "t" : "d"}${back(lastVowel(n)) ? "an" : "en"}`; };
const dat = n => `${n}'${endsVowel(n) ? "y" : ""}${back(lastVowel(n)) ? "a" : "e"}`;

/* ---------- ekranlar ---------- */
const SCREENS = ["install", "welcome", "started", "joining", "notify", "settings", "main"];
function show(id) {
  SCREENS.forEach(s => $(s).classList.toggle("hide", s !== id));
  window.scrollTo(0, 0);
  if (id === "main") openMain();
  if (id === "settings") fillSettings();
}
let tab = location.hash === "#c" ? "c" : "q";
function switchTab(t) {
  tab = t;
  $("tab-q").classList.toggle("hide", t !== "q");
  $("tab-c").classList.toggle("hide", t !== "c");
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("is-on", b.dataset.tab === t));
  if (t === "c") markCouponsSeen();
  window.scrollTo(0, 0);
}

/* ---------- kurulum ---------- */
function myNameInput() {
  const n = $("myName").value.trim();
  if (!n) { $("myName").focus(); toast("Önce adını yaz", true); return null; }
  return n;
}
async function startPair() {
  const name = myNameInput(); if (!name) return;
  const pair = rid(6), kp = await newKeyPair();
  await metaSet("priv", kp.priv);
  cfg = { code: "fisilti-" + pair.toLowerCase(), pair, role: "a", nameA: name, nameB: "", pending: true, pub: kp.pub };
  await persist();
  sayHello();
  $("pairCode").textContent = fmtPair(pair);
  show("started");
}
// Başlatan, kodu girene adını ve açık anahtarını bırakır. Mesaj 12 saat durur; açılışta tazelenir.
function sayHello() {
  return publish({ topic: topic("b"), title: cfg.nameA, message: JSON.stringify({ pub: cfg.pub }), tags: ["k_hello"] }).catch(() => {});
}
async function shareCode() {
  const text = `Fısıltı eşleşme kodum: ${fmtPair(cfg.pair)}\nFısıltı'yı ana ekrandan aç, "Kodum var, gir"e bas ve bu kodu yaz.\n${APP_URL}`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast("Kod kopyalandı"); }
  } catch (e) { /* iptal */ }
}
function openJoin() {
  if (!myNameInput()) return;
  $("codeInput").value = ""; $("codeError").classList.add("hide");
  show("joining"); $("codeInput").focus();
}
async function joinPair() {
  const name = $("myName").value.trim();
  const pair = cleanPair($("codeInput").value);
  const err = msg => { $("codeError").textContent = msg; $("codeError").classList.remove("hide"); };
  if (pair.length !== 6) return err("Kod 6 karakter olmalı.");
  const code = "fisilti-" + pair.toLowerCase();
  $("joinGo").disabled = true; $("joinGo").textContent = "Kontrol ediliyor…";
  try {
    const msgs = await poll(`${code}-a,${code}-b`, "all");
    const hello = msgs.filter(x => (x.tags || []).includes("k_hello")).pop();
    if (msgs.some(x => (x.tags || []).includes("k_join"))) return err("Bu kodla zaten eşleşilmiş. Sevgilinden yeni bir kod iste.");
    let pub = null; try { pub = JSON.parse(hello.message).pub; } catch (e) {}
    if (!hello || !pub) return err("Bu kodu bulamadım. Harfleri kontrol et. Sevgilin Fısıltı'yı bir kez açsın, sonra tekrar dene.");
    const kp = await newKeyPair();
    key = await deriveShared(kp.priv, pub);
    await metaSet("key", key);
    cfg = { code, pair, role: "b", nameA: hello.title, nameB: name, pending: false };
    await persist();
    const r = await publish({ topic: `${code}-a`, title: name, message: JSON.stringify({ pub: kp.pub }), tags: ["k_join"] });
    if (!r.ok) throw new Error(r.status);
    afterPair();
  } catch (e) {
    err("İnternete ulaşamadım, tekrar dene.");
  } finally {
    $("joinGo").disabled = false; $("joinGo").textContent = "Eşleş";
  }
}
// İkisi de "Eşleşme başlat"a bastıysa: bekleyen kendi kodundan vazgeçip karşı tarafın kodunu girer.
// Henüz kimse bağlanmadığı için silinecek cevap ya da kupon yoktur.
async function joinInstead() {
  if (cfg.code && !cfg.pending) return;
  const name = cfg.nameA || $("myName").value.trim();
  cfg = {}; key = null;
  await Promise.all(["cfg", "key", "priv"].map(k => metaSet(k, null))).catch(() => {});
  $("myName").value = name;
  if (!name) return show("welcome");
  $("codeInput").value = ""; $("codeError").classList.add("hide");
  show("joining"); $("codeInput").focus();
}
function afterPair() {
  if (pushSupported() && Notification.permission !== "granted") {
    $("notifyText").textContent = `İzin ver ki ${nameOf(them())} cevapladığında ya da sana kupon verdiğinde haber gelsin.`;
    show("notify");
  } else {
    if (pushSupported()) enablePush(true);
    show("main");
  }
}

/* ---------- ayarlar ---------- */
function fillSettings() {
  $("setMe").textContent = nameOf(me());
  $("setThem").textContent = cfg.pending ? "Henüz bağlanmadı" : nameOf(them());
  $("setCode").textContent = fmtPair(cfg.pair);
  $("setPending").classList.toggle("hide", !cfg.pending);
  updPushUI();
}
async function resetPair() {
  if (!confirm("Eşleşme ve bu telefondaki bütün cevaplar ve kuponlar silinsin mi? Geri alınamaz.")) return;
  try {
    const reg = await navigator.serviceWorker?.ready;
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      const s = sub.toJSON();
      await fetch(`${NTFY}/v1/webpush`, { method: "DELETE", body: JSON.stringify({ endpoint: s.endpoint, auth: s.keys.auth }) }).catch(() => {});
    }
  } catch (e) {}
  await eventsClear().catch(() => {});
  await Promise.all(["cfg", "key", "priv"].map(k => metaSet(k, null))).catch(() => {});
  ["outbox", "haveAt", "resent", "seenCp"].forEach(k => localStorage.removeItem(k));
  cfg = {}; key = null; events = []; S = reduce([]);
  $("myName").value = "";
  show("welcome");
}

/* ---------- bildirimler: Web Push, ntfy.sh üzerinden ---------- */
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, c => c.charCodeAt(0)); };
function updPushUI() {
  const btn = $("pushBtn"), txt = $("pushText");
  if (!pushSupported()) { btn.disabled = true; txt.textContent = "Bu cihaz bildirim desteklemiyor."; return; }
  const p = Notification.permission;
  btn.disabled = p === "denied";
  btn.classList.toggle("btn--ghost", p === "granted");
  btn.lastChild.textContent = p === "granted" ? "Bildirimler açık" : "Bildirimleri aç";
  txt.textContent = p === "denied"
    ? "İzin reddedilmiş. iPhone Ayarlar → Bildirimler → Fısıltı'dan izin ver."
    : p === "granted" ? "Cevaplar ve kuponlar bildirimle gelir. Bildirimde içerik görünür, kilit ekranını buna göre ayarla."
    : "Kapalı. Açmak için aşağıdaki tuşa bas.";
}
function updPushHint() {
  $("pushHint").classList.toggle("hide", !(pushSupported() && Notification.permission !== "granted"));
}
async function enablePush(silent = false) {
  if (!pushSupported() || !cfg.code) return false;
  try {
    const perm = silent ? Notification.permission : await Notification.requestPermission();
    if (perm !== "granted") { updPushUI(); updPushHint(); return false; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID) }));
    const s = sub.toJSON();
    const r = await fetch(`${NTFY}/v1/webpush`, { method: "POST", body: JSON.stringify({ endpoint: s.endpoint, auth: s.keys.auth, p256dh: s.keys.p256dh, topics: [topic(me())] }) });
    if (!r.ok) throw new Error("sunucu " + r.status);
    updPushUI(); updPushHint();
    if (!silent) toast("Bildirimler açıldı");
    return true;
  } catch (e) {
    if (!silent) toast("Bildirimler açılamadı: " + e.message, true);
    return false;
  }
}
async function testNotify() {
  if (!key) return toast("Önce eşleşme tamamlanmalı", true);
  try {
    const ev = { id: rid(), t: "test", by: them(), at: Date.now() };
    const r = await publish({ topic: topic(me()), title: "Fısıltı", message: await seal(ev, key), tags: ["k_ev"], click: APP_URL });
    toast(r.ok ? "Test gönderildi, birkaç saniyede gelir" : "Gönderilemedi, tekrar dene", !r.ok);
  } catch (e) { toast("Gönderilemedi, bağlantını kontrol et", true); }
}

/* ---------- olay gönderme ----------
   Her olay önce bu telefona yazılır, sonra şifrelenip gönderilir. Gönderilemezse giden kutusunda bekler. */
const outbox = () => { try { return JSON.parse(localStorage.getItem("outbox") || "[]"); } catch (e) { return []; } };
const setOutbox = ids => localStorage.setItem("outbox", JSON.stringify(ids));
async function emit(fields) {
  const ev = { id: rid(), by: me(), at: Date.now(), ...fields };
  await eventsPut([ev]);
  await refresh();
  await deliver(ev);
  return ev;
}
async function deliver(ev, to) {
  const silent = SILENT.has(ev.t);
  try {
    const r = await publish({ topic: to || (silent ? topic("s") : topic(them())), title: "Fısıltı", message: await seal(ev, key), tags: ["k_ev"], click: APP_URL + (ev.cid ? "#c" : "#q") });
    if (!r.ok) throw new Error(r.status);
    setOutbox(outbox().filter(id => id !== ev.id));
    return true;
  } catch (e) {
    if (!outbox().includes(ev.id)) setOutbox([...outbox(), ev.id]);
    toast("Gönderilemedi, bağlantı gelince yeniden denenecek", true);
    return false;
  }
}
async function flushOutbox() {
  const ids = outbox(); if (!ids.length || !paired()) return;
  for (const id of ids) { const ev = events.find(e => e.id === id); if (ev) await deliver(ev); else setOutbox(outbox().filter(x => x !== id)); }
}

/* ---------- çekme ve onarım ----------
   ntfy.sh 12 saat tutar. Push gelmezse diye açılışta son 12 saat çekilir.
   Ayrıca iki telefon ara ara "elimde şunlar var" listesi bırakır (have); karşı taraf eksiği görürse sessiz konuya yeniden yollar. */
async function poll(topics, since) {
  const r = await fetch(`${NTFY}/${topics}/json?poll=1&since=${since}`, { cache: "no-store" });
  return (await r.text()).trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(x => x.event === "message").sort((a, b) => a.time - b.time);
}
let pulling = false;
async function pull() {
  if (!cfg.code || pulling) return;
  pulling = true;
  try {
    const msgs = await poll(`${topic("a")},${topic("b")},${topic("s")}`, cfg.pending ? "all" : "12h");
    if (cfg.pending) {
      const join = msgs.filter(x => x.topic === topic("a") && (x.tags || []).includes("k_join"))[0];
      if (join) {
        cfg = (await completePair(join)) || cfg;
        key = await metaGet("key");
        if (!cfg.pending) toast(`${cfg.nameB} bağlandı`);
      }
    }
    if (!key) return;
    const evs = [], haves = [];
    for (const m of msgs) {
      const ev = await unseal(m.message, key);
      if (!ev || !ev.id || !ev.t) continue;
      if (ev.t === "have") haves.push(ev); else if (ev.t !== "test") evs.push(ev);
    }
    await eventsPut(evs);
    await refresh();
    await flushOutbox();
    await repair(haves.filter(h => h.by === them()).pop());
    sendHave();
  } catch (e) {
    /* çevrimdışı: yerel hafıza yeter */
  } finally { pulling = false; }
}
const REPAIR_DAYS = 21;
async function repair(have) {
  if (!have) return;
  const has = new Set(have.ids || []);
  let resent = {}; try { resent = JSON.parse(localStorage.getItem("resent") || "{}"); } catch (e) {}
  const missing = events.filter(e => e.by === me() && e.at > have.since && e.at < have.at - 60e3 && !has.has(e.id) && !(resent[e.id] > Date.now() - 6 * 3600e3));
  for (const ev of missing.slice(0, 30)) { if (await deliver(ev, topic("s"))) resent[ev.id] = Date.now(); }
  Object.keys(resent).forEach(id => { if (resent[id] < Date.now() - 864e5 * REPAIR_DAYS) delete resent[id]; });
  localStorage.setItem("resent", JSON.stringify(resent));
}
async function sendHave() {
  if (!paired() || Date.now() - (+localStorage.getItem("haveAt") || 0) < 3 * 3600e3) return;
  const since = Date.now() - 864e5 * REPAIR_DAYS;
  const ids = events.filter(e => e.by === them() && e.at > since).map(e => e.id);
  const ok = await deliver({ id: rid(), t: "have", by: me(), at: Date.now(), since, ids });
  if (ok) localStorage.setItem("haveAt", String(Date.now()));
}

/* ---------- günün sorusu ---------- */
const today = () => dayOf(Date.now());
const effLevel = () => Math.min(S.levels.a, S.levels.b);
function pickQuestion(d) {
  const eff = effLevel(), used = new Set(Object.values(S.q).map(x => x.qid));
  const start = new Date(d + "T00:00:00").getTime();
  // Önce saklanmış sorular (dünden önce yazılmış, seviyesi açık olan), en eskisi
  const custom = Object.values(S.customs).filter(c => !used.has("u:" + c.cid) && c.at < start && c.lv <= eff).sort((a, b) => a.at - b.at)[0];
  if (custom) return "u:" + custom.cid;
  const r = hashStr(cfg.pair + d) % 10;
  const target = eff === 1 ? 1 : eff === 2 ? (r < 6 ? 2 : 1) : (r < 5 ? 3 : r < 8 ? 2 : 1);
  let pool = QUESTIONS.filter(q => q.lv <= eff && !used.has(q.id));
  if (!pool.length) pool = QUESTIONS.filter(q => q.lv <= eff);
  const at = pool.filter(q => q.lv === target);
  const list = at.length ? at : pool;
  return list.slice().sort((x, y) => hashStr(cfg.pair + x.id) - hashStr(cfg.pair + y.id))[0].id;
}
let assigning = "";
async function ensureToday() {
  const d = today();
  if (!paired() || S.q[d] || assigning === d) return;
  assigning = d;
  await emit({ t: "q", day: d, qid: pickQuestion(d) });
}

async function refresh() {
  events = await eventsAll().catch(() => events);
  S = reduce(events);
  if (!$("main").classList.contains("hide")) render();
}

/* ---------- çizim ---------- */
function render() {
  $("pendingNote").classList.toggle("hide", !cfg.pending);
  if (cfg.pending) $("pendingText").textContent = `Eşleşme kodun ${fmtPair(cfg.pair)}. Bunu ona gönder; o da başlattıysa sen onun kodunu gir.`;
  renderQuestion();
  renderScore();
  renderLevel();
  renderDiary();
  renderCoupons();
  updDots();
}

const lvChip = lv => `<span class="chip chip--lv${lv}">${ico(LV_ICON[lv])}${LV_NAMES[lv]}</span>`;
const fmtDay = d => new Date(d + "T12:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long" });
function dur(ms) {
  const m = Math.max(0, Math.ceil(ms / 60e3)), dd = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (dd) return `${dd} gün ${h} sa`;
  if (h) return `${h} sa ${mm} dk`;
  return `${mm} dk`;
}
const midnight = () => { const x = new Date(); x.setHours(24, 0, 0, 0); return x.getTime(); };
const done = (d, r) => !!(S.ans[d]?.[r] || S.pass[d]?.[r]);

function renderQuestion() {
  const d = today(), slot = S.q[d], q = slot ? questionOf(S, slot.qid) : null;
  $("qDate").textContent = fmtDay(d); $("qDate").dataset.day = d;
  $("qLevel").outerHTML = q ? lvChip(q.lv).replace('class="chip', 'id="qLevel" class="chip') : `<span id="qLevel" class="chip hide"></span>`;
  $("qText").textContent = q ? q.text : cfg.pending ? "Sevgilin bağlanınca ilk soru gelecek." : "Soru hazırlanıyor…";
  const from = q && q.by ? (q.by === me() ? "Bu soruyu sen sakladın" : `Bu soruyu ${nameOf(q.by)} sakladı`) : "";
  $("qFrom").innerHTML = from ? `${ico("envelope-simple", "i i--inline")}${esc(from)}` : "";
  $("qFrom").classList.toggle("hide", !from);
  updTimer();
  $("qBody").innerHTML = q ? qBody(d) : "";
}
function updTimer() {
  const d = today(), left = midnight() - Date.now();
  const both = done(d, "a") && done(d, "b"), mine = done(d, me());
  $("qTimer").textContent = !S.q[d] ? "Her gün yeni bir soru" : both ? `Yarın yeni soru · ${dur(left)}` : `Gece yarısı kapanıyor · ${dur(left)}`;
  $("qCard").classList.toggle("is-urgent", !!S.q[d] && !mine && left < 2 * 3600e3);
}

const weekStart = () => { const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return dayOf(x.getTime()); };
const passesThisWeek = () => Object.keys(S.pass).filter(d => d >= weekStart() && S.pass[d][me()]).length;

function qBody(d) {
  const X = nameOf(them());
  if (!done(d, me())) {
    const theyDid = done(d, them()), canPass = passesThisWeek() < 1, theirAtt = !!S.ans[d]?.[them()]?.attach;
    return `<div class="card stack">
      <div class="partner-line">${theyDid
        ? `<span class="wax-seal wax-seal--sm">${ico("lock-simple")}</span><span><b>${esc(X)} cevapladı.</b> Cevabı mühürlü${theirAtt ? ", yanında sana bir de kupon var" : ""}. Sen de yazınca açılır.</span>`
        : `${ico("hourglass-medium", "i i--soft")}<span>${esc(X)} henüz cevaplamadı.</span>`}</div>
      <div class="field">
        <label class="label" for="ansText">Senin cevabın</label>
        <textarea id="ansText" class="input textarea" rows="3" maxlength="600" placeholder="İçinden geldiği gibi…"></textarea>
      </div>
      <div class="field">
        <label class="label" for="guessText">${esc(X)} ne der sence? <span class="t-faint">isteğe bağlı</span></label>
        <textarea id="guessText" class="input textarea" rows="2" maxlength="300" placeholder="Tutarsa ondan bir ödül kuponu kazanırsın"></textarea>
      </div>
      <div class="field">
        <label class="label" for="attText">Cevabına kupon iliştir <span class="t-faint">isteğe bağlı</span></label>
        <input id="attText" class="input" maxlength="80" placeholder="Örn. Bu pazar yatakta kahvaltı">
        <p class="t-faint t-small">Mühür açılınca ${esc(gen(X))} cüzdanına geçer. Cevaplamazsa yanar.</p>
      </div>
      <button class="btn btn--wax" data-act="answer">${ico("seal")}Mühürle ve gönder</button>
      <button class="link" data-act="pass" ${canPass ? "" : "disabled"}>${canPass ? "Pas geç · bu hafta 1 hakkın var" : "Bu haftaki pas hakkını kullandın"}</button>
    </div>`;
  }
  return `<div class="card">${answersHTML(d, true)}</div>`;
}

// Bir günün cevapları. live: bugünse karşı taraf cevaplamadıkça mühürlü kalır.
// Geçmiş günde cevapsız kalan tarafın karşısındaki cevap da hiç açılmaz.
function answersHTML(d, live) {
  const both = done(d, "a") && done(d, "b");
  const block = r => {
    const a = S.ans[d]?.[r], p = S.pass[d]?.[r], mine = r === me();
    if (!a && !p) return mine ? "" : `<div class="answer answer--sealed"><span class="wax-seal">${ico("lock-simple")}</span>
        <div class="stack stack--tight"><b>${esc(gen(nameOf(r)))} cevabı mühürlü</b><span class="t-soft">${live ? "O da cevaplayınca ikisi birden açılır." : "Bu gün cevapsız kaldı."}</span></div></div>`;
    if (!mine && !both) return `<div class="answer answer--sealed"><span class="wax-seal">${ico("lock-simple")}</span>
        <div class="stack stack--tight"><b>${esc(gen(nameOf(r)))} cevabı mühürlü</b><span class="t-soft">${live ? `Sen de yazınca ikisi birden açılır.${a?.attach ? " Yanında sana bir kupon var." : ""}` : "Sen cevaplamadığın için açılmadı."}</span></div></div>`;
    const ac = a?.attach ? S.coupons[`att-${a.id}`] : null;
    const att = ac ? `<div class="attach">${ico("ticket")}<span>${mine ? "Kupon iliştirdin" : "Sana kupon iliştirdi"}: <b>${esc(ac.title)}</b>${ac.status === "lost" ? " · yandı" : ""}</span></div>` : "";
    const guesser = otherRole(r), g = S.ans[d]?.[guesser]?.guess;
    let guess = "";
    if (g && both) {
      const j = S.judge[d]?.[r]?.ok, win = S.coupons[`win-${d}-${guesser}`];
      const label = guesser === me() ? "Senin tahminin" : `${gen(nameOf(guesser))} tahmini`;
      const verdict = j === true ? `<span class="chip chip--ok chip--plain">Bildi</span>${win ? `<span class="t-faint">Ödül: ${esc(win.title)}</span>` : ""}`
        : j === false ? `<span class="chip chip--plain">Bilemedi</span>`
        : mine ? `<div class="btn-row"><button class="btn btn--sm btn--ok" data-act="judge" data-day="${d}" data-ok="1">${ico("check")}Bildi</button><button class="btn btn--sm btn--ghost" data-act="judge" data-day="${d}" data-ok="0">Bilemedi</button></div>
          <span class="t-faint">Bildi dersen ona bir ödül kuponu borçlanırsın.</span>`
        : `<span class="t-faint">${esc(nameOf(r))} henüz bakmadı. Bilirse bir ödül kuponu kazanırsın.</span>`;
      guess = `<div class="guess"><span>${esc(label)}: <q>${esc(g)}</q></span>${verdict}</div>`;
    }
    return `<div class="answer${live && both ? " reveal" : ""}">
      <div class="answer__who"><span>${mine ? "Sen" : esc(nameOf(r))}</span>${a ? "" : `<span class="chip chip--plain">Pas</span>`}</div>
      <p class="answer__text${a ? "" : " answer__text--pass"}">${a ? esc(a.text) : "Bu soruyu pas geçti."}</p>${att}${guess}</div>`;
  };
  return `<div class="answers">${block(me())}${block(them())}</div>`;
}

function renderScore() {
  const pts = r => Object.keys(S.judge).filter(d => S.judge[d][otherRole(r)]?.ok).length;
  const a = pts(me()), b = pts(them());
  $("score").innerHTML = [[me(), a, b], [them(), b, a]].map(([r, n, o]) =>
    `<div class="score__p${n > o ? " is-lead" : ""}"><b>${n}</b><span>${r === me() ? "Sen" : esc(nameOf(r))} · doğru tahmin</span></div>`).join("");
  // Seri: ikinizin de cevapladığı ardışık günler. Her 7 günde ortak kupon.
  const n = streakNow(S), d = today(), todayBoth = !!(S.ans[d]?.a && S.ans[d]?.b);
  const left = STREAK_LEN - (n % STREAK_LEN);
  let text;
  if (!n) text = "Seri yok. Bugün ikiniz de cevaplarsanız başlar.";
  else if (todayBoth && n % STREAK_LEN === 0) text = `<b>${n} gün</b> seri. Ortak kuponunuz cüzdanda!`;
  else if (todayBoth) text = `<b>${n} gün</b> seri · ${left} gün sonra ortak kupon`;
  else text = `<b>${n} gün</b> seri · bugün de ikiniz cevaplarsanız sürer`;
  $("streak").innerHTML = `${ico("fire")}<span>${text}</span>`;
  $("streak").classList.toggle("is-live", n > 0);
}
function renderLevel() {
  const mine = S.levels[me()], theirs = S.levels[them()], eff = effLevel();
  document.querySelectorAll("#levelSeg button").forEach(b => b.setAttribute("aria-checked", String(+b.dataset.lv === mine)));
  $("levelText").textContent = mine === theirs
    ? `İkiniz de ${LV_NAMES[eff]} seçtiniz. Sorular bu seviyeye kadar gelir.`
    : `Sen ${LV_NAMES[mine]}, ${nameOf(them())} ${LV_NAMES[theirs]} seçti. Sorular ikinizin ortak seviyesine kadar gelir: ${LV_NAMES[eff]}.`;
}
function renderDiary() {
  const days = Object.keys(S.q).filter(d => d < today()).sort().reverse().slice(0, 90);
  $("diary").innerHTML = days.length ? days.map(d => {
    const q = questionOf(S, S.q[d].qid), both = done(d, "a") && done(d, "b");
    const tag = both ? `<span class="chip chip--ok chip--plain">Açıldı</span>` : `<span class="chip chip--wax chip--plain">Mühürlü kaldı</span>`;
    return `<details class="page"><summary><span class="page__date">${esc(fmtDay(d))}${tag}</span>
      <span class="page__q">${esc(q ? q.text : "Soru bulunamadı")}</span></summary>${answersHTML(d, false)}</details>`;
  }).join("") : `<p class="empty">Defter yeni açıldı. Her günün sorusu ve cevaplarınız burada birikecek.</p>`;
}

/* ---------- kuponlar ---------- */
let cpView = "mine";
const expired = c => c.status === "active" && c.expires && Date.now() > c.expires;
const sealed = c => c.status === "active" && c.sealUntil && Date.now() < c.sealUntil;
const RANK = { requested: 0, countered: 0, accepted: 0, active: 1, waiting: 1, lost: 2, done: 3 };
const mineCp = c => c.holder === me() || c.holder === "both";
const rank = c => (expired(c) ? 2 : RANK[c.status]);
const fmtWhen = ms => new Date(ms).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const fmtDate = ms => new Date(ms).toLocaleDateString("tr-TR", { day: "numeric", month: "long" });

function renderCoupons() {
  const all = Object.values(S.coupons).sort((a, b) => a.at - b.at);
  all.forEach((c, i) => { c.no = i + 1; });
  // İliştirilen kupon, alıcı cevaplayana kadar onun cüzdanında görünmez; yanarsa hiç görünmez.
  const mine = all.filter(c => mineCp(c) && c.status !== "waiting" && c.status !== "lost"), given = all.filter(c => c.giver === me());
  const open = list => list.filter(c => !["done", "lost", "waiting"].includes(c.status) && !expired(c)).length;
  $("cntMine").textContent = open(mine) || ""; $("cntGiven").textContent = open(given) || "";
  document.querySelectorAll("#cpSeg button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.v === cpView)));
  const list = (cpView === "mine" ? mine : given).sort((a, b) => rank(a) - rank(b) || b.updated - a.updated);
  $("cpList").innerHTML = list.length ? list.map(ticket).join("")
    : `<p class="empty">${cpView === "mine" ? `Cüzdanın boş. ${esc(dat(nameOf(them())))} bir kupon yaz, belki o da yazar.` : "Henüz kupon vermedin."}</p>`;
}
function ticket(c) {
  const holder = mineCp(c), shared = c.holder === "both", X = nameOf(them());
  const ex = expired(c) || c.status === "lost", se = sealed(c), cls = ["ticket", `ticket--lv${c.lv}`, c.status === "done" && "is-done", ex && "is-expired", se && "is-sealed"].filter(Boolean).join(" ");
  const chips = [lvChip(c.lv)];
  if (c.kind === "penalty") chips.push(`<span class="chip chip--wax chip--plain">Ceza</span>`);
  if (c.kind === "pass") chips.push(`<span class="chip chip--wax chip--plain">Pas</span>`);
  if (c.kind === "win") chips.push(`<span class="chip chip--ok chip--plain">Ödül</span>`);
  if (c.kind === "attach") chips.push(`<span class="chip chip--plain">Cevaptan</span>`);
  if (c.kind === "streak") chips.push(`<span class="chip chip--wax chip--plain">${c.run} gün seri</span>`);
  if (c.hidden) chips.push(`<span class="chip chip--plain">${c.status === "active" ? "Gizli" : "Gizliydi"}</span>`);
  const who = shared ? "İkinize" : holder ? esc(abl(X)) : `${esc(X)} için`;
  const masked = c.hidden && holder && c.status === "active";
  const title = masked
    ? `<div class="ticket__title ticket__title--hidden"><span class="redact"></span><span class="redact"></span></div>${c.hint ? `<p class="ticket__note">${ico("eye-slash")}İpucu: ${esc(c.hint)}</p>` : ""}`
    : `<h3 class="ticket__title">${esc(c.title)}</h3>`;
  const notes = [];
  if (se) notes.push(`<p class="ticket__note ticket__note--wax">${ico("lock-simple")}<span>Mühürlü · <b>${dur(c.sealUntil - Date.now())}</b> kaldı</span></p><p class="ticket__note">${ico("clock")}Açılış: ${esc(fmtWhen(c.sealUntil))}</p>`);
  if (c.status === "lost") notes.push(`<p class="ticket__note">${ico("x")}${esc(X)} ${S.pass[c.day]?.[them()] ? "pas geçtiği" : "cevaplamadığı"} için yandı</p>`);
  else if (c.status === "waiting") notes.push(`<p class="ticket__note">${ico("hourglass-medium")}${esc(X)} cevaplayınca cüzdanına geçecek</p>`);
  else if (ex) notes.push(`<p class="ticket__note">${ico("calendar-blank")}Süresi ${esc(fmtDate(c.expires))} günü doldu</p>`);
  else if (c.expires && c.status !== "done") notes.push(`<p class="ticket__note">${ico("calendar-blank")}Son gün ${esc(fmtDate(c.expires))}</p>`);
  if (c.status === "done") notes.push(`<p class="ticket__note">${ico("seal-check")}Yerine getirildi · ${esc(fmtDate(c.doneAt))}</p>`);

  let act = "";
  const btn = (a, label, kind = "", icon = "") => `<button class="btn btn--sm ${kind}" data-act="${a}" data-cid="${esc(c.cid)}">${icon ? ico(icon) : ""}${label}</button>`;
  if (shared) {
    if (c.status === "active") act = `<div class="btn-row">${btn("use", "Kullanalım", "btn--wax", "hand-heart")}</div>`;
    if (c.status === "requested" && c.reqBy === me()) act = `<p class="ticket__note">${ico("hourglass-medium")}İstek gönderildi, ${esc(X)} bakacak.</p><div class="btn-row">${btn("cancel", "Geri çek", "btn--ghost")}</div>`;
    if (c.status === "requested" && c.reqBy !== me()) act = `<p class="ticket__note ticket__note--wax">${ico("bell-ringing")}${esc(X)} bunu kullanmak istiyor!</p><div class="btn-row">${btn("done", "Yaptık", "btn--wax", "seal-check")}</div>`;
  } else if (holder) {
    if (c.status === "active" && !se && !ex) act = `<div class="btn-row">${btn("use", masked ? "Kullan ve aç" : "Kullan", "btn--wax", masked ? "lock-simple-open" : "ticket")}</div>`;
    if (c.status === "requested") act = `<p class="ticket__note">${ico("hourglass-medium")}İstek gönderildi, ${esc(X)} bakacak.</p><div class="btn-row">${btn("cancel", "Geri çek", "btn--ghost")}</div>`;
    if (c.status === "countered") act = `<div class="ticket__offer"><span class="t-soft">${esc(gen(X))} karşı teklifi</span><q>${esc(c.counter)}</q></div>
      <div class="btn-row">${btn("accept", "Kabul", "", "check")}${btn("cancel", "Geri çek", "btn--ghost")}</div>`;
    if (c.status === "accepted") act = `<p class="ticket__note">${ico("hand-heart")}Teklifi kabul ettin. ${esc(X)} yerine getirince kapanır.</p>`;
  } else {
    if (c.status === "active" && !se && !ex) act = `<p class="ticket__note">${ico("hourglass-medium")}${esc(X)} henüz kullanmadı.</p>`;
    if (c.status === "requested") act = `<p class="ticket__note ticket__note--wax">${ico("bell-ringing")}${esc(X)} bu kuponu kullanmak istiyor!</p>
      <div class="btn-row">${btn("done", "Yerine getirdim", "btn--wax", "seal-check")}${btn("counter", "Karşı teklif", "btn--ghost", "scales")}</div>`;
    if (c.status === "countered") act = `<div class="ticket__offer"><span class="t-soft">Karşı teklifin · ${esc(X)} düşünüyor</span><q>${esc(c.counter)}</q></div>`;
    if (c.status === "accepted") act = `<p class="ticket__note ticket__note--wax">${ico("hand-heart")}${esc(X)} teklifini kabul etti.</p><div class="btn-row">${btn("done", "Yerine getirdim", "btn--wax", "seal-check")}</div>`;
  }
  return `<article class="${cls}">
    <div class="ticket__main">
      <div class="ticket__meta">${chips.join("")}<span class="t-faint">${who}</span></div>
      ${title}${notes.join("")}${act}
    </div>
    <div class="ticket__stub">${ico(se ? "lock-simple" : LV_ICON[c.lv])}<span class="ticket__no">No. ${c.no}</span></div>
  </article>`;
}

/* ---------- rozetler ---------- */
const seenCp = () => { try { return new Set(JSON.parse(localStorage.getItem("seenCp") || "[]")); } catch (e) { return new Set(); } };
function needsMe(c) {
  if (c.holder === "both") return (c.status === "requested" && c.reqBy !== me()) || (c.status === "active" && !seenCp().has(c.cid + ":" + c.status));
  if (c.holder === me()) return c.status === "countered" || (c.status === "active" && !seenCp().has(c.cid + ":" + c.status));
  return c.status === "requested" || c.status === "accepted";
}
function markCouponsSeen() {
  const s = seenCp();
  Object.values(S.coupons).filter(mineCp).forEach(c => s.add(c.cid + ":" + c.status));
  localStorage.setItem("seenCp", JSON.stringify([...s]));
  updDots();
}
function updDots() {
  $("dotQ").classList.toggle("hide", !(S.q[today()] && !done(today(), me())));
  $("dotC").classList.toggle("hide", tab === "c" || !Object.values(S.coupons).some(needsMe));
}

/* ---------- eylemler ---------- */
async function onAct(e) {
  const b = e.target.closest("[data-act]"); if (!b) return;
  if (cfg.pending || !key) return toast("Sevgilin henüz bağlanmadı, kodu ona gönder", true);
  const a = b.dataset.act, cid = b.dataset.cid, c = cid ? S.coupons[cid] : null, d = today();
  b.disabled = true;
  try {
    if (a === "answer") {
      const text = $("ansText").value.trim(), guess = $("guessText").value.trim(), attach = $("attText").value.trim();
      if (!text) { $("ansText").focus(); toast("Önce cevabını yaz", true); return; }
      await emit({ t: "ans", day: d, text, guess, attach });
      const st = S.coupons[`streak-${d}`];
      toast(st ? `${st.run} günlük seri! Ortak kuponunuz cüzdanda` : done(d, them()) ? "Mühür açıldı" : "Mühürlendi. O da yazınca açılır");
    }
    if (a === "pass") {
      if (!confirm(`Bugünkü soruyu pas geçersen ${dat(nameOf(them()))} bir “Neden?” kuponu borçlanırsın. Emin misin?`)) return;
      await emit({ t: "pass", day: d });
      toast("Pas geçtin. Bir “Neden?” kuponu borçlandın");
    }
    if (a === "judge") {
      await emit({ t: "judge", day: b.dataset.day, ok: b.dataset.ok === "1" });
      const win = S.coupons[`win-${b.dataset.day}-${them()}`];
      if (win) toast(`${nameOf(them())} ödülünü kazandı: ${win.title}`);
    }
    if (a === "use" && c) {
      await emit({ t: "use", cid });
      toast(c.hidden && c.holder !== "both" ? "Mühür kırıldı!" : `${nameOf(them())} haberdar edildi`);
    }
    if (a === "cancel" && c) { await emit({ t: "cancel", cid }); toast("Kupon cüzdanına döndü"); }
    if (a === "accept" && c) { await emit({ t: "accept", cid }); toast("Anlaştınız"); }
    if (a === "done" && c) { await emit({ t: "done", cid }); toast("Kupon kapandı"); }
    if (a === "counter" && c) { openCounter(c); }
  } finally { b.disabled = false; }
}

/* ---------- alt sayfalar ---------- */
function openSheet(id) { $(id).classList.remove("hide"); }
function closeSheets() { document.querySelectorAll(".sheet-wrap").forEach(s => s.classList.add("hide")); }
function setSeg(segId, lv) { document.querySelectorAll(`#${segId} button`).forEach(b => b.setAttribute("aria-checked", String(+b.dataset.lv === lv))); }
const segVal = segId => +document.querySelector(`#${segId} button[aria-checked="true"]`)?.dataset.lv || 1;

function openCompose() {
  if (cfg.pending || !key) return toast("Sevgilin henüz bağlanmadı, kodu ona gönder", true);
  ["cpTitle", "cpHint", "cpSeal", "cpExp"].forEach(id => { $(id).value = ""; });
  $("cpHidden").checked = false; $("cpHintField").classList.add("hide");
  setSeg("cpLv", 1);
  $("cpSeal").min = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  $("cpExp").min = today();
  $("tplChips").innerHTML = COUPON_TEMPLATES.map((t, i) => `<button class="tpl tpl--lv${t.lv}" data-tpl="${i}">${ico(LV_ICON[t.lv])}${esc(t.title)}</button>`).join("");
  openSheet("cpSheet");
}
async function sendCoupon() {
  const title = $("cpTitle").value.trim(), hidden = $("cpHidden").checked, hint = $("cpHint").value.trim();
  if (!title) { $("cpTitle").focus(); return toast("Kuponun ne olduğunu yaz", true); }
  const sealUntil = $("cpSeal").value ? new Date($("cpSeal").value).getTime() : 0;
  const expires = $("cpExp").value ? new Date($("cpExp").value + "T23:59:59").getTime() : 0;
  if (sealUntil && sealUntil < Date.now()) return toast("Mühür zamanı ileride olmalı", true);
  if (expires && sealUntil && expires < sealUntil) return toast("Son gün, mühürden önce olamaz", true);
  $("cpSend").disabled = true;
  try {
    await emit({ t: "cp", cid: rid(), title, lv: segVal("cpLv"), hidden, hint: hidden ? hint : "", sealUntil, expires });
    closeSheets();
    cpView = "given"; renderCoupons();
    toast(`Kupon ${dat(nameOf(them()))} gönderildi`);
  } finally { $("cpSend").disabled = false; }
}
function openAddQ() {
  if (cfg.pending || !key) return toast("Sevgilin henüz bağlanmadı, kodu ona gönder", true);
  $("qaText").value = ""; setSeg("qaLv", Math.max(1, Math.min(3, effLevel())));
  openSheet("qSheet");
}
async function sendQ() {
  const text = $("qaText").value.trim(), lv = segVal("qaLv");
  if (!text) { $("qaText").focus(); return toast("Soruyu yaz", true); }
  $("qaSend").disabled = true;
  try {
    await emit({ t: "qadd", cid: rid(), text, lv });
    closeSheets();
    toast(lv > effLevel() ? `Saklandı. Ateş seviyeniz ${LV_NAMES[lv]} olunca gelecek` : "Saklandı. Bir gün ikinize birden gelecek");
  } finally { $("qaSend").disabled = false; }
}
let counterFor = null;
function openCounter(c) {
  counterFor = c.cid;
  $("ctFor").textContent = `“${c.title}” için ${nameOf(them())} bekliyor. Şimdi olmazsa bir şart koy.`;
  $("ctText").value = "";
  openSheet("ctSheet");
}
async function sendCounter() {
  const text = $("ctText").value.trim();
  if (!text) { $("ctText").focus(); return toast("Teklifini yaz", true); }
  $("ctSend").disabled = true;
  try { await emit({ t: "counter", cid: counterFor, text }); closeSheets(); toast("Teklif gönderildi"); }
  finally { $("ctSend").disabled = false; }
}

/* ---------- ana ekran ---------- */
async function openMain() {
  switchTab(tab);
  updPushHint();
  if (cfg.pending) sayHello(); // kod 12 saatten eskiyse tazelensin
  if (pushSupported() && Notification.permission === "granted") enablePush(true); // kayıt düşmesin
  await refresh();
  await pull();
  await ensureToday();
}

let toastT;
function toast(msg, err = false) {
  const t = $("status"); t.textContent = msg; t.classList.toggle("is-error", err); t.classList.add("is-on");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("is-on"), err ? 4000 : 2400);
}

/* ---------- bağlama ---------- */
$("startBtn").addEventListener("click", startPair);
$("joinBtn").addEventListener("click", openJoin);
$("joinBack").addEventListener("click", () => show("welcome"));
$("joinGo").addEventListener("click", joinPair);
$("codeInput").addEventListener("input", e => {
  const p = cleanPair(e.target.value); e.target.value = p.length > 3 ? `${p.slice(0, 3)}-${p.slice(3)}` : p;
  $("codeError").classList.add("hide");
});
$("codeInput").addEventListener("keydown", e => { if (e.key === "Enter") joinPair(); });
$("shareCodeBtn").addEventListener("click", shareCode);
$("setShare").addEventListener("click", shareCode);
$("pendingShare").addEventListener("click", shareCode);
document.querySelectorAll("[data-join-instead]").forEach(b => b.addEventListener("click", joinInstead));
$("startedNext").addEventListener("click", afterPair);
$("notifyGo").addEventListener("click", async () => { await enablePush(false); show("main"); });
$("notifySkip").addEventListener("click", () => show("main"));
$("gearBtn").addEventListener("click", () => show("settings"));
$("settingsBack").addEventListener("click", () => show("main"));
$("pushBtn").addEventListener("click", () => enablePush(false));
$("pushHint").addEventListener("click", () => enablePush(false));
$("testBtn").addEventListener("click", testNotify);
$("resetBtn").addEventListener("click", resetPair);
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => { switchTab(b.dataset.tab); updDots(); }));
$("main").addEventListener("click", onAct);
document.querySelectorAll("#cpSeg button").forEach(b => b.addEventListener("click", () => { cpView = b.dataset.v; renderCoupons(); }));
document.querySelectorAll("#levelSeg button").forEach(b => b.addEventListener("click", async () => {
  if (cfg.pending || !key) return toast("Sevgilin henüz bağlanmadı", true);
  const lv = +b.dataset.lv; if (lv === S.levels[me()]) return;
  await emit({ t: "level", lv });
  toast(lv > S.levels[them()] ? `${nameOf(them())} da açarsa sorular ${LV_NAMES[lv]} olabilir` : `Ateş seviyen ${LV_NAMES[lv]}`);
}));
document.querySelectorAll("#cpLv button, #qaLv button").forEach(b => b.addEventListener("click", () => setSeg(b.parentElement.id, +b.dataset.lv)));
$("newCpBtn").addEventListener("click", openCompose);
$("addQBtn").addEventListener("click", openAddQ);
$("cpSend").addEventListener("click", sendCoupon);
$("qaSend").addEventListener("click", sendQ);
$("ctSend").addEventListener("click", sendCounter);
$("cpHidden").addEventListener("change", e => { $("cpHintField").classList.toggle("hide", !e.target.checked); });
$("tplChips").addEventListener("click", e => {
  const t = COUPON_TEMPLATES[e.target.closest("[data-tpl]")?.dataset.tpl]; if (!t) return;
  $("cpTitle").value = t.title; setSeg("cpLv", t.lv);
});
document.querySelectorAll("[data-close]").forEach(el => el.addEventListener("click", closeSheets));
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheets(); });

// Yenileme: eşleşme beklenirken 5 sn'de bir, sonra 30 sn'de bir; sayaç dakikada bir.
const mainVisible = () => !$("main").classList.contains("hide");
let tick = 0;
document.addEventListener("visibilitychange", () => { if (!document.hidden && mainVisible()) { pull().then(ensureToday); } });
setInterval(() => {
  tick++;
  if (document.hidden || !mainVisible()) return;
  if (cfg.pending || tick % 6 === 0) pull().then(ensureToday);
  if (tick % 12 === 0) { if (dayOf(Date.now()) !== $("qDate").dataset.day) render(); else updTimer(); }
}, 5000);
// Bildirim gelince arka plan betiği haber verir; açık ekran tazelenir.
navigator.serviceWorker?.addEventListener("message", e => {
  if (e.data?.type === "ev") refresh();
  if (e.data?.type === "tab") { switchTab(e.data.tab); updDots(); }
});

/* ---------- açılış ----------
   iPhone'da Safari ile ana ekran uygulaması ayrı hafıza kullanır; kurulum yalnız ana ekran uygulamasında yapılır. */
(async () => {
  try { cfg = (await metaGet("cfg")) || {}; key = (await metaGet("key")) || null; } catch (e) {}
  if (isIOS && !standalone) show("install");
  else show(cfg.code ? "main" : "welcome");
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
