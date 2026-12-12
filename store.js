// Fısıltı'nın ortak çekirdeği: hem sayfa (app.js) hem arka plan betiği (sw.js) kullanır.
// - Hafıza: her olay telefonun IndexedDB'sine yazılır (ntfy.sh mesajları yalnız 12 saat tutar).
// - Şifre: eşleşmede iki telefon ECDH ile ortak bir AES anahtarı üretir. ntfy.sh yalnız şifreli metni görür.
// - Durum: tüm olaylar sırayla işlenip (reduce) soru, cevap ve kupon durumu çıkarılır.

const LV_NAMES = { 1: "Tatlı", 2: "Flörtöz", 3: "Cesur" };
const LV_EMOJI = { 1: "🌸", 2: "🔥", 3: "🌶️" };
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // karışan karakterler yok (0/O, 1/I/L)
const rid = (n = 10) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => ALPHA[x % ALPHA.length]).join(""); };
const otherRole = r => (r === "a" ? "b" : "a");
const pad2 = n => String(n).padStart(2, "0");
// Gün anahtarı yerel saate göre: soru gece yarısı kapanır.
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
// FNV-1a + karıştırma adımı: benzer kimlikler (f31, f32…) sırada yan yana düşmesin.
const hashStr = s => {
  let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
};

/* ---------- IndexedDB ---------- */
function fdb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("fisilti", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("events", { keyPath: "id" });
      r.result.createObjectStore("meta", { keyPath: "k" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const db = await fdb();
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(store, mode), out = fn(t.objectStore(store));
      t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
      t.onerror = () => rej(t.error);
    });
  } finally { db.close(); }
}
const metaGet = k => tx("meta", "readonly", s => s.get(k)).then(r => r?.v);
const metaSet = (k, v) => tx("meta", "readwrite", s => s.put({ k, v }));
const eventsAll = () => tx("events", "readonly", s => s.getAll()).then(r => r || []);
const eventsPut = evs => evs.length ? tx("events", "readwrite", s => { evs.forEach(e => s.put(e)); }) : Promise.resolve();
const eventsClear = () => tx("events", "readwrite", s => { s.clear(); });

/* ---------- şifre ---------- */
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const ECDH = { name: "ECDH", namedCurve: "P-256" };
async function newKeyPair() {
  const kp = await crypto.subtle.generateKey(ECDH, false, ["deriveKey"]);
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return { priv: kp.privateKey, pub: { x: pub.x, y: pub.y } };
}
async function deriveShared(priv, peer) {
  const pk = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: peer.x, y: peer.y, ext: true }, ECDH, false, []);
  return crypto.subtle.deriveKey({ name: "ECDH", public: pk }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12);
  return "F1:" + b64(out);
}
async function unseal(str, key) {
  if (!key || typeof str !== "string" || !str.startsWith("F1:")) return null;
  try {
    const raw = unb64(str.slice(3));
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, key, raw.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) { return null; }
}

/* ---------- durum ----------
   Olaylar: level · q · qadd · ans · pass · judge · cp · use · counter · accept · cancel · done
   Her olay { id, t, by: "a"|"b", at: ms, ... }
   Kuponların bir kısmı olaydan değil kurallardan doğar (kimliği günden çıkar, iki telefonda aynıdır):
     why-   pas geçen, karşı tarafa "neden?" borçlanır
     pen-   gün kapandığında cevaplamayan, cevaplayana ceza borçlanır
     win-   tahmini "Bildi" diye işaretlenen, karşı taraftan ödül kazanır
     att-   cevaba iliştirilen kupon; mühür açılınca karşı tarafa geçer, o cevaplamazsa yanar
     streak- ikiniz 7 gün üst üste cevaplayınca ortak kupon (holder ve giver "both") */
const STREAK_LEN = 7;
const nextDay = d => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + 1); return dayOf(x.getTime()); };
const endOfDay = d => new Date(d + "T23:59:59").getTime();
function questionOf(S, qid) {
  if (!qid) return null;
  if (qid.startsWith("u:")) { const c = S.customs[qid.slice(2)]; return c ? { id: qid, lv: c.lv, text: c.text, by: c.by } : null; }
  return (typeof QUESTIONS !== "undefined" && QUESTIONS.find(q => q.id === qid)) || null;
}
const pickFrom = (list, seed) => list[hashStr(seed) % list.length];
// Ortak seri günleri: ikisinin de gerçekten cevapladığı (pas değil) günler
function streakRuns(S) {
  const days = Object.keys(S.ans).filter(d => S.ans[d].a && S.ans[d].b).sort();
  const runs = []; let cur = null;
  days.forEach(d => { if (cur && nextDay(cur[cur.length - 1]) === d) cur.push(d); else runs.push(cur = [d]); });
  return runs;
}
function streakNow(S, now = Date.now()) {
  const runs = streakRuns(S), today = dayOf(now), last = runs[runs.length - 1];
  if (!last) return 0;
  const end = last[last.length - 1];
  return end === today || nextDay(end) === today ? last.length : 0;
}
function reduce(evs, now = Date.now()) {
  const S = { levels: { a: 1, b: 1 }, q: {}, customs: {}, ans: {}, pass: {}, judge: {}, coupons: {} };
  const coupon = (cid, c) => { if (!S.coupons[cid]) S.coupons[cid] = { cid, status: "active", counter: "", hint: "", hidden: false, sealUntil: 0, expires: 0, kind: "gift", ...c, updated: c.at }; };
  const sorted = [...evs].sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
  const MOVES = new Set(["use", "counter", "accept", "cancel", "done"]);
  const attaches = [];

  // 1 · soru, cevap ve kupon yaratan olaylar
  sorted.filter(e => !MOVES.has(e.t)).forEach(e => {
    switch (e.t) {
      case "level": S.levels[e.by] = e.lv; break;
      case "q": if (!S.q[e.day]) S.q[e.day] = { qid: e.qid, at: e.at, by: e.by }; break; // ilk atanan kazanır
      case "qadd": S.customs[e.cid] = { cid: e.cid, text: e.text, lv: e.lv, by: e.by, at: e.at }; break;
      case "ans":
        (S.ans[e.day] ||= {})[e.by] = { text: e.text, guess: e.guess || "", attach: e.attach || "", at: e.at, id: e.id };
        if (e.attach) attaches.push(e);
        break;
      case "pass": (S.pass[e.day] ||= {})[e.by] = e.at; break;
      case "judge": (S.judge[e.day] ||= {})[e.by] = { ok: !!e.ok, at: e.at }; break;
      case "cp": coupon(e.cid, { title: e.title, lv: e.lv, hint: e.hint || "", hidden: !!e.hidden, sealUntil: e.sealUntil || 0, expires: e.expires || 0, giver: e.by, holder: otherRole(e.by), at: e.at }); break;
    }
  });

  // 2 · kurallardan doğan kuponlar
  const today = dayOf(now), lvOf = d => questionOf(S, S.q[d]?.qid)?.lv || 1;
  const did = (d, r) => !!(S.ans[d]?.[r] || S.pass[d]?.[r]);
  Object.keys(S.pass).forEach(d => Object.keys(S.pass[d]).forEach(r =>
    coupon(`why-${d}-${r}`, { title: "Neden pas geçtiğimi dürüstçe anlatacağım", lv: 2, giver: r, holder: otherRole(r), at: S.pass[d][r], kind: "pass" })));
  Object.keys(S.q).filter(d => d < today).forEach(d => ["a", "b"].forEach(r => {
    if (!did(d, r) && did(d, otherRole(r)))
      coupon(`pen-${d}-${r}`, { title: pickFrom(PENALTY_LIST, d + r), lv: 1, giver: r, holder: otherRole(r), at: endOfDay(d), kind: "penalty" });
  }));
  Object.keys(S.judge).forEach(d => Object.keys(S.judge[d]).forEach(r => {
    const j = S.judge[d][r], guesser = otherRole(r);
    if (j.ok && S.ans[d]?.[guesser]?.guess) {
      const lv = lvOf(d), list = REWARD_LIST[lv] || REWARD_LIST[1];
      coupon(`win-${d}-${guesser}`, { title: pickFrom(list, d + guesser), lv, giver: r, holder: guesser, at: j.at, kind: "win", day: d });
    }
  }));
  attaches.forEach(e => {
    const to = otherRole(e.by);
    const c = { title: e.attach, lv: lvOf(e.day), giver: e.by, holder: to, at: e.at, kind: "attach", day: e.day };
    // Karşı taraf gerçekten cevaplayınca geçer; pas geçerse ya da gün cevapsız kapanırsa yanar.
    if (S.pass[e.day]?.[to] || (e.day < today && !S.ans[e.day]?.[to])) c.status = "lost";
    else if (!S.ans[e.day]?.[to]) c.status = "waiting";
    coupon(`att-${e.id}`, c);
  });
  streakRuns(S).forEach(run => {
    for (let i = STREAK_LEN; i <= run.length; i += STREAK_LEN) {
      const d = run[i - 1], at = Math.max(S.ans[d].a.at, S.ans[d].b.at);
      coupon(`streak-${d}`, { title: pickFrom(STREAK_LIST, d), lv: Math.min(S.levels.a, S.levels.b), giver: "both", holder: "both", at, kind: "streak", day: d, run: i });
    }
  });

  // 3 · kupon hareketleri. Ortak (both) kuponu ikiniz de kullanabilir; diğeriniz yerine getirildi der.
  const may = (c, who, by) => c[who] === by || (c[who] === "both" && (who === "holder" || by !== c.reqBy));
  sorted.filter(e => MOVES.has(e.t)).forEach(e => {
    const c = S.coupons[e.cid]; if (!c) return;
    const step = (from, who, to, extra = {}) => { if (from.includes(c.status) && may(c, who, e.by)) Object.assign(c, { status: to, updated: e.at }, extra); };
    switch (e.t) {
      case "use": step(["active"], "holder", "requested", { counter: "", reqBy: e.by }); break;
      case "counter": if (c.giver !== "both") step(["requested"], "giver", "countered", { counter: e.text || "" }); break;
      case "accept": step(["countered"], "holder", "accepted"); break;
      case "cancel": if (c.holder !== "both" || c.reqBy === e.by) step(["requested", "countered"], "holder", "active", { counter: "", reqBy: "" }); break;
      case "done": step(["requested", "accepted"], "giver", "done", { doneAt: e.at }); break;
    }
  });
  return S;
}
const PENALTY_LIST = typeof PENALTIES !== "undefined" ? PENALTIES : ["Bir sürpriz borcum var"];
const REWARD_LIST = typeof REWARDS !== "undefined" ? REWARDS : { 1: ["Bir dileğin var"] };
const STREAK_LIST = typeof STREAK_REWARDS !== "undefined" ? STREAK_REWARDS : ["Birlikte bir randevu gecesi"];

/* ---------- bildirim metni ----------
   Karşı taraftan gelen olaydan, bildirimde görünecek cümleyi kurar. */
function notifText(e, S, cfg) {
  const me = cfg.role, X = (e.by === "a" ? cfg.nameA : cfg.nameB) || "Sevgilin";
  const c = e.cid ? S.coupons[e.cid] : null, t = c ? `“${c.title}”` : "bir kupon";
  switch (e.t) {
    case "ans": {
      if (!S.ans[e.day]?.[me]) return `${X} bugünkü soruyu cevapladı. Cevabı mühürlü${e.attach ? ", yanında bir de kupon var 🎟️" : ""}, sıra sende 👀`;
      const streak = S.coupons[`streak-${e.day}`];
      const extra = [e.attach && `Cevabının yanında sana bir kupon var 🎟️`, streak && `${streak.run} günlük seri! Ortak kuponunuz cüzdanda 🎉`].filter(Boolean).join(" ");
      return `${X} de cevapladı. Cevaplar açıldı 💌${extra ? " " + extra : ""}`;
    }
    case "pass": return `${X} bugünkü soruyu pas geçti 😏 Cüzdanına bir “Neden?” kuponu düştü.`;
    case "qadd": return `${X} sana bir soru sakladı. Bir gün karşına çıkacak 🤫`;
    case "judge": {
      const win = S.coupons[`win-${e.day}-${me}`];
      return e.ok ? `${X} tahminine baktı: bildin 🎯${win ? ` Ödülün: “${win.title}”` : ""}` : `${X} tahminine baktı: bu sefer tutmadı 🙈`;
    }
    case "level": return `${X} ateş seviyesini “${LV_NAMES[e.lv]}” yaptı ${LV_EMOJI[e.lv]}`;
    case "cp": return e.hidden
      ? `${X} sana gizli bir kupon verdi ${LV_EMOJI[e.lv]}${e.hint ? ` İpucu: ${e.hint}` : ""}`
      : `${X} sana bir kupon verdi: “${e.title}” ${LV_EMOJI[e.lv]}`;
    case "use":
      if (c?.holder === "both") return `${X} ortak kuponunuzu kullanmak istiyor: ${t} 💞`;
      return c?.hidden ? `${X} gizli kuponunu bozdu: ${t} 😈` : `${X} ${t} kuponunu kullanmak istiyor`;
    case "counter": return `${X} karşı teklif yaptı: “${e.text}”`;
    case "accept": return `${X} karşı teklifini kabul etti 🤝`;
    case "cancel": return `${X} kupon isteğini geri çekti`;
    case "done": return `${X} ${t} kuponunu yerine getirdi ✅`;
    case "test": return "Test bildirimi geldi. Her şey yolunda ✨";
  }
  return "Yeni bir fısıltı var";
}
// Bu olaylar bildirim göndermez; yalnız sessiz konuya yazılır.
const SILENT = new Set(["q", "have"]);

// Başlatan tarafta eşleşmeyi tamamlar: kodu girenin açık anahtarıyla ortak anahtar üretilir.
// Hem sayfa (açılışta çekerken) hem arka plan betiği (katılım bildirimi gelince) çağırır.
async function completePair(m) {
  const cfg = await metaGet("cfg");
  if (!cfg || !cfg.pending || cfg.role !== "a") return cfg;
  let pub = null; try { pub = JSON.parse(m.message).pub; } catch (e) {}
  const priv = await metaGet("priv");
  if (!pub || !priv) return cfg;
  await metaSet("key", await deriveShared(priv, pub));
  cfg.nameB = m.title || "Sevgilin"; cfg.pending = false;
  await metaSet("cfg", cfg);
  return cfg;
}
