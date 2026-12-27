// PARADICE client. Vanilla JS, no build step. All game logic lives on the server;
// this file only renders state and sends player actions.

// Must match src/build.ts. A different server build makes the page reload itself.
const BUILD = "2026-12-27.2";

import * as Fx from "/kit/fx.js?v=2026-12-27.2";
import { h, toast, confetti, qrSvg, keepAwake, toggleFullscreen } from "/kit/kit.js?v=2026-12-27.2";
import * as Stage from "/kit/stage.js?v=2026-12-27.2";
import * as Backdrop from "/kit/backdrop.js?v=2026-12-27.2";
import scene from "/scene.js?v=2026-12-27.2";
// Sin Radio lives on sinlash (one playlist for all the games).
Fx.setRadio("https://sinlash.sinalma-official.workers.dev/audio/radio.json");

const $app = document.getElementById("app");
const params = new URLSearchParams(location.search);
// When embedded in the shop, the theme passes the page URL so invite links point to the shop.
const SHARE_BASE = params.get("share") || location.origin + location.pathname;

let ws = null;
let state = null;
let session = null; // { code, pid, token, name }
let clockOffset = 0;
let screenKey = "";
let retry = 0;
let retryTimer = null;
let wantSocket = false;
let ui = { confettiGame: null };

// ---- helpers ------------------------------------------------------------------
const pad2 = (n) => String(n).padStart(2, "0");
const me = () => state?.players.find((p) => p.id === state.me);
const isHost = () => state && state.hostId === state.me;
const avatar = (p, size) => p.avatar
  ? h("img", { class: `avatar avatar--img${size ? " avatar--" + size : ""}`, src: avSrc(p.avatar), alt: "", "aria-hidden": "true" })
  : h("span", { class: `avatar c${p.color % 8}`, "aria-hidden": "true" }, (p.name || "?")[0].toUpperCase());

// Avatar art URL, versioned so phones never keep showing an old drawing.
function avSrc(id) { return `/img/avatars/${id}.webp?v=${BUILD}`; }
const CROWN_SVG = '<svg viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16 L1 4 L7 9 L12 1 L17 9 L23 4 L22 16Z" fill="#ffd84a" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="11" r="1.8" fill="#fc048c"/></svg>';
function crownIcon(cls = "") { const el = h("span", { class: `crown ${cls}` }); el.innerHTML = CROWN_SVG; return el; }
// Devil horns for the Biggest Sinner, a halo for the Saint.
const HORNS_SVG = '<svg viewBox="0 0 32 18" aria-hidden="true"><path d="M3 17 C2 9 4 3 9 1 C8 6 9 10 13 14Z" fill="#fc048c" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/><path d="M29 17 C30 9 28 3 23 1 C24 6 23 10 19 14Z" fill="#fc048c" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const HALO_SVG = '<svg viewBox="0 0 32 14" aria-hidden="true"><ellipse cx="16" cy="7" rx="13" ry="4.5" fill="none" stroke="#121212" stroke-width="5"/><ellipse cx="16" cy="7" rx="13" ry="4.5" fill="none" stroke="#ffd84a" stroke-width="2.6"/></svg>';
function hornsIcon(cls = "") { const el = h("span", { class: `crown horns ${cls}` }); el.innerHTML = HORNS_SVG; return el; }
function haloIcon(cls = "") { const el = h("span", { class: `crown halo ${cls}` }); el.innerHTML = HALO_SVG; return el; }

// Character-select roster (art in /img/avatars, film renders, see scripts/avatars.mjs for ids).
const ROSTER = [
  {
    "id": "sin-alma",
    "name": "Sin Alma",
    "tag": "your idol's favorite dj. born to sin!",
    "crown": "king"
  },
  {
    "id": "fur-fifi",
    "name": "SixSeven",
    "tag": "Arrived Friday, leaves Tuesday",
    "crown": "queen"
  },
  {
    "id": "tracksuit-tobi",
    "name": "Parasexx",
    "tag": "Whistle at every drop",
    "crown": "king"
  },
  {
    "id": "kinky-karo",
    "name": "Kinky K",
    "tag": "Knows every darkroom by name, position and taste.",
    "crown": "queen"
  },
  {
    "id": "latex-lana",
    "name": "Latex Lana",
    "tag": "Dress code is a lifestyle",
    "crown": "queen"
  },
  {
    "id": "afterhours-andy",
    "name": "Afterhours Arti",
    "tag": "Still going, somehow",
    "crown": "king"
  },
  {
    "id": "wodka-willy",
    "name": "Wodka Willy",
    "tag": "Just one more round",
    "crown": "king"
  },
  {
    "id": "hinge-heidi",
    "name": "Hinge Heidi",
    "tag": "Swiping between sets",
    "crown": "queen"
  },
  {
    "id": "poly-pascal",
    "name": "Poly Pascal",
    "tag": "Brought his partner, her partner and their partner",
    "crown": "king"
  },
  {
    "id": "horny-hannah",
    "name": "Ikki",
    "tag": "Either flirting with you or thinking about Giftmord",
    "crown": "queen"
  },
  {
    "id": "sidequest-simon",
    "name": "Sidequest Simon",
    "tag": "Went for a lighter, came back with a band",
    "crown": "king"
  },
  {
    "id": "bonekick",
    "name": "Glitterkick",
    "tag": "Listed in Berlin's Top 10 DJs. By himself, and only himself",
    "crown": "king"
  },
  {
    "id": "acrobatic-anna",
    "name": "Anna",
    "tag": "Best moves, right behind the decks",
    "crown": "queen"
  },
  {
    "id": "paulie",
    "name": "Paulie",
    "tag": "Best gem dealer in town",
    "crown": "king"
  },
  {
    "id": "ursa",
    "name": "Kuma",
    "tag": "Free hugs, all night long",
    "crown": "queen"
  },
  {
    "id": "vesper",
    "name": "Vesper",
    "tag": "Only comes out after dark",
    "crown": "queen"
  }
];



function saveSession() { if (session?.pid && !session.present) localStorage.setItem(LAST_KEY, session.code); if (session) localStorage.setItem("pdice:" + session.code, JSON.stringify(session)); localStorage.setItem("pdice:name", session?.name || ""); }
function loadSession(code) { try { return JSON.parse(localStorage.getItem("pdice:" + code) || "null"); } catch { return null; } }
// The room this browser plays in: a reload, a wrong tap or an app switch lands back in the same round and seat.
const LAST_KEY = "pdice:" + "last";
async function resumeLast() {
  renderHome();
  const code = localStorage.getItem(LAST_KEY);
  const prev = code && loadSession(code);
  if (!prev?.pid) return;
  const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
  if (!res) return; // offline: try again next time
  if (!res.exists) { localStorage.removeItem(LAST_KEY); localStorage.removeItem("pdice:" + code); return; }
  if (session) return; // started something else in the meantime
  session = prev;
  const u = new URL(location.href); u.searchParams.set("room", code); history.replaceState(null, "", u);
  connect();
  toast(`Welcome back! You're still in room ${code}.`);
}

function send(msg) { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); else toast("Reconnecting…"); }

// ---- connection ---------------------------------------------------------------
function connect() {
  wantSocket = true;
  clearTimeout(retryTimer);
  if (ws && ws.readyState <= 1) { ws.onclose = null; ws.close(); }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/rooms/${session.code}/ws`);
  ws.onopen = () => {
    retry = 0;
    ws.send(JSON.stringify(session.present ? { t: "present" } : { t: "join", name: session.name, pid: session.pid, token: session.token }));
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.build && msg.build !== BUILD) {
      // Old page open in a tab: reload once to get the current game.
      const key = "pdice:reloaded:" + msg.build;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, "1"); location.reload(); return; }
    }
    if (msg.t === "welcome" && msg.screen) { /* Presentation Mode: nothing to remember */ }
    else if (msg.t === "welcome") { session.pid = msg.pid; session.token = msg.token; saveSession(); }
    else if (msg.t === "state") {
      clockOffset = msg.serverNow - Date.now();
      const prev = state;
      state = msg;
      if (state.screen) stageOnState(prev, state);
      render(prev);
      fxOnState(prev, state);
    }
    else if (msg.t === "react") stageOnReact(msg);
    else if (msg.t === "error") {
      if (msg.code === "no_room" || msg.code === "full") { leave(); toast(msg.message, 4000); }
      else toast(msg.message);
    } else if (msg.t === "kicked") { leave(); toast("The host removed you from the room."); }
      };
  ws.onclose = (e) => {
    if (!wantSocket || e.code === 4404 || e.code === 4000 || e.code === 4410) return;
    retry++;
    retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry));
  };
}

function leave() {
  wantSocket = false;
  ws?.close();
  if (session && !session.present) localStorage.removeItem("pdice:" + session.code);
  if (session && !session.present && localStorage.getItem(LAST_KEY) === session.code) localStorage.removeItem(LAST_KEY);
  session = null; state = null; screenKey = "";
  Fx.radio(false); Fx.setRole("phone");
  document.body.classList.remove("is-present", "is-present-lobby");
  history.replaceState(null, "", location.pathname + (params.get("share") ? "?share=" + encodeURIComponent(params.get("share")) : ""));
  renderHome();
}

async function joinRoom(code, name) {
  code = code.toUpperCase().replace(/[^A-Z]/g, "");
  if (code.length !== 4) return toast("Room codes have 4 letters.");
  const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
  if (!res?.exists) return toast("Room not found. Check the code.");
  const prev = loadSession(code);
  session = prev && prev.pid ? { ...prev, name: name || prev.name } : { code, name };
  saveSession();
  const u = new URL(location.href); u.searchParams.set("room", code); history.replaceState(null, "", u);
  connect();
}

async function createRoom(name) {
  const res = await fetch("/api/rooms", { method: "POST" }).then((r) => r.json()).catch(() => null);
  if (!res?.code) return toast("Couldn't open a room. Try again.");
  await joinRoom(res.code, name);
}

// ---- timer loop -----------------------------------------------------------------
function tick() {
  requestAnimationFrame(tick);
  frame();
  if (!state?.phaseEndsAt) return;
  const left = Math.max(0, state.phaseEndsAt - (Date.now() + clockOffset));
  const total = tick.total || 1;
  document.querySelectorAll("[data-timer-bar]").forEach((b) => {
    b.style.transform = `scaleX(${Math.min(1, left / total)})`;
    b.classList.toggle("low", left < 10000);
  });
  document.querySelectorAll("[data-secs]").forEach((s) => {
    const n = Math.ceil(left / 1000);
    s.textContent = n;
    s.classList.toggle("low", n <= 10);
  });
  fxTick(Math.ceil(left / 1000));
  if (state.screen) Stage.tense(["bid"].includes(state.phase) && left > 0 && left <= 5500);
}
requestAnimationFrame(tick);




// QR code with the invite link: friends scan it with their camera and land on the join screen.
function qrBox(url) {
  if (typeof qrcode !== "function") return null;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount(), m = 2;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  const box = h("figure", { class: "qr", role: "button", tabindex: "0", title: "Show big", onclick: () => qrFull(box.querySelector("svg").outerHTML) });
  box.innerHTML = `<svg viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges" role="img" aria-label="QR code to join room ${state.code}"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#121212"/></svg>`;
  box.append(h("figcaption", { class: "label" }, "scan to join · no typing"));
  return box;
}
function qrFull(svg) {
  const el = h("div", { class: "qr-full", onclick: () => el.remove() },
    h("span", { class: "eyebrow" }, "scan to join"), h("div", { class: "qr-full__code", html: svg }),
    h("span", { class: "code-box__code" }, state.code), h("span", { class: "muted" }, "Tap anywhere to close"));
  document.body.append(el);
}


// ---- Presentation Mode ------------------------------------------------------------------
// A big screen (TV, beamer, laptop on HDMI) that watches a room without playing: room code + QR,
// the bids, the big reveal with every die, the standings. Players keep using their phones.
const TV_SVG = '<svg viewBox="0 0 24 20" aria-hidden="true"><rect x="1.5" y="1.5" width="21" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7 19h10M12 15v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 6h4M6 9.5h7" stroke="#fc048c" stroke-width="2" stroke-linecap="round"/></svg>';
function tvIcon(cls = "") { const el = h("span", { class: `tv ${cls}` }); el.innerHTML = TV_SVG; return el; }
const presentUrl = (code) => `${location.origin}/?present=${code}${params.get("share") ? "&share=" + encodeURIComponent(params.get("share")) : ""}`;
const joinUrl = () => `${SHARE_BASE}${SHARE_BASE.includes("?") ? "&" : "?"}room=${state.code}`;
const shortUrl = (u) => { try { const x = new URL(u); return (x.host + x.pathname).replace(/\/$/, ""); } catch { return u; } };

// Chip in the phone lobby: open the room on a TV, and see whether a screen is connected.
function presentChip() {
  const on = (state.screens || 0) > 0;
  return h("div", { class: `present-chip ${on ? "is-on" : ""}` },
    tvIcon(),
    h("span", { class: "present-chip__txt" }, h("b", {}, "Presentation Mode"), h("span", { class: "muted" }, on ? " · screen connected" : " · show the game on a TV or beamer")),
    h("a", { class: "btn btn--ghost btn--small", href: presentUrl(state.code), target: "_blank", rel: "noopener" }, on ? "Open again" : "Open"));
}

// Presentation Mode always gets its own tab or window, so this one stays a player.
function openPresent() {
  const share = params.get("share") ? "&share=" + encodeURIComponent(params.get("share")) : "";
  const w = window.open(`${location.origin}/?present${share}`, "_blank");
  if (w) { try { w.opener = null; } catch {} } else toast("Pop-up blocked. Open " + location.host + "/?present in a new tab.", 5000);
}

function renderPresentSetup() {
  $app.replaceChildren();
  document.body.classList.add("is-home");
  const codeIn = h("input", { class: "input input--code", maxlength: 4, placeholder: "CODE", autocapitalize: "characters", autocomplete: "off", value: (params.get("room") || "").toUpperCase() });
  const go = async (code) => {
    code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 4) return toast("Room codes have 4 letters.");
    const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
    if (!res?.exists) return toast("Room not found. Check the code.");
    startPresent(code);
  };
  const create = async () => {
    const res = await fetch("/api/rooms", { method: "POST" }).then((r) => r.json()).catch(() => null);
    if (!res?.code) return toast("Couldn't open a room. Try again.");
    startPresent(res.code);
  };
  $app.append(h("section", { class: "screen" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "presentation mode"), h("button", { class: "link", onclick: () => renderHome() }, "Back")),
    h("div", { class: "logo" }, h("h1", { class: "logo__mark" }, h("img", { src: LOGO(), alt: "Paradice", width: 751, height: 291 }))),
    h("div", { class: "card home-join" },
      h("div", { class: "row" }, tvIcon("tv--lg"), h("p", { style: "margin:0" }, "Put this screen on a TV or beamer. It doesn't play and never sees anyone's dice: it shows the room code, whose turn it is, every bid, and the big reveal when someone calls BLUFF or EXACTLY. Everyone plays on their phone.")),
      h("button", { class: "btn", onclick: create }, "Open a new room on this screen"),
      h("div", { class: "divider pixel" }, "or show a room"),
      h("div", { class: "row" }, codeIn, h("button", { class: "btn btn--ghost", style: "width:auto;flex:none", onclick: () => go(codeIn.value) }, "Show")),
      h("p", { class: "muted", style: "font-size:13px;margin:0" }, "Tip: press F for fullscreen. The first player who joins becomes the host and starts the game."),
    ),
  ));
}

function startPresent(code) {
  session = { code, present: true };
  const u = new URL(location.href); u.searchParams.delete("room"); u.searchParams.set("present", code); history.replaceState(null, "", u);
  document.body.classList.add("is-present");
  Fx.setRole("screen");
  keepAwake();
  connect();
}

// Keep the TV from going to sleep while the game runs.
document.addEventListener("visibilitychange", () => { if (session?.present && document.visibilityState === "visible") keepAwake(); });
document.addEventListener("keydown", (e) => { if (session?.present && (e.key === "f" || e.key === "F") && !e.target.closest?.("input,textarea")) toggleFullscreen(); });



// ---- PARADICE screens --------------------------------------------------------------------
const byId = (id) => state.players.find((p) => p.id === id);
const nameOf = (id) => byId(id)?.name ?? "someone";
const sipLabel = (n) => `${n} sip${n === 1 ? "" : "s"}`;
const LOGO = () => `/img/paradice-logo.svg?v=${BUILD}`;
const now = () => Date.now() + clockOffset;
const rnd = () => state.round;
const FACE_WORD = { 1: "ones", 2: "twos", 3: "threes", 4: "fours", 5: "fives", 6: "sixes" };
const faceWord = (f, q = 2) => q === 1 ? FACE_WORD[f].slice(0, -1).replace(/sixe$/, "six") : FACE_WORD[f];
const bidText = (b) => `${b.q} × ${faceWord(b.f, b.q).toUpperCase()}`;
const chaos = () => state?.setup?.mode === "chaos";

// ---- dice ----------------------------------------------------------------------------------
// Four looks: pink pips on black, blue pips on black, black pips on pink, pink pips on blue.
const STYLES = [
  { name: "Midnight Pink", body: "#141414", hi: "#3a3a3a", pip: "#fc048c", edge: "#000" },
  { name: "Midnight Blue", body: "#141414", hi: "#3a3a3a", pip: "#00e0ff", edge: "#000" },
  { name: "Hot Pink", body: "#fc048c", hi: "#ff6cbc", pip: "#121212", edge: "#8a0350" },
  { name: "Riviera", body: "#00e0ff", hi: "#8ef3ff", pip: "#fc048c", edge: "#007f91" },
  { name: "Lagoon", body: "#00e0ff", hi: "#8ef3ff", pip: "#121212", edge: "#007f91" },
  { name: "Limoncello", body: "#ffd84a", hi: "#fff0a8", pip: "#fc048c", edge: "#b48a00" },
  { name: "Pearl", body: "#f4f1ea", hi: "#ffffff", pip: "#fc048c", edge: "#a9a49a" },
  { name: "Bubblegum", body: "#fc048c", hi: "#ff6cbc", pip: "#ffffff", edge: "#8a0350" },
];
const PIPS = {
  1: [[50, 50]], 2: [[28, 28], [72, 72]], 3: [[26, 26], [50, 50], [74, 74]], 4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]], 6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};
let dieN = 0;
// One die as SVG. v = 0 draws a blank (hidden) die. Ones are wild: the ace gets a big pip with a ring.
function dieSvg(v, style = 0) {
  const st = STYLES[style % STYLES.length];
  const id = "dg" + (++dieN);
  const pips = v ? PIPS[v].map(([x, y]) => v === 1
    ? `<circle cx="${x}" cy="${y}" r="15" fill="${st.pip}"/><circle cx="${x}" cy="${y}" r="21" fill="none" stroke="${st.pip}" stroke-width="3" opacity="0.6"/><circle cx="${x - 4}" cy="${y - 5}" r="4" fill="#fff" opacity="0.35"/>`
    : `<circle cx="${x}" cy="${y}" r="9" fill="${st.pip}"/><circle cx="${x - 2.4}" cy="${y - 3}" r="2.6" fill="#fff" opacity="0.3"/>`).join("") : "";
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${st.hi}"/><stop offset="0.45" stop-color="${st.body}"/><stop offset="1" stop-color="${st.body}"/></linearGradient></defs>`
    + `<rect x="3" y="6" width="94" height="92" rx="22" fill="${st.edge}"/><rect x="3" y="3" width="94" height="92" rx="22" fill="url(#${id})"/>`
    + `<rect x="9" y="8" width="82" height="80" rx="17" fill="none" stroke="#fff" stroke-opacity="0.12" stroke-width="2"/>${pips}</svg>`;
}
function dieEl(v, style, cls = "") {
  // null = a die its owner can't see (Blind Spot): blank with a question mark.
  const el = h("span", { class: `die ${cls} ${v === null ? "die--hidden" : ""}`, "data-v": v || "" });
  el.innerHTML = dieSvg(v, style);
  return el;
}
const styleOf = (pid) => byId(pid)?.style ?? 0;

// ---- shared bits ---------------------------------------------------------------------------
function hud(title = null) {
  const meP = me();
  return h("div", { class: "hud-wrap" },
    h("div", { class: "hud" },
      h("div", { class: "row hud__left" }, h("img", { class: "hud__logo", src: LOGO(), alt: "Paradice" }),
        title ? h("span", { class: "pixel muted hud__title" }, title) : null,
        chaos() ? h("span", { class: "chaos-chip" }, "pure chaos") : null),
      h("div", { class: "row" },
        isHost() && state.phase !== "lobby" && state.phase !== "final" ? h("button", { class: "btn btn--ghost btn--small", onclick: () => send({ t: "skip" }), title: "Host: skip to the next step" }, "skip >") : null,
        state.phaseEndsAt ? h("span", { class: "secs", "data-secs": "" }, "") : null,
        meP && rnd()?.seats.includes(meP.id) ? h("span", { class: "score-chip" }, `${meP.dice} 🎲`) : null,
      ),
    ),
    state.phaseEndsAt ? h("div", { class: "timer" }, h("div", { class: "timer__bar", "data-timer-bar": "" })) : null,
  );
}

// The table: every seat clockwise with avatar, dice left (as little cups), whose turn it is.
function seatsEl({ tv = false, showDice = null } = {}) {
  const r = rnd();
  return h("div", { class: `seats ${tv ? "seats--tv" : ""}`, style: `--n:${r.seats.length}` }, r.seats.map((id) => {
    const p = byId(id);
    if (!p) return null;
    const out = r.out.includes(id);
    const turn = (state.phase === "bid" || state.phase === "roll") && r.turn === id;
    const last = r.bid?.pid === id && state.phase === "bid";
    return h("div", { class: `seat ${out ? "is-out" : ""} ${turn ? "is-turn" : ""} ${id === state.me ? "is-me" : ""} ${last ? "is-last" : ""}`, "data-seat": id },
      h("span", { class: "seat__av" }, h("img", { src: avSrc(p.avatar), alt: "" }), out ? h("span", { class: "seat__x" }, "✕") : null,
        r.champion === id ? crownIcon("seat__crown") : null),
      h("span", { class: "seat__name" }, p.name),
      cardChips(id),
      r.glass?.[id]?.length ? h("span", { class: "seat__glass", title: "Glass Hand: on show for everyone" }, r.glass[id].map((v) => dieEl(v, p.style, "die--xs"))) : null,
      showDice && showDice[id]
        ? h("span", { class: "seat__dice" }, showDice[id].map((v) => dieEl(v, p.style, "die--xs")))
        : h("span", { class: "seat__n" }, out ? "out" : h("span", {}, h("b", {}, p.dice), ` di${p.dice === 1 ? "e" : "ce"}`)));
  }));
}

function bidBadge(b, { big = false } = {}) {
  if (!b) return h("div", { class: `bid bid--none ${big ? "bid--big" : ""}` }, h("span", { class: "bid__q" }, "No bid yet"));
  const p = byId(b.pid);
  return h("div", { class: `bid ${big ? "bid--big" : ""}` },
    h("span", { class: "bid__who" }, h("img", { src: avSrc(p?.avatar ?? "sin-alma"), alt: "" }), `${p?.name ?? "?"} bids${b.auto ? " (time's up)" : ""}`),
    h("span", { class: "bid__main" }, h("span", { class: "bid__q" }, `${b.q} ×`), dieEl(b.f, p?.style ?? 0, "die--bid"), h("span", { class: "bid__f" }, faceWord(b.f, b.q))));
}

// Pure Chaos cards played this hand: on show for the whole table.
function chaosEvents() {
  const ev = rnd()?.events ?? [];
  if (!ev.length) return null;
  return h("ul", { class: "chaosev" }, ev.slice(-2).map((e) => h("li", {}, e.text)));
}
function historyEl(limit = 6) {
  const r = rnd();
  const list = r.bids.slice(0, -1).slice(-limit).reverse();
  if (!list.length) return null;
  return h("ul", { class: "bidlog" }, list.map((b) => h("li", {}, h("img", { src: avSrc(byId(b.pid)?.avatar ?? "sin-alma"), alt: "" }), h("span", {}, nameOf(b.pid)), h("b", {}, bidText(b)))));
}

// ---- home ----------------------------------------------------------------------------------
function renderHome() {
  $app.replaceChildren();
  setBg(null);
  document.body.classList.add("is-home");
  document.body.classList.remove("is-chaos");
  const name = localStorage.getItem("pdice:name") || "";
  const presetCode = (params.get("room") || "").toUpperCase();
  const nameIn = h("input", { class: "input", id: "name", maxlength: 16, placeholder: "Your name", autocomplete: "nickname", value: name, enterkeyhint: "next" });
  const codeIn = h("input", { class: "input input--code", id: "code", maxlength: 4, placeholder: "CODE", autocapitalize: "characters", autocomplete: "off", value: presetCode, inputmode: "text" });
  const getName = () => {
    const n = nameIn.value.trim();
    if (!n) { toast("Pick a name first."); nameIn.focus(); return null; }
    return n;
  };
  $app.append(h("section", { class: "screen" },
    h("div", { class: "logo" },
      h("h1", { class: "logo__mark" }, h("img", { src: LOGO(), alt: "Paradice", width: 751, height: 291 })),
      h("p", { class: "logo__tag" }, "Roll. Bluff. ", h("b", {}, "Survive.")),
    ),
    h("div", { class: "card home-join" },
      h("label", { class: "label", for: "name" }, "Your name"),
      nameIn,
      presetCode
        ? h("button", { class: "btn", onclick: () => { const n = getName(); if (n) joinRoom(codeIn.value, n); } }, `Join table ${presetCode}`)
        : h("button", { class: "btn", onclick: () => { const n = getName(); if (n) createRoom(n); } }, "Open a table"),
      h("div", { class: "divider pixel" }, presetCode ? "or other code" : "or join one"),
      h("div", { class: "row" },
        codeIn,
        h("button", { class: "btn btn--ghost", style: "width:auto;flex:none", onclick: () => { const n = getName(); if (n) joinRoom(codeIn.value, n); } }, "Join"),
      ),
    ),
    h("details", { class: "card" },
      h("summary", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "How to play"), h("span", { class: "pixel muted" }, "+")),
      rulesList(),
    ),
    h("button", { class: "present-line", onclick: openPresent }, tvIcon(), h("span", {}, "On a TV or beamer? ", h("b", {}, "Presentation Mode"))),
    h("p", { class: "foot" }, h("a", { href: "https://sinalma.berlin", target: "_blank", rel: "noopener" }, "a sin alma game · sin in paradise")),
  ));
}

function rulesList() {
  return h("ol", { class: "steps", style: "margin-top:10px" },
    h("li", {}, h("span", { class: "pixel" }, "01"), h("span", {}, "Everyone starts with six dice and rolls under the cup. You only see your own.")),
    h("li", {}, h("span", { class: "pixel" }, "02"), h("span", {}, "Bid on the whole table: \"3 × fives\" means at least three fives among ALL dice. Ones are wild and count as any face.")),
    h("li", {}, h("span", { class: "pixel" }, "03"), h("span", {}, "Next player raises (more dice, or the same number with a higher face), or calls:")),
    h("li", {}, h("span", { class: "pixel" }, "!!"), h("span", {}, h("b", {}, "BLUFF"), ": all cups up. Bid was wrong, the bidder loses a die. Bid was right, the caller loses one.")),
    h("li", {}, h("span", { class: "pixel" }, "=="), h("span", {}, h("b", {}, "EXACTLY"), ": spot on and you win a die back. Off by any number and you lose one.")),
    h("li", {}, h("span", { class: "pixel" }, "04"), h("span", {}, "No dice left, you're out. Last one holding dice wins the round.")),
    h("li", {}, h("span", { class: "pixel" }, "★"), h("span", {}, h("b", {}, "ENHANCED"), ": after every hand you pick 1 of 3 cards. Pink blessings help, blue curses hurt, more stars = rarer. The further behind you are, the better your cards. Far ahead? You draw a curse.")),
  );
}

// ---- lobby -----------------------------------------------------------------------------
function setupCard() {
  const host = isHost();
  const st = state.setup;
  const seg = (opts, cur, key) => h("div", { class: "seg", role: "radiogroup" }, opts.map(([v, label]) =>
    h("button", { class: `seg__b ${String(cur) === String(v) ? "is-on" : ""}`, role: "radio", "aria-checked": String(String(cur) === String(v)), disabled: !host, onclick: () => { Fx.fx("select"); send({ t: "setup", [key]: v }); } }, label)));
  return h("div", { class: "card" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "game mode"), host ? null : h("span", { class: "label muted" }, "host picks")),
    h("div", { class: "modes" },
      [["normal", "Normal", "Classic rules", "The classic bluff game. Lose your last die and you're out."],
       ["chaos", "Pure Chaos", "High stakes", "Same rules, but knock someone out and you claim their last die. Soul claimed."]].map(([v, t, sub, txt]) =>
        h("button", { class: `mode mode--${v} ${st.mode === v ? "is-on" : ""}`, disabled: !host, "aria-pressed": String(st.mode === v), onclick: () => { Fx.fx("select"); send({ t: "setup", mode: v }); } },
          h("span", { class: "mode__t" }, t), h("span", { class: "pixel mode__sub" }, sub), h("span", { class: "mode__txt" }, txt)))),
    h("div", { class: "setup-row" }, h("span", { class: "label" }, "Cards"), seg([[false, "Classic"], [true, "Enhanced"]], !!st.cards, "cards")),
    h("p", { class: "muted", style: "font-size:13px;margin:0" }, st.cards
      ? "Enhanced: after every hand you draft a card. Blessings load your dice, transform faces or ban the bad ones. Too far ahead and you draw a curse instead."
      : "Classic: pure dice, pure bluff. No cards."),
    h("div", { class: "setup-row" }, h("span", { class: "label" }, "Rounds"), seg([[1, "Single"], [3, "Champ 3"], [5, "Champ 5"]], st.rounds, "rounds")),
    st.rounds > 1 ? h("p", { class: "muted", style: "font-size:13px;margin:0" }, "Championship: the round's champion starts the next one with an extra die, the first to fall with one less.") : null,
    h("div", { class: "setup-row" }, h("span", { class: "label" }, "Party rules"), seg([[true, "On"], [false, "Off"]], st.party, "party")),
    st.party ? h("p", { class: "muted", style: "font-size:13px;margin:0" }, "Knocked out = a sip. Worst championship = a shot. Not drinking? Water counts, passing is fine.") : null,
  );
}

function stylePicker() {
  const mine = me();
  return h("div", { class: "styles" }, STYLES.map((st, i) => {
    const by = state.players.find((p) => p.style === i && p.id !== state.me);
    return h("button", { class: `style ${mine?.style === i ? "is-on" : ""} ${by ? "is-taken" : ""}`, disabled: !!by, "aria-pressed": String(mine?.style === i), "aria-label": by ? `${st.name}, taken by ${by.name}` : st.name, onclick: () => { Fx.fx("clack"); send({ t: "style", style: i }); } },
      h("span", { class: "style__dice" }, dieEl(5, i, "die--sm"), dieEl(1, i, "die--sm")),
      h("span", { class: "style__name" }, by ? by.name : st.name));
  }));
}

function renderLobby() {
  const host = isHost();
  const players = state.players;
  const enough = players.filter((p) => p.connected).length >= 2;
  const shareUrl = joinUrl();
  const share = async () => {
    const data = { title: "Paradice", text: `Join my Paradice table ${state.code}. Roll. Bluff. Survive.`, url: shareUrl };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(shareUrl); toast("Invite link copied."); }
    } catch { /* cancelled */ }
  };
  const mine = me();
  const pick = ROSTER.find((a) => a.id === mine?.avatar) || ROSTER[0];
  return h("section", { class: "screen" },
    h("div", { class: "row", style: "justify-content:space-between" },
      h("span", { class: "eyebrow" }, state.gameNo ? "back at the table" : "take a seat"),
      h("button", { class: "link", onclick: () => leave() }, "Leave"),
    ),
    h("div", { class: "code-box" },
      h("span", { class: "label" }, "Table code"),
      h("span", { class: "code-box__code" }, state.code),
      qrBox(shareUrl),
      h("button", { class: "btn btn--ghost btn--small", onclick: share }, "Invite friends"),
    ),
    presentChip(),
    h("div", { class: "card select" },
      h("span", { class: "eyebrow" }, "Choose your player"),
      h("div", { class: "select__hero" },
        h("img", { class: "select__big", src: avSrc(pick.id), alt: pick.name }),
        h("div", {}, h("p", { class: "select__name" }, pick.name), h("p", { class: "muted" }, pick.tag), h("p", { class: "pixel select__you" }, `player · ${mine?.name ?? ""}`))),
      h("div", { class: "select__grid" }, ROSTER.map((a) => {
        const others = players.filter((p) => p.avatar === a.id && p.id !== state.me);
        return h("button", { class: `select__opt ${a.id === pick.id ? "is-on" : ""}`, "aria-label": a.name, "aria-pressed": String(a.id === pick.id), onclick: () => { Fx.fx("select"); send({ t: "avatar", id: a.id }); } },
          h("img", { src: avSrc(a.id), alt: "" }),
          others.length ? h("span", { class: "select__taken" }, others.map((o) => o.name[0].toUpperCase()).join("")) : null);
      })),
      h("span", { class: "label" }, "Your dice"),
      stylePicker(),
    ),
    h("div", { class: "card" },
      h("div", { class: "row", style: "justify-content:space-between" },
        h("span", { class: "label" }, `At the table · ${players.length}/${state.maxPlayers || 8}`),
        h("span", { class: "label" }, enough ? "ready" : "need 2+")),
      h("ul", { class: "players" }, players.map((p) =>
        h("li", { class: `player ${p.connected ? "" : "off"}` },
          avatar(p),
          h("span", { class: "player__name" }, p.name),
          dieEl(6, p.style, "die--xs"),
          p.bot ? h("span", { class: "player__tag player__tag--bot" }, "bot") : p.id === state.hostId ? h("span", { class: "player__tag" }, "host") : p.id === state.me ? h("span", { class: "player__tag" }, "you") : null,
          host && p.id !== state.me ? h("button", { class: "player__x", "aria-label": `Remove ${p.name}`, onclick: () => send({ t: "kick", pid: p.id }) }, "×") : null,
        ))),
      host && players.length < (state.maxPlayers || 8) ? h("button", { class: "btn btn--ghost btn--small add-bot", onclick: () => { Fx.fx("select"); send({ t: "addBot" }); } }, "+ Add a bot") : null,
      h("p", { class: "muted", style: "font-size:13px;margin:0" }, host ? "Seat order = join order, clockwise. Bots play by the odds. Tap × to send one home." : "Seat order = join order, clockwise."),
    ),
    setupCard(),
    h("div", { class: "card" }, h("span", { class: "label" }, "The rules"), rulesList()),
    h("div", { class: "sticky-cta" },
      host
        ? h("button", { class: "btn", disabled: !enough, onclick: () => send({ t: "start" }) }, enough ? "Roll the dice" : "Waiting for players")
        : h("p", { class: "pixel center muted", style: "text-align:center" }, "Waiting for the host to start…"),
    ),
  );
}

// ---- cards (Enhanced) ---------------------------------------------------------------
// Blessings are brand pink, curses brand blue. Stars show the rarity, like a trading card.
const RARITY = ["common", "uncommon", "rare", "epic", "legendary"];
const CAT_LABEL = { permanent: "Blessing", consumable: "Blessing · once", curse: "Curse" };
const stars = (n) => "★".repeat(n + 1);
// Hand-painted scene per card family (Blind Spot and Blind Faith each have their own).
function artFallback(e) { const img = e.currentTarget; if (!img.dataset.fb) { img.dataset.fb = "1"; img.src = `/img/cards/${img.closest(".pc--curse, .is-curse") ? "tunnel" : "loaded"}.webp?v=${BUILD}`; } }
const cardArt = (c) => `/img/cards/${c.id === "blindspot" || c.id === "blindfaith" ? c.id : c.family}.webp?v=${BUILD}`;
const cardSerial = (c) => { let x = 7; for (const ch of c.id) x = (x * 31 + ch.charCodeAt(0)) % 4096; return x.toString(16).toUpperCase().padStart(3, "0"); };
function playCard(c, { mini = false, tiny = false, on = false, onclick = null, deal = null } = {}) {
  const curse = c.category === "curse";
  const type = curse ? `Curse${c.hands ? ` · ${c.hands} hand${c.hands === 1 ? "" : "s"} left` : ""}` : CAT_LABEL[c.category];
  const el = h(onclick ? "button" : "div", { class: `pc ${curse ? "pc--curse" : "pc--power"} ${c.rarity >= 4 ? "pc--legend" : ""} ${mini ? "pc--mini" : ""} ${tiny ? "pc--tiny" : ""} ${on ? "is-on" : ""} ${deal != null ? "pc--deal" : ""}`, onclick, "aria-pressed": onclick ? String(on) : null, "aria-label": `${c.name}, ${RARITY[c.rarity]}. ${c.desc}` },
    h("span", { class: "pc__flip" },
      h("span", { class: "pc__face" },
        h("span", { class: "pc__art" }, h("img", { src: cardArt(c), alt: "", loading: "lazy", decoding: "async", onerror: artFallback }),
          h("span", { class: "pc__scan", "aria-hidden": "true" }), h("span", { class: "pc__hud", "aria-hidden": "true" }),
          h("span", { class: "pc__id", "aria-hidden": "true" }, `PDX-${cardSerial(c)}`)),
        h("span", { class: "pc__stars", "aria-hidden": "true" }, stars(c.rarity)),
        h("span", { class: "pc__txt" },
          h("span", { class: "pc__name" }, c.name),
          h("span", { class: "pc__type" }, `// ${type}`),
          h("span", { class: "pc__rule" }),
          h("span", { class: "pc__desc" }, c.desc))),
      h("span", { class: "pc__back", "aria-hidden": "true" })));
  if (deal != null) el.style.setProperty("--d", deal);
  return el;
}
// Everyone's cards lie open on the table (Phil 2026-12-19). Small thumbs at each seat, tap one to read it.
function cardChips(id) {
  const list = (rnd()?.cards?.[id] ?? []).filter((c) => c && c.id);
  if (!list.length) return null;
  return h("span", { class: "thumbs" }, list.map((c) => h("button", { class: `thumb ${c.category === "curse" ? "is-curse" : ""} ${c.rarity >= 4 ? "is-legend" : ""}`, "aria-label": `${nameOf(id)}: ${c.name}`, onclick: (e) => { e.stopPropagation(); peekCard(c, id); } },
    h("img", { src: cardArt(c), alt: "", onerror: artFallback }), h("span", { class: "thumb__s" }, stars(c.rarity)))));
}
function peekCard(c, owner) {
  document.querySelector(".peek")?.remove();
  Fx.fx?.("tap");
  const close = () => box.remove();
  const box = h("div", { class: "peek", role: "dialog", "aria-label": c.name, onclick: close },
    h("p", { class: "eyebrow peek__who" }, owner === state.me ? "your card" : `${nameOf(owner)}'s card`),
    playCard(c, { deal: 0 }),
    h("p", { class: "pixel muted" }, "tap to close"));
  document.body.append(box);
}
// Odds: my chance per die for each face, shown while picking a card (Phil: never the odds of a bid).
const pct = (p) => (p >= 1 ? "100%" : p >= 0.995 ? "99%" : p > 0 && p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);
function oddsEl(next = null) {
  const odds = state.odds;
  if (!odds) return null;
  const st = me()?.style ?? 0;
  const fair = odds.every((v) => Math.abs(v - 1 / 6) < 0.002);
  return h("div", { class: "card odds" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "your odds per die"), h("span", { class: "label muted" }, next ? "with this card" : fair ? "fair dice" : "with your cards")),
    h("div", { class: "odds__row" }, [1, 2, 3, 4, 5, 6].map((f) => {
      const now = odds[f - 1], then = next ? next[f - 1] : now;
      const diff = Math.round(then * 100) - Math.round(now * 100);
      return h("span", { class: `odds__f ${then === 0 ? "is-zero" : diff > 0 ? "is-up" : diff < 0 ? "is-down" : ""}` },
        dieEl(f, st, "die--xs"), h("b", {}, pct(then)), next && diff ? h("small", {}, `${diff > 0 ? "+" : ""}${diff}`) : null);
    })),
    h("p", { class: "odds__note muted" }, "Before twins, kings and other hand rules. Jokers count for every face."));
}
// My cards during a hand: one line, tap to read them.
function myCardsEl() {
  const mine = state.mine?.cards ?? [];
  if (!state.setup?.cards) return null;
  return h("details", { class: "card mycards", open: ui.cardsOpen || null, ontoggle: (e) => { ui.cardsOpen = e.target.open; } },
    h("summary", { class: "row mycards__sum" },
      h("span", { class: "eyebrow" }, "your cards"),
      mine.length ? h("span", { class: "mycards__icons" }, mine.map((c) => h("span", { class: `mycards__i ${c.category === "curse" ? "is-curse" : ""}` }, h("img", { src: cardArt(c), alt: "", onerror: artFallback })))) : h("span", { class: "muted" }, "none yet"),
      h("span", { class: "pixel muted" }, "+")),
    mine.length ? h("div", { class: "mycards__list" }, mine.map((c) => playCard(c, { mini: true }))) : h("p", { class: "muted" }, "You'll draft one after the hand."),
    state.mine?.hidden ? h("p", { class: "mycards__note" }, `${state.mine.hidden} of your dice ${state.mine.hidden === 1 ? "is" : "are"} hidden from you. They still count.`) : null,
    state.mine?.ghost != null ? h("p", { class: "mycards__note" }, "The die with the ghost may not be what it looks like. The real face counts.") : null);
}

// What my info cards told me this hand. Private to my phone.
function intelEl() {
  const list = (state.mine?.intel ?? []).filter((x) => x.text);
  if (!list.length) return null;
  return h("div", { class: "card intel" },
    h("span", { class: "eyebrow" }, "your cards this hand"),
    list.map((x) => h("div", { class: "intel__row" },
      h("span", { class: "intel__card" }, x.name),
      h("span", { class: "intel__text" }, x.text),
      x.dice?.length ? h("span", { class: "intel__dice" }, x.dice.map((v) => dieEl(v, byId(x.who)?.style ?? 0, "die--xs"))) : null)));
}

// ---- before the bidding: one-shot cards, aiming info cards -----------------------------------
const FACES_BID = [2, 3, 4, 5, 6];
function renderPrep() {
  const r = rnd();
  const mine = state.mine;
  const inRound = r.seats.includes(state.me) && !r.out.includes(state.me);
  const head = hud(`round ${r.no}${state.totalRounds > 1 ? "/" + state.totalRounds : ""} · hand ${r.hand}`);
  const waitingOn = Object.entries(r.prep || {}).filter(([, ready]) => !ready).map(([id]) => nameOf(id));
  if (!inRound || !mine?.prep || mine.prep.ready) {
    return h("section", { class: "screen" }, head, seatsEl(),
      h("div", { class: "card center roll-card" },
        h("p", { class: "roll-card__t" }, "Cards on the table"),
        h("p", { class: "muted" }, waitingOn.length ? `${waitingOn.join(", ")} ${waitingOn.length === 1 ? "is" : "are"} playing cards…` : "Locking the dice…")),
      inRound ? cupEl() : spectatorNote(), inRound ? intelEl() : null, inRound ? myCardsEl() : null);
  }
  const key = `${state.gameNo}:${r.no}:${r.hand}`;
  if (ui.prep?.key !== key) ui.prep = { key, die: null };
  const pp = ui.prep;
  const opps = r.active.filter((id) => id !== state.me);
  const cards = (mine.cards ?? []).filter((c) => (c.category === "consumable" && !c.trigger && !c.onTurn) || (c.info && c.target));
  const dice = state.myDice || [];
  const style = me()?.style ?? 0;
  const box = h("section", { class: "screen prep" }, head);
  const redrawPrep = () => { const el = renderPrep(); el.classList.add("no-anim"); box.replaceWith(el); };
  const oppPick = (c, cur, onpick, min = 1) => h("div", { class: "prep__opps" }, opps.map((id) => {
    const p = byId(id);
    const ok = (p?.dice ?? 0) >= min;
    return h("button", { class: `prep__opp ${cur === id ? "is-on" : ""}`, disabled: !ok, onclick: () => { Fx.fx("select"); onpick(id); } },
      h("img", { src: avSrc(p?.avatar ?? "sin-alma"), alt: "" }), h("span", {}, p?.name ?? "?"));
  }));
  const facePick = (cur, onpick) => h("div", { class: "prep__faces" }, FACES_BID.map((f) =>
    h("button", { class: `picker__face ${cur === f ? "is-on" : ""}`, "aria-label": FACE_WORD[f], onclick: () => { Fx.fx("select"); onpick(f); } }, dieEl(f, style, "die--sm"))));
  const rows = cards.map((c) => {
    const t = c.target || {};
    const body = [];
    let act = null;
    if (c.category !== "consumable") {
      // Info cards that work every hand: aim them (kept for the next hands).
      if (t.opp) body.push(oppPick(c, c.opp, (id) => send({ t: "aim", card: c.iid, opp: id }), c.family === "spy" ? 2 : 1));
      if (t.face) body.push(facePick(c.face, (f) => send({ t: "aim", card: c.iid, face: f })));
    } else if (c.family === "census") {
      body.push(facePick(pp.census, (f) => { pp.census = f; redrawPrep(); }));
      act = h("button", { class: "btn btn--small prep__btn", disabled: !pp.census, onclick: () => { Fx.fx("gain"); send({ t: "use", card: c.iid, face: pp.census }); } }, "Count them");
    } else if (c.family === "plague") {
      body.push(facePick(pp.plague, (f) => { pp.plague = f; redrawPrep(); }));
      act = h("button", { class: "btn btn--small prep__btn", disabled: !pp.plague, onclick: () => { Fx.fx("lose"); send({ t: "use", card: c.iid, face: pp.plague }); } }, "Spread it");
    } else if (c.family === "pickpocket") {
      body.push(oppPick(c, pp.pick, (id) => { pp.pick = id; redrawPrep(); }));
      act = h("button", { class: "btn btn--small prep__btn", disabled: !pp.pick, onclick: () => { Fx.fx("gain"); send({ t: "use", card: c.iid, opp: pp.pick }); } }, "Steal");
    } else if (c.family === "devil") {
      act = h("button", { class: "btn btn--small prep__btn", onclick: () => { Fx.fx("soul"); send({ t: "use", card: c.iid }); } }, "Sell your soul");
    } else if (c.family === "oracle") {
      body.push(oppPick(c, pp.oracle, (id) => { pp.oracle = id; redrawPrep(); }, 2));
      act = h("button", { class: "btn btn--small prep__btn", disabled: !pp.oracle, onclick: () => { Fx.fx("gain"); send({ t: "use", card: c.iid, opp: pp.oracle }); } }, "Look");
    } else if (t.die) {
      const sel = pp.die != null && dice[pp.die] != null;
      if (c.family === "manip") {
        const v = sel ? dice[pp.die] : null;
        act = h("div", { class: "row prep__manip" },
          h("button", { class: "btn btn--small prep__btn", disabled: !sel || v <= 1, onclick: () => { Fx.fx("gain"); send({ t: "use", card: c.iid, die: pp.die, dir: -1 }); pp.die = null; } }, "− 1"),
          h("button", { class: "btn btn--small prep__btn", disabled: !sel || v >= 6, onclick: () => { Fx.fx("gain"); send({ t: "use", card: c.iid, die: pp.die, dir: 1 }); pp.die = null; } }, "+ 1"));
      } else act = h("button", { class: "btn btn--small prep__btn", disabled: !sel, onclick: () => { Fx.fx("rattle"); send({ t: "use", card: c.iid, die: pp.die }); pp.die = null; } }, "Reroll it");
      body.push(h("p", { class: "muted prep__hint" }, sel ? "Die picked above." : "Tap one of your dice above."));
    } else {
      act = h("button", { class: "btn btn--small prep__btn", onclick: () => { Fx.fx(c.family === "fresh" ? "rattle" : "gain"); send({ t: "use", card: c.iid }); } }, c.family === "fresh" ? "Reroll all" : "Play it");
    }
    return h("div", { class: `card prep__card ${c.category === "consumable" ? "is-once" : ""}` },
      h("div", { class: "prep__top" }, playCard(c, { mini: true }), act),
      body);
  });
  const needDie = cards.some((c) => c.target?.die);
  box.append(
    h("div", { class: "draft__head" },
      h("span", { class: "eyebrow" }, "before the bidding"),
      h("p", { class: "draft__t" }, "Play your cards"),
      h("p", { class: "muted" }, "One-shot cards work now or never: dice lock when the bidding starts.")),
    h("div", { class: "card prep__dice" },
      h("span", { class: "eyebrow" }, "your dice"),
      h("div", { class: "prep__row" }, dice.map((v, i) => {
        const d = dieEl(v, style, `die--mine ${pp.die === i ? "is-picked" : ""} ${mine.ghost === i ? "die--ghost" : ""}`);
        if (!needDie || v == null) return d;
        return h("button", { class: "prep__die", "aria-pressed": String(pp.die === i), onclick: () => { pp.die = pp.die === i ? null : i; Fx.fx("tap"); redrawPrep(); } }, d);
      }))),
    intelEl() ?? "",
    ...rows,
    h("div", { class: "sticky-cta" }, h("button", { class: "btn", onclick: () => { Fx.fx("clack"); send({ t: "ready" }); } }, "Lock my dice")));
  return box;
}
function pPrep() {
  const r = rnd();
  const pr = Object.entries(r.prep || {});
  return pFrame("game", ovalTable([
    h("p", { class: "pres__headline" }, "Cards on the table"),
    h("p", { class: "pgame__meta" }, "One-shot cards and spies, then the dice lock."),
    h("p", { class: "pgame__turn" }, pr.filter(([, ready]) => !ready).map(([id]) => nameOf(id)).join(", ") || "Locking the dice…"),
  ]));
}

// Redraw the draft in place after a tap, without dealing the cards again.
function redraw() { const el = renderDraft(); el.classList.add("no-anim", "is-redraw"); return el; }
function renderDraft() {
  const r = rnd();
  const o = state.mine?.offer;
  const head = hud(`round ${r.no}${state.totalRounds > 1 ? "/" + state.totalRounds : ""} · card draft`);
  if (!o || o.done) {
    const took = o?.chose ? o.cards.find((c) => c.id === o.chose) : null;
    return h("section", { class: "screen" }, head,
      h("div", { class: "card center draft-wait" },
        took ? h("p", { class: "eyebrow" }, o.kind === "curse" ? "cursed" : "yours") : null,
        took ? playCard(took) : h("p", { class: "draft-wait__t" }, r.active.includes(state.me) ? "No draft for you this time." : "Card draft"),
        h("p", { class: "muted" }, "Waiting for the others to pick…")),
      draftStatus(),
      myCardsEl());
  }
  const key = `${state.gameNo}:${r.no}:${r.hand}`;
  if (ui.draft?.key !== key) ui.draft = { key, card: null, replace: null, dealt: false };
  const d = ui.draft;
  const curse = o.kind === "curse";
  const picked = o.cards.find((c) => c.id === d.card);
  const held = (state.mine?.cards ?? []).filter((c) => picked && c.category === picked.category);
  const full = picked && held.length >= (state.mine?.slots?.[picked.category] ?? 1);
  const box = h("section", { class: `screen draft ${curse ? "draft--curse" : ""}` }, head,
    h("div", { class: "draft__head" },
      h("span", { class: "eyebrow" }, curse ? "you're too far ahead" : o.bonus ? "spot on! bonus card" : r.hand === 0 ? "pick your opener" : "card draft"),
      h("p", { class: "draft__t" }, curse ? "Pick your poison" : o.bonus ? "Exactly bonus" : "Pick a blessing"),
      h("p", { class: "muted" }, curse ? "A curse lands no matter what. Choose the one you can play around." : "Take one, or pass. Your cards lie open on the table.")),
    h("div", { class: "draft__cards" }, o.cards.map((c, i) => playCard(c, { deal: ui.draft.dealt ? null : i, on: d.card === c.id, onclick: () => { d.card = c.id; d.replace = null; Fx.fx("select"); box.replaceWith(redraw()); } }))),
    h("p", { class: "draft__detail" }, picked ? [h("b", {}, picked.name), picked.desc] : "Tap a card to read it."),
    oddsEl(picked ? o.odds?.[picked.id] : null),
    full ? h("div", { class: "card draft__swap" },
      h("span", { class: "label" }, "Slots full. Give one up:"),
      h("div", { class: "draft__held" }, held.map((c) => playCard(c, { mini: true, on: d.replace === c.iid, onclick: () => { d.replace = c.iid; Fx.fx("tap"); box.replaceWith(redraw()); } })))) : null,
    h("div", { class: "sticky-cta draft__cta" },
      h("button", { class: `btn ${curse ? "btn--curse" : ""}`, disabled: !picked || (full && !d.replace), onclick: () => { Fx.fx(curse ? "lose" : "gain"); send({ t: "pick", card: d.card, replace: d.replace }); } },
        !picked ? "Tap a card" : full && !d.replace ? "Pick a card to give up" : curse ? `Take ${picked.name}` : `Take ${picked.name}`),
      curse ? null : h("button", { class: "btn btn--ghost", onclick: () => { Fx.fx("tap"); send({ t: "pass" }); } }, "Pass")),
  );
  // Deal once; taps redraw without dealing again.
  if (!ui.draft.dealt) { ui.draft.dealt = true; Fx.sfx("clack"); }
  return box;
}
// Who's still choosing. Public: blessing or curse, and how rare the pick was.
function draftStatus({ tv = false } = {}) {
  const r = rnd();
  const dr = r.draft || {};
  return h("div", { class: `dstat ${tv ? "dstat--tv" : ""}` }, r.seats.filter((id) => !r.out.includes(id)).map((id) => {
    const p = byId(id), x = dr[id];
    return h("div", { class: `dstat__p ${x?.kind === "curse" ? "is-curse" : ""} ${x?.done ? "is-done" : ""}` },
      h("img", { src: avSrc(p?.avatar ?? "sin-alma"), alt: "" }),
      h("span", { class: "dstat__name" }, p?.name ?? "?"),
      h("span", { class: "dstat__what" }, !x ? "no draft" : x.kind === "curse" ? (x.done ? `cursed ${stars(x.took ?? 0)}` : "draws a CURSE…") : x.done ? (x.took != null ? `took ${stars(x.took)}` : "passed") : x.bonus ? "EXACTLY bonus…" : "picking…"),
      cardChips(id));
  }));
}

// ---- my cup --------------------------------------------------------------------------------
// While the table rolls, the cup shakes. Then it lifts and the dice tumble out onto the table, faces still
// spinning, and land on what you rolled. Tap the cup to cover them again, tap again to peek.
function cupEl({ shaking = false } = {}) {
  const r = rnd();
  const dice = state.myDice || [];
  const key = `${state.gameNo}:${r.no}:${r.hand}`;
  let tumble = false;
  if (!shaking && ui.rolled !== key) { ui.rolled = key; ui.lift = key; tumble = true; }
  const lifted = ui.lift === key && !shaking;
  const style = me()?.style ?? 0;
  const box = h("div", { class: `cup ${lifted ? "is-lifted" : ""} ${shaking ? "is-shaking" : ""} ${tumble ? "is-pouring" : ""}`, "data-dyn": "cup" },
    h("div", { class: "cup__dice" }, dice.map((v, i) => {
      const d = dieEl(tumble ? 1 + Math.floor(Math.random() * 6) : v, style, `die--mine ${tumble ? "is-tumbling" : ""} ${state.mine?.ghost === i ? "die--ghost" : ""}`);
      d.style.setProperty("--i", i);
      if (tumble) {
        d.style.setProperty("--x", `${Math.round((Math.random() - 0.5) * 160)}px`);
        d.style.setProperty("--spin", `${(Math.random() < 0.5 ? -1 : 1) * (Math.random() < 0.5 ? 720 : 1080)}deg`);
        tumbleFaces(d, v, style, 520 + i * 90);
      }
      return d;
    })),
    h("button", { class: "cup__cup", "aria-label": lifted ? "Cover your dice" : "Lift the cup", disabled: shaking,
      onclick: () => { ui.lift = lifted ? null : key; Fx.fx(lifted ? "tap" : "clack"); box.replaceWith(cupEl()); } },
      h("span", { class: "cup__body" }), h("img", { class: "cup__mark", src: "/img/sa-stamp-pink.png", alt: "" }), h("span", { class: "cup__rim" }), h("span", { class: "cup__label pixel" }, shaking ? "rolling…" : lifted ? "" : "tap to peek")),
  );
  return box;
}
// Faces flicker while a die spins, then it lands on the real value.
function tumbleFaces(el, v, style, ms) {
  const t0 = performance.now();
  const step = () => {
    if (!el.isConnected && performance.now() - t0 > 50) return;
    if (performance.now() - t0 >= ms) { el.innerHTML = dieSvg(v, style); el.dataset.v = v ?? ""; el.classList.toggle("die--hidden", v === null); return; }
    el.innerHTML = dieSvg(1 + Math.floor(Math.random() * 6), style);
    setTimeout(step, 75);
  };
  step();
}

// ---- roll + bid --------------------------------------------------------------------------
function renderRoll() {
  const r = rnd();
  const inRound = r.seats.includes(state.me) && !r.out.includes(state.me);
  return h("section", { class: "screen" }, hud(`round ${r.no}${state.totalRounds > 1 ? "/" + state.totalRounds : ""} · hand ${r.hand}`),
    seatsEl(),
    h("div", { class: "card center roll-card" },
      h("p", { class: "roll-card__t" }, "Shake it!"),
      h("p", { class: "muted" }, `${r.total} dice on the table. ${nameOf(r.turn)} opens.`)),
    inRound ? cupEl({ shaking: true }) : spectatorNote(),
    inRound ? myCardsEl() : null,
  );
}

function spectatorNote() {
  const r = rnd();
  const out = r.out.includes(state.me);
  return h("div", { class: "card center" }, h("p", { class: "pixel muted" }, out ? "You're out this round. Watch them sweat." : "You joined mid-game. You're in from the next game."));
}

// Bid picker: number of dice + face. Starts at the smallest legal raise.
function bidPicker() {
  const r = rnd();
  const cur = r.bid;
  const total = r.total;
  const minFor = (f) => !cur ? 1 : f > cur.f ? cur.q : cur.q + 1;
  if (!ui.pick || ui.pick.key !== `${r.no}:${r.hand}:${r.bids.length}`) {
    // Default face: what I hold most of (ones count), else the current face.
    const mine = state.myDice || [];
    const has = (f) => mine.filter((d) => d === f || d === 1).length;
    const f = cur ? cur.f : [6, 5, 4, 3, 2].sort((a, b) => has(b) - has(a))[0];
    ui.pick = { key: `${r.no}:${r.hand}:${r.bids.length}`, f, q: Math.max(minFor(f), cur ? 0 : Math.max(1, has(f))) };
  }
  const pk = ui.pick;
  const box = h("div", { class: "picker" });
  const draw = () => {
    pk.q = Math.max(minFor(pk.f), Math.min(total, pk.q));
    const ok = pk.q <= total && pk.q >= minFor(pk.f);
    box.replaceChildren(...[
      h("div", { class: "picker__row" },
        h("button", { class: "picker__step", "aria-label": "Fewer dice", disabled: pk.q <= minFor(pk.f), onclick: () => { pk.q--; Fx.fx("tap"); draw(); } }, "−"),
        h("span", { class: "picker__q" }, h("b", {}, pk.q), " ×"),
        h("button", { class: "picker__step", "aria-label": "More dice", disabled: pk.q >= total, onclick: () => { pk.q++; Fx.fx("tap"); draw(); } }, "+")),
      h("div", { class: "picker__faces" }, [2, 3, 4, 5, 6].map((f) => {
        const legal = minFor(f) <= total;
        return h("button", { class: `picker__face ${pk.f === f ? "is-on" : ""}`, disabled: !legal, "aria-label": FACE_WORD[f], onclick: () => { pk.f = f; pk.q = Math.max(pk.q, minFor(f)); if (cur && f < cur.f && pk.q <= cur.q) pk.q = cur.q + 1; Fx.fx("select"); draw(); } },
          dieEl(f, me()?.style ?? 0, "die--sm"));
      })),
      h("button", { class: "btn btn--bid", disabled: !ok, onclick: () => { Fx.fx("bid"); send({ t: "bid", q: pk.q, f: pk.f }); } }, `Bid ${pk.q} × ${faceWord(pk.f, pk.q)}`),
      (() => {
        const rev = (state.mine?.cards ?? []).find((c) => c.family === "reverse");
        if (!rev || !cur || cur.pid === state.me || r.active.length < 3) return null;
        return h("button", { class: "btn btn--ghost btn--reverse", onclick: () => { Fx.fx("select"); send({ t: "use", card: rev.iid }); } }, "🔁 Reverse: ", nameOf(cur.pid), " raises own bid");
      })(),
      cur && cur.pid === state.me ? h("p", { class: "own-bid" }, "Reversed! Raise your own bid.") : null,
      cur && cur.pid !== state.me ? h("div", { class: "calls" },
        h("button", { class: "btn btn--call btn--bluff", onclick: () => { Fx.fx("call"); send({ t: "bluff" }); } }, "Bluff!"),
        h("button", { class: "btn btn--call btn--exact", onclick: () => { Fx.fx("call"); send({ t: "exactly" }); } }, "Exactly!", exactBonus(cur.q, total))) : null,
    ].filter(Boolean));
  };
  draw();
  return box;
}

// EXACTLY bonus (Enhanced): the rarer the hit, the better the bonus card. Public odds only: N dice, k in the bid, p = 1/3.
function exactBonus(k, N) {
  const th = state.mine?.exactlyBonus;
  if (!state.setup?.cards || !th) return null;
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (N - k + i)) / i;
  const pc = 100 * c * Math.pow(1 / 3, k) * Math.pow(2 / 3, N - k);
  let rar = Math.min(4, th.length + 1);
  for (let i = 0; i < th.length; i++) if (pc >= th[i]) { rar = i + 1; break; }
  return h("span", { class: "exact-bonus", title: "Bonus card if you hit it" }, `+ ${stars(rar)}`);
}

function renderBid() {
  const r = rnd();
  const myTurn = r.turn === state.me;
  const inRound = r.seats.includes(state.me) && !r.out.includes(state.me);
  return h("section", { class: `screen ${myTurn ? "is-myturn" : ""}` }, hud(`round ${r.no}${state.totalRounds > 1 ? "/" + state.totalRounds : ""} · hand ${r.hand}`),
    seatsEl(),
    h("div", { class: "card bid-card" },
      bidBadge(r.bid, { big: true }),
      h("p", { class: "muted bid-card__hint" }, `${r.total} dice on the table · ones are wild`),
      chaosEvents(),
      historyEl()),
    myTurn
      ? h("div", { class: "card card--pink turn-card" },
          h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "your move"),
            h("span", { class: "turn-card__mine" }, (state.myDice || []).map((v) => dieEl(v, me()?.style ?? 0, "die--xs")))),
          bidPicker())
      : h("div", { class: "card center wait-card" }, h("p", { class: "pixel" }, `${nameOf(r.turn)} is thinking…`)),
    inRound ? cupEl() : spectatorNote(),
    inRound ? intelEl() : null,
    inRound ? myCardsEl() : null,
  );
}

// ---- reveal ----------------------------------------------------------------------------------
// All cups up. Matching dice (the face or a one) light up one by one, the count ticks, then the verdict.
const HIT_MS = 170;
function revealBlock({ tv = false } = {}) {
  const r = rnd();
  const sh = r.show;
  if (!sh) return h("div");
  const f = sh.bid.f;
  let k = 0;
  const rows = r.seats.filter((id) => sh.dice[id]).map((id) => {
    const p = byId(id);
    return h("div", { class: `rv-row ${id === sh.caller ? "is-caller" : ""} ${id === sh.bidder ? "is-bidder" : ""}`, "data-seat": id },
      h("span", { class: "rv-row__who" }, h("img", { class: "rv-row__av", src: avSrc(p?.avatar ?? "sin-alma"), alt: "" }), h("span", {}, p?.name ?? "?")),
      h("span", { class: "rv-row__dice" }, sh.dice[id].map((v, i) => {
        const hit = v === f || v === 1;
        const g = sh.ghosts?.[id];
        const ghost = g && g.idx === i;
        const d = dieEl(v, p?.style ?? 0, `die--rv ${hit ? "is-hit" : "is-miss"} ${ghost ? "die--ghost" : ""}`);
        if (ghost && g.shown !== v) d.title = `Ghost: looked like ${g.shown}`;
        if (hit) d.style.setProperty("--d", `${600 + (k++) * HIT_MS}ms`);
        return d;
      })));
  });
  const verdictAt = 800 + sh.count * HIT_MS;
  const verdict = verdictText(sh);
  return h("div", { class: `reveal ${tv ? "reveal--tv" : ""}`, style: `--verdict:${verdictAt}ms` },
    h("div", { class: `call-banner call-banner--${sh.kind}` },
      h("span", { class: "call-banner__t" }, sh.kind === "bluff" ? "BLUFF!" : "EXACTLY!"),
      h("span", { class: "call-banner__sub" }, `${nameOf(sh.caller)}${sh.auto ? " (time's up)" : ""} on ${nameOf(sh.bidder)}'s `, h("b", {}, bidText(sh.bid)))),
    h("div", { class: "rv-rows" }, rows),
    h("div", { class: "rv-count" }, h("span", { class: "rv-count__n", "data-count": sh.count }, "0"), h("span", {}, ` ${faceWord(f, sh.count)} on the table`), h("span", { class: "muted" }, " (ones included)")),
    h("div", { class: `verdict ${sh.correct ? "is-yes" : "is-no"}` },
      h("p", { class: "verdict__t" }, verdict.title),
      h("p", { class: "verdict__sub" }, verdict.sub),
      sh.bonus ? h("p", { class: "verdict__bonus" }, `Bonus card for ${nameOf(sh.caller)}: ${stars(sh.bonus)} or better`) : null,
      sh.out ? h("p", { class: "verdict__out" }, `${nameOf(sh.out)} is out!${state.setup.party && rnd().sips?.[sh.out] ? " Take a sip." : ""}`) : null,
      sh.harvest ? h("p", { class: "verdict__bonus" }, `Soul Harvest: ${nameOf(sh.claimedBy)} reaps two dice.`) : null),
  );
}
function verdictText(sh) {
  if (sh.kind === "bluff") {
    if (sh.ricochet) return { title: "Ricochet!", sub: `Caught lying, but ${nameOf(sh.ricochet.from)}'s card bounced it: ${nameOf(sh.loser)} loses the die.` };
    if (sh.doubled) return { title: "Double down!", sub: `The bid holds and ${nameOf(sh.loser)} loses TWO dice.` };
    return sh.correct
      ? { title: "The bid holds.", sub: `${nameOf(sh.loser)} called it wrong and loses a die.` }
      : { title: "Caught lying!", sub: `${nameOf(sh.loser)} loses a die.` };
  }
  return sh.correct
    ? { title: "Spot on!", sub: `${nameOf(sh.caller)} wins a die.` }
    : { title: "Not exactly.", sub: `${nameOf(sh.caller)} loses a die.` };
}
// Count up as the dice light.
function runCount(root) {
  const el = root.querySelector("[data-count]");
  if (!el) return;
  const n = Number(el.dataset.count);
  for (let i = 1; i <= n; i++) setTimeout(() => { el.textContent = i; el.classList.remove("tick"); void el.offsetWidth; el.classList.add("tick"); if (state?.screen || i === n) Fx.sfx("tap"); }, 600 + (i - 1) * HIT_MS + 120);
}

function renderReveal() {
  const r = rnd();
  return h("section", { class: "screen" }, hud(`round ${r.no} · hand ${r.hand}`),
    seatsEl(),
    revealBlock());
}

// A laughing devil: pink face, horns, eyes squeezed shut, mouth wide open, tears of joy.
const DEVIL_SVG = `<svg viewBox="0 0 120 120" aria-hidden="true">
  <path d="M22 44 C10 30 12 12 22 4 C24 18 30 26 40 30Z" fill="#121212" stroke="#121212" stroke-width="3" stroke-linejoin="round"/>
  <path d="M98 44 C110 30 108 12 98 4 C96 18 90 26 80 30Z" fill="#121212" stroke="#121212" stroke-width="3" stroke-linejoin="round"/>
  <path d="M24 38 C18 28 18 18 22 10" fill="none" stroke="#ff6cbc" stroke-width="2.5" stroke-linecap="round" opacity="0.8"/>
  <circle cx="60" cy="66" r="44" fill="#fc048c" stroke="#121212" stroke-width="5"/>
  <ellipse cx="46" cy="40" rx="16" ry="9" fill="#ff8fca" opacity="0.6" transform="rotate(-20 46 40)"/>
  <path d="M30 46 L48 54" stroke="#121212" stroke-width="5" stroke-linecap="round"/><path d="M90 46 L72 54" stroke="#121212" stroke-width="5" stroke-linecap="round"/>
  <path d="M33 62 Q41 52 49 62" fill="none" stroke="#121212" stroke-width="5" stroke-linecap="round"/><path d="M71 62 Q79 52 87 62" fill="none" stroke="#121212" stroke-width="5" stroke-linecap="round"/>
  <path d="M31 70 C26 78 27 84 31 84 C35 84 35 78 31 70Z" fill="#00e0ff" stroke="#121212" stroke-width="2"/><path d="M89 70 C84 78 85 84 89 84 C93 84 93 78 89 70Z" fill="#00e0ff" stroke="#121212" stroke-width="2"/>
  <path d="M36 74 Q60 72 84 74 Q82 104 60 106 Q38 104 36 74Z" fill="#121212"/>
  <path d="M40 75 Q60 73 80 75 L79 81 Q60 79 41 81Z" fill="#fff"/>
  <path d="M46 98 Q60 88 74 98 Q66 105 60 105 Q54 105 46 98Z" fill="#ff6cbc"/>
</svg>`;
function devilEl(cls = "") { const el = h("span", { class: `devil ${cls}` }); el.innerHTML = DEVIL_SVG; return el; }

// NAUGHTY: someone called BLUFF on your bid and you were telling the truth. You got away with it.
function naughty(sh) {
  const p = byId(sh.bidder);
  const ov = h("div", { class: "naughty", "aria-live": "assertive" },
    h("div", { class: "naughty__burst" }, Array.from({ length: 14 }, (_, i) => { const b = h("i"); b.style.setProperty("--a", `${i * 360 / 14}deg`); b.style.setProperty("--k", i % 3); return b; })),
    h("div", { class: "naughty__av" }, p ? h("img", { src: avSrc(p.avatar), alt: "" }) : null, hornsIcon("naughty__horns")),
    h("p", { class: "naughty__t" }, "naughty!"),
    h("p", { class: "naughty__sub" }, h("b", {}, p?.name ?? "?"), " got away with it"));
  document.body.append(ov);
  Fx.sfx("naughty");
  if (!state.screen && sh.bidder === state.me) Fx.haptic("naughty");
  setTimeout(() => ov.classList.add("is-out"), 2600);
  setTimeout(() => ov.remove(), 3200);
}

// SOUL CLAIMED: Pure Chaos. The fallen player's last die flies across the table into the claimer's cup.
function soulClaimed(root, sh) {
  const from = root.querySelector(`[data-seat="${sh.out}"] img`) || root.querySelector(`[data-seat="${sh.out}"]`);
  const to = root.querySelector(`.seats [data-seat="${sh.claimedBy}"] img`) || root.querySelector(`[data-seat="${sh.claimedBy}"] img`);
  const ov = h("div", { class: "soul", "aria-live": "assertive" },
    h("div", { class: "soul__flash" }),
    devilEl("soul__devil"),
    h("p", { class: "soul__t" }, "SOUL", h("br"), "CLAIMED"),
    h("p", { class: "soul__sub" }, h("b", {}, nameOf(sh.claimedBy)), " takes ", h("b", {}, nameOf(sh.out)), "'s last die"));
  document.body.append(ov);
  document.body.classList.add("is-shake");
  setTimeout(() => document.body.classList.remove("is-shake"), 700);
  Fx.sfx("soul"); if (!state.screen) Fx.haptic("soul");
  from?.closest("[data-seat]")?.classList.add("is-claimed");
  if (from && to) {
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    const die = dieEl(1, styleOf(sh.out), "die--soul");
    const size = Math.max(36, Math.min(90, innerWidth * 0.08));
    Object.assign(die.style, { left: `${a.left + a.width / 2 - size / 2}px`, top: `${a.top + a.height / 2 - size / 2}px`, width: `${size}px`, height: `${size}px` });
    document.body.append(die);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    die.animate([
      { transform: "translate(0,0) scale(0.4) rotate(0)", opacity: 0, filter: "drop-shadow(0 0 0 #fc048c)" },
      { transform: "translate(0,-40px) scale(1.6) rotate(-200deg)", opacity: 1, filter: "drop-shadow(0 0 24px #fc048c)", offset: 0.3 },
      { transform: `translate(${dx * 0.5}px,${dy * 0.5 - 120}px) scale(1.9) rotate(-420deg)`, opacity: 1, filter: "drop-shadow(0 0 30px #00e0ff)", offset: 0.65 },
      { transform: `translate(${dx}px,${dy}px) scale(0.6) rotate(-720deg)`, opacity: 0.2, filter: "drop-shadow(0 0 40px #fc048c)" },
    ], { duration: 2200, delay: 500, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" });
    setTimeout(() => { to.closest("[data-seat]")?.classList.add("is-soul"); Fx.sfx("gain"); }, 2650);
    setTimeout(() => die.remove(), 2900);
  }
  setTimeout(() => ov.classList.add("is-out"), 3300);
  setTimeout(() => ov.remove(), 3900);
}

// ---- round end + final ---------------------------------------------------------------------
function standingsEl({ tv = false } = {}) {
  const champ = state.totalRounds > 1;
  return h("ol", { class: `standings ${tv ? "standings--tv" : ""}` }, state.standings.map((id, i) => {
    const p = byId(id);
    if (!p) return null;
    return h("li", { class: `stand ${id === state.me ? "is-me" : ""}` },
      h("span", { class: "pixel stand__pos" }, i + 1),
      h("img", { class: "stand__av", src: avSrc(p.avatar), alt: "" }),
      h("span", { class: "stand__name" }, p.name, i === 0 && p.wins ? crownIcon("stand__crown") : null),
      h("span", { class: "stand__v" }, champ ? `${p.wins} win${p.wins === 1 ? "" : "s"} · ${p.pts} pts` : `${p.pts} pts`),
      p.souls ? h("span", { class: "tag tag--soul" }, `${p.souls} soul${p.souls === 1 ? "" : "s"}`) : null);
  }));
}
function roundSummary({ tv = false } = {}) {
  const r = rnd();
  const w = byId(r.winner);
  const order = [r.winner, ...[...r.out].reverse().filter((id) => id !== r.winner)];
  const next = state.roundNo < state.totalRounds;
  return h("div", { class: `round-sum ${tv ? "round-sum--tv" : ""}` },
    h("div", { class: "winner" },
      w ? h("img", { class: "winner__av", src: avSrc(w.avatar), alt: "" }) : null,
      h("p", { class: "eyebrow" }, state.totalRounds > 1 ? `round ${r.no} champion` : "winner"),
      h("p", { class: "winner__name" }, w?.name ?? "?"),
      w ? h("div", { class: "winner__dice" }, (r.show?.dice?.[w.id] ?? [6]).map((v) => dieEl(v, w.style, "die--sm"))) : null),
    h("ol", { class: "falls" }, order.map((id, i) => byId(id) ? h("li", {},
      h("span", { class: "pixel" }, i + 1), h("img", { src: avSrc(byId(id).avatar), alt: "" }), h("span", {}, nameOf(id)),
      h("span", { class: "muted" }, i === 0 ? "last one standing" : i === order.length - 1 ? "first to fall" : `out ${order.length - i}${["th", "st", "nd", "rd"][order.length - i] ?? "th"}`),
      h("b", {}, `+${r.pts?.[id] ?? 0}`)) : null)),
    next && state.totalRounds > 1 ? h("p", { class: "muted next-note" }, `Next round: ${nameOf(r.winner)} starts with an extra die${r.out[0] && r.out[0] !== r.winner ? `, ${nameOf(r.out[0])} with one less` : ""}.`) : null,
  );
}
function renderRoundEnd() {
  return h("section", { class: "screen" }, hud(`round ${rnd().no} done`),
    h("div", { class: "card card--pink" }, roundSummary()),
    state.totalRounds > 1 ? h("div", { class: "card" }, h("span", { class: "eyebrow" }, "championship"), standingsEl()) : null);
}

function awards() {
  const ps = state.players.filter((p) => p.bluffs || p.exacts || p.pts || p.wins);
  const top = (fn, min = 1) => { const best = [...ps].sort((a, b) => fn(b) - fn(a))[0]; return best && fn(best) >= min ? best : null; };
  return [
    ["Lie Detector", top((p) => p.goodBluffs), (p) => `${p.goodBluffs} lie${p.goodBluffs === 1 ? "" : "s"} caught`],
    ["Sharpshooter", top((p) => p.goodExacts), (p) => `${p.goodExacts} exact hit${p.goodExacts === 1 ? "" : "s"}`],
    ["Soul Collector", top((p) => p.souls), (p) => `${p.souls} soul${p.souls === 1 ? "" : "s"} claimed`],
    ["Worst Poker Face", top((p) => p.lies), (p) => `caught lying ${p.lies}×`],
  ].filter(([, p]) => p);
}
function champBlock({ tv = false } = {}) {
  const w = byId(state.standings[0]);
  return h("div", { class: `winner ${tv ? "winner--tv" : ""}` },
    w ? h("img", { class: "winner__av", src: avSrc(w.avatar), alt: "" }) : null,
    h("p", { class: "eyebrow" }, state.totalRounds > 1 ? "paradice champion" : "winner"),
    h("p", { class: "winner__name" }, w?.name ?? "?"),
    w ? h("p", { class: "muted" }, state.totalRounds > 1 ? `${w.wins} round${w.wins === 1 ? "" : "s"} won · ${w.pts} pts` : "last one holding dice") : null);
}
function renderFinal() {
  const host = isHost();
  if (ui.confettiGame !== state.gameNo) { ui.confettiGame = state.gameNo; confetti(); }
  return h("section", { class: "screen" },
    h("div", { class: "logo logo--small" }, h("img", { class: "logo__small", src: LOGO(), alt: "Paradice" })),
    h("div", { class: "card card--pink" }, champBlock()),
    state.shot?.length ? h("div", { class: "card shot-card" }, h("span", { class: "eyebrow" }, "party rules"), h("p", {}, h("b", {}, state.shot.map(nameOf).join(" & ")), state.shot.length > 1 ? " take a shot. Worst championship." : " takes a shot. Worst championship."), h("p", { class: "muted", style: "font-size:13px" }, "Not drinking? Water or a pass is fine.")) : null,
    h("div", { class: "card" }, h("span", { class: "eyebrow" }, "standings"), standingsEl()),
    awards().length ? h("div", { class: "awards" }, awards().map(([t, p, line]) => h("div", { class: "award" }, h("img", { src: avSrc(p.avatar), alt: "" }), h("span", { class: "eyebrow" }, t), h("b", {}, p.name), h("span", { class: "muted" }, line(p))))) : null,
    h("div", { class: "sticky-cta" },
      host ? h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => send({ t: "start" }) }, "Play again"),
        h("button", { class: "btn btn--ghost", style: "width:auto", onclick: () => send({ t: "again" }) }, "Lobby"))
        : h("p", { class: "pixel muted", style: "text-align:center" }, "Waiting for the host…"),
      h("button", { class: "link", onclick: () => leave() }, "Leave the table")),
  );
}

// ---- Presentation Mode screens -------------------------------------------------------------------
// The TV never gets anyone's dice until a reveal.
function pBar() {
  const inGame = state.phase !== "lobby" && state.phase !== "final";
  const r = rnd();
  return h("header", { class: "pres__bar" },
    h("img", { class: "pres__logo", src: LOGO(), alt: "Paradice" }),
    inGame && r ? h("span", { class: "pres__round" }, `round ${r.no}${state.totalRounds > 1 ? "/" + state.totalRounds : ""} · hand ${r.hand}`) : h("span"),
    chaos() ? h("span", { class: "chaos-chip chaos-chip--tv" }, "pure chaos") : null,
    h("span", { class: "grow" }),
    state.phaseEndsAt && inGame ? h("span", { class: "pres__secs secs", "data-secs": "" }, "") : null,
    state.phase !== "lobby" ? h("span", { class: "pres__code" }, h("span", { class: "muted" }, shortUrl(SHARE_BASE) + " · "), h("b", {}, state.code)) : null,
    h("button", { class: "pres__fs", onclick: toggleFullscreen, title: "Fullscreen (F)", "aria-label": "Fullscreen" }, "⛶"),
  );
}
function pFrame(phase, ...stage) {
  return h("section", { class: `pres pres--${phase}` },
    pBar(),
    h("main", { class: "pres__stage" }, ...stage),
    state.phaseEndsAt && phase !== "lobby" ? h("div", { class: "timer pres__timer" }, h("div", { class: "timer__bar", "data-timer-bar": "" })) : null,
  );
}
function pLobby() {
  const players = state.players.filter((p) => p.connected);
  const host = byId(state.hostId);
  const qr = h("div", { class: "pres__qr" }); qr.innerHTML = qrSvg(joinUrl());
  const st = state.setup;
  return pFrame("lobby",
    h("div", { class: "pres__join" },
      h("span", { class: "eyebrow" }, "scan to join"),
      qr,
      h("span", { class: "pres__or muted" }, "or go to ", h("b", {}, shortUrl(SHARE_BASE)), " and enter"),
      h("span", { class: "pres__bigcode" }, state.code),
    ),
    h("div", { class: "pres__side" },
      h("div", { class: "row", style: "justify-content:space-between" },
        h("span", { class: "pres__h" }, state.gameNo ? "back at the table" : "the table"),
        h("span", { class: "pres__count" }, `${players.length}/${state.maxPlayers || 8}`)),
      players.length
        ? h("div", { class: "ptable" }, players.map((p) => h("div", { class: "ptable__seat" }, h("img", { src: avSrc(p.avatar), alt: "" }), h("span", {}, p.id === state.hostId ? "★ " : "", p.name, p.bot ? h("small", { class: "ptable__bot" }, " bot") : null), h("span", { class: "ptable__dice" }, [1, 2, 3, 4, 5, 6].map((v) => dieEl(((v * 7 + p.name.length) % 6) + 1, p.style, "die--xs"))))))
        : h("p", { class: "pres__empty muted" }, "Nobody at the table yet. Grab your phone and scan the code."),
      h("div", { class: "pres__info" },
        h("p", {}, players.length < 2 ? "Need 1 more to start (2 to 8 players)." : host ? `${host.name} starts the game from their phone.` : "Ready when you are."),
        h("p", { class: "muted" }, `${st.mode === "chaos" ? "Pure Chaos" : "Normal mode"}${st.cards ? " · Enhanced (cards)" : ""} · ${st.rounds === 1 ? "single round" : `championship, ${st.rounds} rounds`}${st.party ? " · party rules on" : ""}`),
      ),
    ),
  );
}
// The TV table: an oval with every player seated around it, their cup in their dice colours
// and their cards face up in front of them. The bid sits in the middle.
function ovalSeat(id, i, n, { rolling = false, showDice = null } = {}) {
  const r = rnd();
  const p = byId(id);
  if (!p) return null;
  const a = Math.PI / 2 + (i * 2 * Math.PI) / n; // first seat at the bottom, then clockwise
  const x = 50 + 41 * Math.cos(a), y = 50 + 33 * Math.sin(a);
  const out = r.out.includes(id);
  const turn = (state.phase === "bid" || state.phase === "roll") && r.turn === id;
  const st = STYLES[p.style % STYLES.length];
  const cards = (r.cards?.[id] ?? []).filter((c) => c && c.id);
  return h("div", { class: `oseat ${out ? "is-out" : ""} ${turn ? "is-turn" : ""} ${r.bid?.pid === id && state.phase === "bid" ? "is-last" : ""}`, style: `left:${x}%;top:${y}%;--cup:${st.body};--cuphi:${st.hi};--rim:${st.pip}`, "data-seat": id },
    h("span", { class: "oseat__pill" }, h("img", { src: avSrc(p.avatar), alt: "" }), h("b", {}, p.name), p.bot ? h("span", { class: "oseat__bot" }, "bot") : null,
      h("span", { class: "oseat__n" }, out ? "out" : `${p.dice}`), out ? null : dieEl(6, p.style, "die--xs"),
      r.champion === id ? crownIcon("oseat__crown") : null),
    showDice && showDice[id]
      ? h("span", { class: "oseat__dice" }, showDice[id].map((v) => dieEl(v, p.style, "die--xs")))
      : h("span", { class: `oseat__cup ${rolling && !out ? "is-shaking" : ""}` }, h("span", { class: "oseat__cupmark" }, "✦"), h("span", { class: "cup__rim" })),
    r.glass?.[id]?.length ? h("span", { class: "seat__glass", title: "Glass Hand: on show for everyone" }, r.glass[id].map((v) => dieEl(v, p.style, "die--xs"))) : null,
    cards.length ? h("span", { class: "oseat__cards" }, cards.map((c) => playCard(c, { tiny: true }))) : null);
}
function ovalTable(center, opts = {}) {
  const r = rnd();
  return h("div", { class: "oval" },
    h("div", { class: "oval__rail" }, h("div", { class: "oval__felt" })),
    h("div", { class: "oval__center" }, ...center),
    r.seats.map((id, i) => ovalSeat(id, i, r.seats.length, opts)));
}
function pGame() {
  const r = rnd();
  const rolling = state.phase === "roll";
  return pFrame("game", ovalTable([
    rolling ? h("p", { class: "pres__headline" }, "Shake your cups!") : bidBadge(r.bid, { big: true }),
    h("p", { class: "pgame__meta" }, `${r.total} dice on the table · ones are wild`),
    rolling ? null : h("p", { class: "pgame__turn" }, h("b", {}, nameOf(r.turn)), r.bid ? ": raise, BLUFF or EXACTLY?" : " opens the bidding"),
    chaosEvents(),
    rolling ? null : historyEl(3),
  ], { rolling }));
}
function pDraft() {
  const r = rnd();
  return pFrame("game",
    h("div", { class: "pdraft" },
      h("p", { class: "pres__headline" }, Object.values(r.draft || {}).some((x) => x.bonus) ? "Exactly bonus!" : r.hand === 0 ? "Pick your opener" : "Card draft"),
      h("p", { class: "pgame__meta" }, "Everyone picks on their phone. Far ahead? You draw a curse."),
      draftStatus({ tv: true })));
}
function pReveal() {
  return pFrame("reveal", h("div", { class: "preveal" }, seatsEl({ tv: true }), revealBlock({ tv: true })));
}
function pRoundEnd() {
  return pFrame("roundEnd",
    h("div", { class: "pres__cols" },
      h("div", { class: "pres__main" }, roundSummary({ tv: true })),
      state.totalRounds > 1 ? h("div", { class: "pres__aside" }, h("span", { class: "pres__h" }, "championship"), standingsEl({ tv: true })) : null));
}
function pFinal() {
  const reel = stageReel();
  if (reel) return reel;
  if (ui.confettiGame !== state.gameNo) { ui.confettiGame = state.gameNo; setTimeout(confetti, 200); }
  return pFrame("final",
    h("div", { class: "pres__cols" },
      h("div", { class: "pres__main" }, champBlock({ tv: true }),
        state.shot?.length ? h("p", { class: "pres__shot" }, `${state.shot.map(nameOf).join(" & ")}: shot time.`) : null,
        h("div", { class: "awards awards--tv" }, awards().map(([t, p, line]) => h("div", { class: "award" }, h("img", { src: avSrc(p.avatar), alt: "" }), h("span", { class: "eyebrow" }, t), h("b", {}, p.name), h("span", { class: "muted" }, line(p)))))),
      h("div", { class: "pres__aside" }, standingsEl({ tv: true }), h("p", { class: "muted" }, "The host can start a rematch from their phone."))));
}
function presentKey(s) {
  const r = s.round;
  const ppl = JSON.stringify(s.players.map((x) => [x.id, x.connected, x.name, x.avatar, x.style, x.dice]));
  return `P:${s.phase}:${s.gameNo}:${s.roundNo}:${r?.hand ?? 0}:${r?.bids.length ?? 0}:${r?.turn ?? ""}:${ppl}:${JSON.stringify(s.setup)}:${s.hostId}:${JSON.stringify(r?.draft ?? null)}:${JSON.stringify(r?.cards ?? null)}:${JSON.stringify(r?.prep ?? null)}`;
}
function renderPresent(prev) {
  const key = presentKey(state);
  if (key === screenKey) return;
  const samePhase = screenKey.split(":").slice(0, 5).join(":") === key.split(":").slice(0, 5).join(":");
  screenKey = key;
  document.body.classList.remove("is-home");
  document.body.classList.add("is-present");
  document.body.classList.toggle("is-present-lobby", state.phase === "lobby");
  tick.total = state.phaseEndsAt ? Math.max(1, state.phaseEndsAt - now()) : 1;
  const view = { lobby: pLobby, roll: pGame, prep: pPrep, draft: pDraft, bid: pGame, reveal: pReveal, roundEnd: pRoundEnd, final: pFinal }[state.phase];
  const el = view();
  if (samePhase) el.classList.add("no-anim");
  if (!samePhase) stageCut(el);
  $app.replaceChildren(el);
  el.start?.();
  afterRender(prev);
}

// ---- sound + haptics ---------------------------------------------------------------------
// The big screen carries Sin Radio and the public moments. Phones buzz for their own moments.
const fxMem = { tick: "", hurry: "", soul: "" };
function fxOnState(prev, s) {
  Fx.radio(true);
  const ph = s.phase, was = prev?.phase;
  const r = s.round, pr = prev?.round;
  const handKey = r ? `${s.gameNo}:${r.no}:${r.hand}` : "";
  const newHand = r && (!pr || pr.hand !== r.hand || pr.no !== r.no);
  if (s.screen) {
    const on = (l) => (l || []).filter((p) => p.connected).length;
    if (prev && ph === "lobby" && was === "lobby") {
      if (on(s.players) > on(prev.players)) Fx.sfx("join");
      else if (on(s.players) < on(prev.players)) Fx.sfx("leave");
    }
    if (ph === "roll" && (was !== "roll" || newHand)) Fx.sfx("rattle");
    if (ph === "bid" && was === "roll") Fx.sfx("clack");
    if (ph === "draft" && was !== "draft") Fx.sfx("select");
    if (ph === "draft" && r.draft && pr?.draft) for (const [id, x] of Object.entries(r.draft)) if (x.done && !pr.draft[id]?.done) Fx.sfx(x.kind === "curse" ? "lose" : "bid");
    if (ph === "bid" && r.bids.length > (pr?.bids.length ?? 0) && !newHand) Fx.sfx("bid");
    if (ph === "reveal" && was !== "reveal") { Fx.sfx("call"); revealSfx(s); }
    if (ph === "roundEnd" && was !== "roundEnd") { Fx.sfx("impact"); setTimeout(() => Fx.sfx("crown"), 600); }
    if (ph === "final" && was !== "final") { Fx.drop(); Fx.sfx("win", 0.9); }
    return;
  }
  const meP = s.players.find((p) => p.id === s.me);
  if (!meP || !r) return;
  if (ph === "roll" && (was !== "roll" || newHand) && r.active.includes(s.me)) Fx.fx("rattle");
  if (ph === "bid" && was === "roll" && r.active.includes(s.me)) Fx.fx("clack");
  if (ph === "draft" && was !== "draft" && s.mine?.offer) Fx.haptic(s.mine.offer.kind === "curse" ? "call" : "hurry");
  if (ph === "bid" && r.turn === s.me && (pr?.turn !== s.me || was !== "bid")) { Fx.haptic("hurry"); Fx.sfx("select"); }
  if (ph === "reveal" && was !== "reveal") { Fx.haptic("call"); revealSfx(s); }
  if (ph === "roundEnd" && was !== "roundEnd") setTimeout(() => Fx.fx(r.winner === s.me ? "win" : "reveal"), 400);
  if (ph === "final" && was !== "final") setTimeout(() => Fx.fx(s.shot?.includes(s.me) ? "shot" : "reveal"), 400);
  void handKey;
}
// Verdict sound once the count has run.
function revealSfx(s) {
  const sh = s.round?.show;
  if (!sh) return;
  const at = 800 + sh.count * HIT_MS;
  setTimeout(() => {
    if (s.screen) { Fx.sfx(sh.gainer ? "gain" : "lose"); return; }
    if (sh.gainer === s.me) Fx.fx("gain");
    else if (sh.loser === s.me) Fx.fx(sh.out === s.me ? "shot" : "lose");
    else Fx.sfx("reveal");
  }, at);
}
// Countdown: the big screen ticks through the last 5 seconds of a turn; my phone buzzes at 10 on my turn.
function fxTick(n) {
  if (!state || !state.phaseEndsAt || state.phase !== "bid") return;
  const r = rnd();
  const key = `${state.gameNo}:${state.roundNo}:${r.hand}:${r.bids.length}`;
  if (state.screen) {
    if (n >= 1 && n <= 5 && fxMem.tick !== key + n) { fxMem.tick = key + n; Fx.sfx(n === 1 ? "tickLast" : "tick"); }
    return;
  }
  if (r.turn === state.me && n === 10 && fxMem.hurry !== key) { fxMem.hurry = key; Fx.haptic("hurry"); }
}
function frame() { /* everything animates in CSS */ }

// After a screen is drawn: run the reveal count and, in Pure Chaos, the soul claim (once per showdown).
function afterRender() {
  if (state.phase !== "reveal") return;
  const r = rnd();
  const sh = r?.show;
  if (!sh) return;
  const key = `${state.gameNo}:${r.no}:${r.hand}`;
  if (fxMem.count !== key) { fxMem.count = key; runCount($app); }
  else { $app.querySelector(".reveal")?.classList.add("is-done"); const c = $app.querySelector("[data-count]"); if (c) c.textContent = c.dataset.count; }
  if (sh.kind === "bluff" && sh.correct && !sh.claimedBy && fxMem.naughty !== key) {
    fxMem.naughty = key;
    setTimeout(() => { if (state?.phase === "reveal") naughty(sh); }, 900 + sh.count * HIT_MS + 700);
  }
  if (sh.claimedBy && fxMem.soul !== key) {
    fxMem.soul = key;
    setTimeout(() => { if (state?.phase === "reveal") soulClaimed($app, sh); }, 900 + sh.count * HIT_MS + 900);
  }
}

// ---- render dispatch -----------------------------------------------------------------
function keyFor(s) {
  const r = s.round;
  const base = `${s.phase}:${s.gameNo}:${s.roundNo}:${r?.hand ?? 0}`;
  if (s.phase === "lobby") return base + ":" + JSON.stringify(s.players.map((x) => [x.id, x.connected, x.name, x.avatar, x.style])) + JSON.stringify(s.setup) + s.hostId + ":" + (s.screens || 0) + ":" + s.me;
  if (s.phase === "bid") return base + `:${r.bids.length}:${r.turn}:${s.hostId}:${r.events?.length ?? 0}:` + JSON.stringify(s.players.map((x) => [x.id, x.connected, x.dice])) + JSON.stringify(s.mine?.intel ?? null);
  if (s.phase === "prep") return base + `:${r.events?.length ?? 0}:` + JSON.stringify(r.prep) + JSON.stringify(s.myDice) + JSON.stringify(s.mine?.cards?.map((c) => [c.iid, c.opp, c.face])) + JSON.stringify(s.mine?.intel ?? null) + JSON.stringify(s.mine?.prep ?? null) + s.mine?.ghost;
  if (s.phase === "draft") return base + ":" + JSON.stringify(r.draft) + ":" + JSON.stringify(s.mine?.offer ? [s.mine.offer.done, s.mine.offer.chose] : null) + ":" + JSON.stringify(s.mine?.cards?.map((c) => c.iid));
  return base + ":" + s.hostId + ":" + JSON.stringify(s.players.map((x) => [x.id, x.connected, x.dice, x.pts]));
}
// Background: Positano at home, the beach table in the lobby, the table out of focus while playing.
function setBg(phase) {
  document.body.dataset.bg = !phase ? "home" : phase === "lobby" || phase === "final" ? "table" : "game";
  document.body.classList.toggle("is-chaos", !!phase && phase !== "lobby" && chaos());
}
function render(prev) {
  if (!state) return;
  setBg(state.phase);
  if (state.screen) return renderPresent(prev);
  const key = keyFor(state);
  if (key === screenKey) return;
  const prevPhase = screenKey.split(":").slice(0, 3).join(":");
  const newPhase = key.split(":").slice(0, 3).join(":");
  screenKey = key;
  document.body.classList.remove("is-home");
  tick.total = state.phaseEndsAt ? Math.max(1, state.phaseEndsAt - now()) : 1;
  const view = { lobby: renderLobby, roll: renderRoll, prep: renderPrep, draft: renderDraft, bid: renderBid, reveal: renderReveal, roundEnd: renderRoundEnd, final: renderFinal }[state.phase];
  const el = view();
  if (prevPhase === newPhase) el.classList.add("no-anim");
  // A TV is watching: phones get a reaction strip that throws emojis onto the big screen.
  if (state.screens && state.phase !== "lobby") el.append(Stage.reactBar((e) => send({ t: "react", e })));
  $app.replaceChildren(el);
  if (prevPhase !== newPhase) window.scrollTo({ top: 0 });
  afterRender(prev);
}

// ---- boot -----------------------------------------------------------------------------
const bootCode = (params.get("room") || "").toUpperCase();
const presentCode = (params.get("present") || "").toUpperCase().replace(/[^A-Z]/g, "");
const saved = bootCode && loadSession(bootCode);
// PARADICE sounds on top of the kit: dice cup rattle, dice landing, bid, calls, the chaos soul claim.
Fx.register({
  sounds: {
    rattle: (t, k) => { for (let i = 0; i < 9; i++) k.noise(t + i * 0.055 + Math.random() * 0.02, 0.04, 0.22, 1800 + Math.random() * 2200, 1200, 4); },
    clack: (t, k) => { for (let i = 0; i < 4; i++) { k.noise(t + i * 0.07 + Math.random() * 0.03, 0.05, 0.3, 3200, 900, 5); k.blip("triangle", 520 + Math.random() * 300, t + i * 0.07, 0.04, 0.06); } },
    bid: (t, k) => { k.blip("square", 660, t, 0.06, 0.1); k.blip("square", 990, t + 0.06, 0.09, 0.1); },
    call: (t, k) => { k.blip("sawtooth", 140, t, 0.35, 0.16, 70); k.noise(t, 0.3, 0.35, 400, 6000, 1.5); },
    gain: (t, k) => [784, 988, 1319, 1568].forEach((f, i) => k.blip("triangle", f, t + i * 0.07, 0.16, 0.12)),
    lose: (t, k) => { k.blip("square", 392, t, 0.14, 0.12, 330); k.blip("square", 262, t + 0.15, 0.3, 0.12, 196); },
    naughty: (t, k) => { k.blip("triangle", 523, t, 0.12, 0.12, 784); k.blip("triangle", 784, t + 0.12, 0.1, 0.12); k.blip("sine", 1568, t + 0.24, 0.35, 0.1, 1175); k.noise(t + 0.2, 0.3, 0.12, 4000, 9000, 3); },
    soul: (t, k) => { k.blip("sawtooth", 70, t, 1.4, 0.2, 35); k.noise(t, 1.2, 0.45, 200, 9000, 2); [1047, 1319, 1568, 2093].forEach((f, i) => k.blip("triangle", f, t + 0.9 + i * 0.09, 0.3, 0.12)); k.blip("sine", 120, t + 0.85, 0.7, 0.9, 30); },
  },
  patterns: { rattle: [18, 30, 18, 30, 18, 30, 18], clack: [10, 40, 25], bid: 14, call: [70, 40, 30], gain: [20, 40, 20, 40, 120], lose: [90, 50, 90], soul: [40, 30, 40, 30, 40, 30, 300], naughty: [30, 60, 30, 60, 120] },
});
Fx.register({ sounds: scene.sounds });
Backdrop.mount({ img: ".bg__home", scene, sfx: Fx.sfx, level: Fx.level }); // the start photo answers pointer and taps
Fx.mount();
Stage.mount({ level: Fx.level });
Fx.autoTap();
if (presentCode.length === 4) startPresent(presentCode);
else if (params.has("present")) renderPresentSetup();
else if (saved?.pid) { session = saved; connect(); }
else if (!bootCode) resumeLast();
else renderHome();
setInterval(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: "ping" })); }, 25000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && session && wantSocket && (!ws || ws.readyState >= 2)) { retry = 0; connect(); }
});
window.addEventListener("pageshow", (e) => { if (e.persisted && session && wantSocket && (!ws || ws.readyState >= 2)) { retry = 0; connect(); } });

// ---- TV stage (camera, lights, live reactions, moments of the night; see stage.js) ------
// stageMove(), stageOnState() and STAGE_GAME are this game's part; the rest is the same in every game.
const stagePlayer = (id) => state.players.find((p) => p.id === id);
const stageWho = (ids, s = state) => ids.map((id) => s.players.find((p) => p.id === id)).filter(Boolean).map((p) => ({ name: p.name, avatar: p.avatar }));
function stageCut(el) {
  const [move, flash, mood] = stageMove();
  Stage.mood(mood);
  if (move && !el.classList.contains("stg-reel")) Stage.cut(el, move, { flash });
}
function stageNight() {
  const key = `${STAGE_GAME}:${state.code}:${state.gameNo}`;
  if (ui.night?.key !== key) ui.night = Stage.night(key);
  return ui.night;
}
function stageOnReact(msg) {
  if (!state?.screen) return;
  Stage.react(stagePlayer(msg.pid), msg.e, avSrc);
  if (state.phase !== "lobby") stageNight().react(msg.e);
  const now = Date.now();
  if (now - (stageOnReact.at || 0) > 220) { stageOnReact.at = now; Fx.sfx("tap"); }
}
// Final on the TV: first the replay of the night's best moments, then the podium.
function stageReel() {
  const key = `${state.code}:${state.gameNo}`;
  if (ui.reelDone === key) return null;
  if (ui.reel?.key === key) return ui.reel;
  const night = stageNight();
  const best = night.reel(3).filter((m) => m.kind !== "pending");
  if (!best.length) { ui.reelDone = key; return null; }
  ui.reel = Stage.reel(best, { avatarSrc: avSrc, brand: STAGE_BRAND, onDone: () => { ui.reelDone = key; ui.reel = null; screenKey = ""; render(); } });
  ui.reel.key = key;
  return ui.reel;
}
const STAGE_GAME = "paradice";
const STAGE_BRAND = "paradice · tonight";
function stageMove() {
  const ph = state.phase;
  const move = { roll: "dolly", prep: "whip", draft: "pan", bid: "pan", reveal: "crash", roundEnd: "crane", final: "crane" }[ph];
  const mood = ph === "lobby" ? "off" : ph === "reveal" ? "spot" : ph === "final" ? "party" : "sweep";
  return [move, ph === "reveal" ? "pink" : null, mood];
}
// Every showdown is a moment: a liar caught, a spot-on EXACTLY, and a knockout are what people talk about later.
function stageOnState(prev, s) {
  const r = s.round;
  if (!r || !["bid", "reveal"].includes(s.phase)) return;
  const id = `${s.roundNo}:${r.hand}`;
  const night = stageNight();
  const eyebrow = `round ${s.roundNo} · hand ${r.hand + 1}`;
  if (s.phase === "bid") { if (prev?.phase !== "bid" || prev?.round?.hand !== r.hand) night.moment(id, { kind: "pending", eyebrow, title: "", text: "" }); return; }
  const sh = r.show;
  if (!sh || (prev?.phase === "reveal" && prev?.round?.hand === r.hand)) return;
  const bid = bidText(sh.bid);
  const call = sh.kind === "bluff" ? "BLUFF" : "EXACTLY";
  const text = `${nameOf(sh.caller)} called ${call} on ${nameOf(sh.bidder)}'s ${bid}. There were ${sh.count}.`;
  const out = sh.out ? ` · ${nameOf(sh.out)} is out` : "";
  const m = sh.kind === "bluff"
    ? sh.correct ? { kind: "holds", title: "the bid holds", people: [sh.bidder], drama: 1 } : { kind: "caught", title: `${nameOf(sh.bidder)} caught lying`, people: [sh.caller, sh.bidder], drama: 3 }
    : sh.correct ? { kind: "exact", title: `${nameOf(sh.caller)}: spot on`, people: [sh.caller], drama: 4 } : { kind: "missed", title: "not exactly", people: [sh.caller], drama: 0 };
  night.moment(id, { ...m, eyebrow: eyebrow + out, text, people: stageWho(m.people, s), drama: m.drama + (sh.out ? 2 : 0) });
}
