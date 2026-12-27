// Sin Alma game FX: Sin Radio (Phil's releases on shuffle), pixel sound effects, haptics and tactile gestures.
// Part of the Sin Alma Game Kit (github.com/djsinalma/sin-alma-game-kit). Edit it there, never in a game:
// games add their own sounds and vibration patterns with Fx.register({ sounds, patterns }).
//
// Sound needs one tap or key press first (browser autoplay rules); the big screen shows a "Click for sound" button.
// Settings (mute, music volume, effects volume, vibration) are remembered per device and per role:
// the big screen (Presentation Mode) plays the radio by default, phones only play effects unless turned up.
//
// Radio: a playlist JSON (see sinlash public/audio/radio.json) shuffled without repeats, crossfaded like a DJ set,
// with previous/next in the sound panel, on the keyboard (B / N) and on media keys / the lock screen.
// Station idents (playlist "idents"): a deep voice "You are listening to Sin Radio..." talks over the mix when the radio
// starts and at every `identEvery`-th automatic track change, with the music ducked underneath like a real station.
// The sound button is a little Sin Radio boombox: its speakers pump with the bass, its display shows the track.

const DEFAULTS = {
  screen: { muted: false, music: 0.7, sfx: 0.7, haptics: true },
  phone: { muted: false, music: 0, sfx: 0.5, haptics: true },
};
const XFADE = 5; // seconds of overlap between two tracks
const SKIP_FADE = 0.6; // seconds when someone presses next/previous

let role = "phone";
let s = load(role);
let ctx = null, master, musicBus, sfxBus, duckGain, sweep, tracksBus, talkGain, analyser;
let ui = null;
const DEBUG = (() => { try { return localStorage.getItem("sa-fx:debug") === "1"; } catch { return false; } })();
const log = (...a) => DEBUG && console.debug("[fx]", ...a);

function load(r) {
  try { return { ...DEFAULTS[r], ...JSON.parse(localStorage.getItem("sa-fx:" + r) || "{}") }; } catch { return { ...DEFAULTS[r] }; }
}
function save() { try { localStorage.setItem("sa-fx:" + role, JSON.stringify(s)); } catch { /* private mode */ } }
const curve = (v) => v * v; // sliders feel linear to the ear

// ---- audio graph ---------------------------------------------------------------------------
function ensureCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC({ latencyHint: "playback" });
  master = ctx.createGain();
  musicBus = ctx.createGain();
  duckGain = ctx.createGain();
  sweep = ctx.createBiquadFilter(); // highpass the radio for the reveal build-up, like a DJ filter sweep
  sweep.type = "highpass"; sweep.frequency.value = 10; sweep.Q.value = 0.9;
  sfxBus = ctx.createGain();
  const comp = ctx.createDynamicsCompressor(); // keeps stingers on top of loud masters from clipping
  comp.threshold.value = -6; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  tracksBus = ctx.createGain(); // the decks; the station ident goes straight into musicBus and stays on top
  talkGain = ctx.createGain(); // dips the tracks while the ident talks
  tracksBus.connect(talkGain).connect(musicBus);
  musicBus.connect(sweep).connect(duckGain).connect(master);
  analyser = ctx.createAnalyser(); analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.6; // drives the boombox speakers
  duckGain.connect(analyser);
  sfxBus.connect(master);
  master.connect(comp).connect(ctx.destination);
  applyLevels(true);
  ctx.onstatechange = () => { updateUnlock(); syncRadio(); };
  return ctx;
}
function applyLevels(now = false) {
  if (!ctx) return;
  const t = ctx.currentTime, tc = now ? 0.001 : 0.08;
  master.gain.setTargetAtTime(s.muted ? 0 : 1, t, tc);
  musicBus.gain.setTargetAtTime(curve(s.music) * 0.8, t, tc);
  sfxBus.gain.setTargetAtTime(curve(s.sfx), t, tc);
  duckGain.gain.setTargetAtTime(ducked ? 0.12 : 1, t, 0.25);
}
const musicOn = () => !s.muted && s.music > 0.001;

function unlock() {
  const c = ensureCtx();
  if (c && c.state !== "running") c.resume().catch(() => {});
  // iOS only unlocks media elements inside a tap: prime both decks once.
  if (decks.length === 0 && wantRadio && musicOn()) syncRadio();
}
["pointerdown", "keydown", "touchend"].forEach((ev) => addEventListener(ev, unlock, { capture: true, passive: true }));

// ---- Sin Radio -------------------------------------------------------------------------------
let radioUrl = "/audio/radio.json";
let playlist = null, playlistP = null;
let wantRadio = false; // the game wants music (we're in a room)
let ducked = false;
const decks = []; // two { audio, gain, track } so tracks can overlap
let deck = null; // the one playing now
const hist = []; // indexes played, in order
let at = -1; // position in hist
let bag = []; // shuffled indexes not played yet in this pass
let errors = 0;

function loadPlaylist() {
  if (!playlistP) {
    let url = radioUrl;
    try { url = localStorage.getItem("sa-fx:radio") || url; } catch { /* ignore */ } // local testing override
    const base = new URL(url, location.href);
    playlistP = fetch(base, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((p) => {
      playlist = {
        station: p?.station || "Sin Radio",
        tracks: (p?.tracks || []).map((t) => ({ ...t, url: new URL(t.src, base).href })),
        idents: (p?.idents || []).map((t) => ({ ...t, url: new URL(t.src, base).href })),
        identEvery: p?.identEvery || 3,
      };
      log("playlist", playlist.tracks.length);
      return playlist;
    });
  }
  return playlistP;
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function drawNext() {
  const n = playlist.tracks.length;
  if (!bag.length) {
    bag = shuffle([...Array(n).keys()]);
    // Never the same track twice in a row across passes.
    if (n > 1 && bag[0] === hist[hist.length - 1]) bag.push(bag.shift());
  }
  return bag.shift();
}
function makeDeck() {
  const audio = new Audio();
  audio.crossOrigin = "anonymous"; // the playlist is hosted by sinlash: CORS lets the other games route it through Web Audio
  audio.preload = "auto";
  audio.setAttribute("playsinline", "");
  const gain = ctx.createGain(); gain.gain.value = 0;
  ctx.createMediaElementSource(audio).connect(gain).connect(tracksBus);
  const d = { audio, gain, track: null, fading: false };
  audio.addEventListener("timeupdate", () => {
    if (d !== deck || d.fading || !audio.duration) return;
    if (audio.duration - audio.currentTime < XFADE + 0.3) next({ auto: true });
  });
  audio.addEventListener("ended", () => { if (d === deck) next({ auto: true }); });
  audio.addEventListener("error", () => {
    if (d !== deck) return;
    log("radio error", d.track?.id);
    if (++errors < 4) setTimeout(() => next({ auto: true }), 800);
  });
  audio.addEventListener("playing", () => { if (d === deck) errors = 0; });
  return d;
}
function fadeTo(d, value, secs) {
  const t = ctx.currentTime, g = d.gain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(value, t + secs);
}
// ---- station ident: the voice over the mix ----
const identBufs = new Map(); // url -> Promise<AudioBuffer|null>
let sinceIdent = 0, identN = 0, talking = null;
function identBuf(id) {
  if (!identBufs.has(id.url)) {
    identBufs.set(id.url, fetch(id.url).then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => b && new Promise((ok, no) => ctx.decodeAudioData(b, ok, no))).catch(() => null));
  }
  return identBufs.get(id.url);
}
function pickIdent() { // in turn: the full line when the radio comes on, then the next ones
  const ids = playlist?.idents || [];
  return ids.length ? ids[identN++ % ids.length] : null;
}
/** Play a station ident over the radio (the tracks dip under it). Resolves when it ends; skipped when the radio is off. */
export async function ident(delay = 0) {
  if (!ctx || talking || !(wantRadio && musicOn()) || ctx.state !== "running") return;
  const id = pickIdent();
  if (!id) return;
  talking = id;
  const buf = await identBuf(id);
  if (!buf || !(wantRadio && musicOn())) { talking = null; return; }
  const src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf; g.gain.value = id.gain ?? 1;
  src.connect(g).connect(musicBus);
  const t0 = ctx.currentTime + delay + 0.05, t1 = t0 + buf.duration, tg = talkGain.gain;
  tg.cancelScheduledValues(ctx.currentTime);
  tg.setValueAtTime(tg.value, ctx.currentTime);
  tg.linearRampToValueAtTime(0.3, t0 + 0.4);
  tg.setValueAtTime(0.3, t1 - 0.6);
  tg.linearRampToValueAtTime(1, t1 + 0.8);
  src.start(t0);
  sinceIdent = 0;
  log("ident", id.src);
  setTimeout(() => ui?.onAir(true), delay * 1000);
  return new Promise((done) => (src.onended = () => { talking = null; ui?.onAir(false); done(); }));
}

// Start a track on the free deck and fade the old one out.
function playIndex(i, secs) {
  const tr = playlist.tracks[i];
  if (!tr) return;
  if (decks.length < 2) decks.push(makeDeck(), makeDeck());
  const old = deck;
  const d = decks[0] === old ? decks[1] : decks[0];
  d.fading = false; d.track = tr;
  d.audio.src = tr.url;
  d.audio.currentTime = 0;
  d.gain.gain.cancelScheduledValues(ctx.currentTime);
  d.gain.gain.setValueAtTime(0, ctx.currentTime);
  d.audio.play().then(() => fadeTo(d, tr.gain ?? 1, secs)).catch((e) => log("play blocked", e?.name));
  deck = d;
  if (old) { old.fading = true; fadeTo(old, 0, secs); setTimeout(() => { if (old !== deck) old.audio.pause(); }, secs * 1000 + 100); }
  log("radio", tr.title);
  remember();
  mediaSession(tr);
  announce(tr);
  ui?.now();
}
function remember() { try { sessionStorage.setItem("sa-fx:radio", JSON.stringify({ id: deck?.track?.id })); } catch { /* ignore */ } }

async function syncRadio() {
  const on = wantRadio && musicOn() && ctx?.state === "running";
  if (!on) {
    if (deck && !deck.audio.paused) { const d = deck; fadeTo(d, 0, 0.4); setTimeout(() => { if (!(wantRadio && musicOn())) d.audio.pause(); }, 450); }
    ui?.now();
    return;
  }
  await loadPlaylist();
  if (!playlist.tracks.length || !(wantRadio && musicOn())) return;
  if (deck) {
    if (deck.audio.paused) { deck.audio.play().catch(() => {}); fadeTo(deck, deck.track.gain ?? 1, 0.8); }
    return;
  }
  if (starting) return; // several triggers can arrive at once (unlock, room join, slider)
  starting = true;
  next({ first: true }).finally(() => (starting = false));
}
let starting = false;

/** Skip to the next track (shuffled). */
export async function next(opts = {}) {
  if (!ctx) return;
  await loadPlaylist();
  if (!playlist.tracks.length) return;
  // Like a station: an ident when the radio comes on, then every few tracks, over the crossfade (never on a manual skip).
  if (opts.first || (opts.auto && ++sinceIdent >= playlist.identEvery)) ident(opts.first ? 0 : XFADE * 0.4);
  if (at < hist.length - 1) at++;
  else { hist.push(drawNext()); at = hist.length - 1; }
  playIndex(hist[at], opts.auto ? XFADE : opts.first ? 1.5 : SKIP_FADE);
}
/** Back to the start of the track, or to the previous track when it just started. */
export function prev() {
  if (!deck || !playlist) return;
  if (deck.audio.currentTime > 6 || at <= 0) { deck.audio.currentTime = 0; return; }
  at--;
  playIndex(hist[at], SKIP_FADE);
}
export const nowPlaying = () => (deck?.track && musicOn() && wantRadio ? { ...deck.track, station: playlist?.station } : null);
/** Bass level 0..1 of what the radio plays right now (for visuals). */
export function level() {
  if (!analyser || !nowPlaying() || ctx.state !== "running") return 0;
  const a = level.a || (level.a = new Uint8Array(analyser.frequencyBinCount));
  analyser.getByteFrequencyData(a);
  let sum = 0; for (let i = 1; i < 7; i++) sum += a[i]; // ~40-300 Hz at 44.1/48 kHz
  return Math.min(1, Math.max(0, (sum / 6 - 90) / 140));
}

function mediaSession(tr) {
  const ms = navigator.mediaSession;
  if (!ms || !window.MediaMetadata) return;
  try {
    ms.metadata = new MediaMetadata({ title: tr.title, artist: tr.artist, album: playlist.station, artwork: [{ src: new URL("/img/sa-favicon.png", location.href).href, sizes: "256x256", type: "image/png" }] });
    ms.setActionHandler("nexttrack", () => next());
    ms.setActionHandler("previoustrack", () => prev());
  } catch { /* unsupported action */ }
}
// The big screen flashes the track title when a new one starts, like a radio display.
function announce(tr) {
  if (role !== "screen" || !ui) return;
  ui.np.querySelector(".fx-np__t").textContent = tr.title;
  ui.np.querySelector(".fx-np__a").textContent = tr.artist;
  ui.np.hidden = false;
  ui.np.classList.remove("is-in"); void ui.np.offsetWidth; ui.np.classList.add("is-in");
  clearTimeout(announce.t);
  announce.t = setTimeout(() => (ui.np.hidden = true), 7000);
}

// ---- sound effects (8-bit, synthesized, no files) ----------------------------------------
function blip(type, f, t, d, peak, fEnd) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(sfxBus); o.start(t); o.stop(t + d + 0.02);
}
let noiseBuf = null;
function noise(t, d, peak, f0, f1, q = 1.2) {
  if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const c = noiseBuf.getChannelData(0); for (let i = 0; i < c.length; i++) c[i] = Math.random() * 2 - 1; }
  const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  n.buffer = noiseBuf; n.loop = true; f.type = "bandpass"; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + Math.min(0.02, d / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  n.connect(f).connect(g).connect(sfxBus); n.start(t); n.stop(t + d + 0.02);
}
const SFX = {
  tap: (t) => blip("square", 1320, t, 0.035, 0.08),
  select: (t) => { blip("square", 880, t, 0.05, 0.1); blip("square", 1320, t + 0.045, 0.06, 0.1); },
  lock: (t) => [660, 880, 1320].forEach((f, i) => blip("square", f, t + i * 0.06, 0.09, 0.13)),
  join: (t) => { blip("square", 988, t, 0.08, 0.14); blip("square", 1319, t + 0.08, 0.22, 0.14); },
  leave: (t) => blip("triangle", 660, t, 0.25, 0.15, 220),
  tick: (t) => blip("square", 1100, t, 0.03, 0.12),
  tickLast: (t) => blip("square", 1760, t, 0.06, 0.16),
  whoosh: (t) => noise(t, 0.35, 0.35, 300, 4000),
  riser: (t) => { noise(t, 0.75, 0.4, 300, 9000, 2); blip("sawtooth", 110, t, 0.75, 0.06, 880); },
  impact: (t) => { blip("sine", 160, t, 0.5, 0.9, 38); noise(t, 0.4, 0.5, 2500, 200, 0.7); },
  drop: (t) => { SFX.riser(t); SFX.impact(t + 0.75); },
  reveal: (t) => { noise(t, 0.25, 0.3, 600, 5000); [523, 784, 1047].forEach((f, i) => blip("square", f, t + 0.08 + i * 0.07, 0.12, 0.12)); },
  win: (t) => { [523, 659, 784, 1047].forEach((f, i) => blip("square", f, t + i * 0.11, 0.12, 0.14)); blip("square", 1047, t + 0.44, 0.5, 0.14); blip("triangle", 523, t + 0.44, 0.5, 0.2); },
  wrong: (t) => { blip("sawtooth", 196, t, 0.18, 0.12, 150); blip("sawtooth", 147, t + 0.2, 0.32, 0.12, 98); },
  shot: (t) => { for (let i = 0; i < 3; i++) { blip("square", 988, t + i * 0.24, 0.11, 0.12); blip("square", 740, t + i * 0.24 + 0.12, 0.11, 0.12); } },
  crown: (t) => [1319, 1568, 2093, 2637, 2093, 2637].forEach((f, i) => blip("triangle", f, t + i * 0.06, 0.18, 0.1)),
  drip: (t) => { blip("sine", 520, t, 0.09, 0.16, 1250); blip("sine", 760, t + 0.09, 0.12, 0.1, 1500); noise(t, 0.12, 0.1, 1800, 600, 2); },
  scratch: (t) => noise(t, 0.05, 0.12, 2500 + Math.random() * 2500, 1800, 3),
};

// ---- haptics ------------------------------------------------------------------------------
const PATTERNS = {
  tap: 8, select: 14, lock: [22, 40, 34], join: [15, 60, 15], tick: 6, hurry: [14, 90, 14],
  reveal: [30, 50, 30, 50, 90], win: [60, 40, 60, 40, 220], wrong: [80, 60, 120], shot: [220, 90, 220, 90, 220],
  crown: [20, 30, 20, 30, 20, 30, 140], scratch: 4, swipe: 18, drop: [10, 30, 10, 30, 10, 30, 160],
};
let iosTap = null; // iOS Safari has no vibrate(); tapping a native switch gives one haptic tick (iOS 18+), only inside a tap.
function iosTick() {
  if (!iosTap) {
    const id = "sa-fx-hap";
    const input = Object.assign(document.createElement("input"), { type: "checkbox", id });
    input.setAttribute("switch", "");
    const label = Object.assign(document.createElement("label"), { htmlFor: id });
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
    box.setAttribute("aria-hidden", "true");
    box.append(input, label); document.body.append(box);
    iosTap = label;
  }
  iosTap.click();
}
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// ---- public API ----------------------------------------------------------------------------
export function haptic(name) {
  if (!s.haptics || role === "screen") return;
  const p = PATTERNS[name] ?? name;
  try {
    log("haptic", name);
    if (navigator.vibrate) navigator.vibrate(p);
    else if (isIOS && navigator.userActivation?.isActive !== false) iosTick();
  } catch { /* not allowed here */ }
}

export function sfx(name, delay = 0) {
  if (s.muted || s.sfx <= 0.001 || !SFX[name]) return;
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  SFX[name](c.currentTime + 0.005 + delay);
  log("sfx", name);
}

/**
 * Game-specific sounds and vibration patterns, e.g.
 * Fx.register({ sounds: { boom: (t, k) => k.noise(t, 0.7, 0.55, 1800, 90, 0.8) }, patterns: { boom: [60, 30, 90] } }).
 * A sound gets (time, kit) where kit = { blip, noise, sfx } so it can build on the shared synth voices.
 */
export function register({ sounds = {}, patterns = {} } = {}) {
  const kit = { blip, noise, sfx: SFX };
  for (const [k, fn] of Object.entries(sounds)) SFX[k] = (t) => fn(t, kit);
  Object.assign(PATTERNS, patterns);
}

/** Feedback for something the player did: sound + vibration. */
export function fx(name) { sfx(name); haptic(name); }

/** Where the playlist lives (sinlash hosts it for all three games). Call before radio(true). */
export function setRadio(url) { if (url && url !== radioUrl) { radioUrl = url; playlistP = null; } }

/** Radio on while people are in a room, off on the home screen. */
export function radio(on) {
  if (wantRadio === !!on) return;
  wantRadio = !!on;
  syncRadio();
}

/** Reveal moment: the radio gets filtered down while a riser builds, then slams back with the impact. */
export function drop() {
  if (!ctx || ctx.state !== "running" || s.muted) return;
  sfx("drop");
  if (musicOn() && deck) {
    const t = ctx.currentTime, f = sweep.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(10, t);
    f.exponentialRampToValueAtTime(1400, t + 0.74);
    f.setValueAtTime(10, t + 0.76);
  }
}

/** Turn the radio way down while something else plays (e.g. a track-ID question). */
export function duck(on) {
  if (ducked === !!on) return;
  ducked = !!on;
  applyLevels();
}

export function setRole(r) {
  if (r === role || !DEFAULTS[r]) return;
  role = r;
  s = load(role);
  applyLevels();
  syncRadio();
  ui?.refresh();
}

export const settings = () => ({ ...s, role });
export function set(patch) {
  s = { ...s, ...patch };
  save();
  applyLevels();
  syncRadio();
  ui?.refresh();
}
export function toggleMute() { set({ muted: !s.muted }); }

// ---- sound control (floating button + panel) -------------------------------------------
const ICON_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor"/><path d="M16 9l6 6M22 9l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_PREV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2.5v14H6zM20 5v14L9.5 12z" fill="currentColor"/></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 5H18v14h-2.5zM4 5l10.5 7L4 19z" fill="currentColor"/></svg>';
// The Sin Radio boombox (the sound button). Pure HTML/CSS so it stays crisp from a phone corner to a TV.
const BOOMBOX = '<span class="fx-bb__ant" aria-hidden="true"></span><span class="fx-bb__handle" aria-hidden="true"></span>'
  + '<span class="fx-bb__body" aria-hidden="true"><span class="fx-bb__spk"><i></i></span>'
  + '<span class="fx-bb__mid"><span class="fx-bb__brand">sin radio</span><span class="fx-bb__lcd"><b class="fx-bb__led"></b><span class="fx-bb__txt"><span></span></span></span>'
  + '<span class="fx-bb__keys"></span></span>'
  + '<span class="fx-bb__spk"><i></i></span></span>';

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "html") e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

/** Mount the sound button once. Call after the page has a body. */
export function mount() {
  if (ui) return;
  // The boombox: tapping it opens the sound panel, its two transport keys skip back and forth.
  const box = el("div", { class: "fx-bb", html: BOOMBOX });
  const btn = el("button", { class: "fx-bb__open", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" });
  const key = (label, title, icon, fn) => el("button", { class: "fx-bb__key", type: "button", "aria-label": label, title, html: icon, "data-fx-tap": "off",
    onclick: (e) => { e.stopPropagation(); sfx("tap"); fn(); } });
  box.querySelector(".fx-bb__keys").append(key("Previous track", "Previous track (B)", ICON_PREV, () => prev()), el("i", { "aria-hidden": "true" }), key("Next track", "Next track (N)", ICON_NEXT, () => next()));
  box.prepend(btn);
  const lcd = box.querySelector(".fx-bb__txt > span");
  // Phones get a small glass pill (top right) instead of the boombox; the big screen keeps the boombox.
  const pillTxt = el("span", { class: "fx-pill__txt" }, "Radio");
  const pill = el("button", { class: "fx-pill", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": "Open sound settings" },
    el("span", { class: "fx-pill__dot", "aria-hidden": "true" }), pillTxt);
  const slider = (key, label) => {
    const input = el("input", { type: "range", min: "0", max: "100", step: "1", "aria-label": label });
    const val = el("span", { class: "fx-val pixel" });
    input.addEventListener("input", () => { set({ [key]: input.value / 100, muted: false }); if (key === "sfx") sfx("tap"); });
    return { row: el("label", { class: "fx-row" }, el("span", { class: "fx-lbl" }, label), input, val), input, val };
  };
  const music = slider("music", "Radio");
  const effects = slider("sfx", "Effects");
  const muteBtn = el("button", { class: "fx-mute", type: "button", onclick: () => toggleMute() });
  const hap = el("input", { type: "checkbox", class: "fx-check" });
  hap.addEventListener("change", () => { set({ haptics: hap.checked }); if (hap.checked) haptic("select"); });
  const hapRow = el("label", { class: "fx-row fx-row--check" }, el("span", { class: "fx-lbl" }, "Vibration"), hap);
  const title = el("span", { class: "fx-track__t" }), artist = el("span", { class: "fx-track__a" });
  const prevBtn = el("button", { class: "fx-skip", type: "button", "aria-label": "Previous track", title: "Previous track (B)", html: ICON_PREV, onclick: () => prev() });
  const nextBtn = el("button", { class: "fx-skip", type: "button", "aria-label": "Next track", title: "Next track (N)", html: ICON_NEXT, onclick: () => next() });
  const track = el("div", { class: "fx-track" }, el("span", { class: "fx-eq", "aria-hidden": "true" }, el("i"), el("i"), el("i")), el("div", { class: "fx-track__txt" }, title, artist), prevBtn, nextBtn);
  const hint = el("p", { class: "fx-now" });
  const panel = el("div", { class: "fx-panel", role: "dialog", "aria-label": "Sound settings", hidden: "" },
    el("div", { class: "fx-head" }, el("span", { class: "eyebrow" }, "sin radio"), muteBtn),
    track, hint, music.row, effects.row, hapRow);
  const unlockBtn = el("button", { class: "fx-unlock", type: "button", hidden: "", onclick: () => unlock() }, el("span", { html: ICON_ON }), " Click for sound");
  const np = el("div", { class: "fx-np", hidden: "", "aria-live": "polite" }, el("span", { class: "fx-np__k pixel" }, "sin radio · now playing"), el("span", { class: "fx-np__t" }), el("span", { class: "fx-np__a" }));
  const close = () => { panel.hidden = true; btn.setAttribute("aria-expanded", "false"); pill.setAttribute("aria-expanded", "false"); };
  const toggle = (e) => { e.stopPropagation(); panel.hidden = !panel.hidden; btn.setAttribute("aria-expanded", String(!panel.hidden)); pill.setAttribute("aria-expanded", String(!panel.hidden)); };
  btn.addEventListener("click", toggle);
  pill.addEventListener("click", toggle);
  document.addEventListener("click", (e) => { if (!panel.hidden && !panel.contains(e.target) && e.target !== btn && !pill.contains(e.target)) close(); });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest?.("input:not([type=range]):not([type=checkbox]),textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") close();
    const k = e.key.toLowerCase();
    if (k === "m") toggleMute();
    if (k === "n") next();
    if (k === "b") prev();
  });
  document.body.append(el("div", { class: "fx" }, np, unlockBtn, panel, box), pill);
  // Speakers pump with the bass while the radio plays (one rAF loop, idle when nothing plays or the tab is hidden).
  const pump = () => {
    const v = (document.hidden ? 0 : level()).toFixed(2);
    if (v !== pump.v) box.style.setProperty("--lvl", (pump.v = v));
    requestAnimationFrame(pump);
  };
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(pump);
  ui = {
    np, unlockBtn,
    onAir(on) { box.classList.toggle("is-onair", on); ui.now(); },
    refresh() {
      const off = s.muted || (s.music <= 0.001 && s.sfx <= 0.001);
      box.classList.toggle("is-off", off);
      btn.setAttribute("aria-label", off ? "Sound off. Open sound settings" : "Sound on. Open sound settings");
      btn.title = "Sound (M = mute, N = next track)";
      muteBtn.textContent = s.muted ? "Unmute" : "Mute all";
      muteBtn.classList.toggle("is-on", s.muted);
      music.input.value = Math.round(s.music * 100); music.val.textContent = s.music > 0.001 ? Math.round(s.music * 100) : "off";
      effects.input.value = Math.round(s.sfx * 100); effects.val.textContent = s.sfx > 0.001 ? Math.round(s.sfx * 100) : "off";
      panel.classList.toggle("is-muted", s.muted);
      hap.checked = !!s.haptics;
      hapRow.hidden = role === "screen" || (!navigator.vibrate && !isIOS);
      ui.now();
      updateUnlock();
    },
    now() {
      const np = nowPlaying();
      const txt = talking ? "on air · live from berlin" : np ? `${np.title} · ${np.artist}` : s.muted ? "muted" : !musicOn() ? "radio off" : "tune in";
      if (lcd.textContent !== txt) { lcd.textContent = txt; lcd.parentElement.classList.toggle("is-scroll", txt.length > 11); lcd.style.setProperty("--n", txt.length); }
      box.classList.toggle("is-playing", !!np);
      pill.classList.toggle("is-playing", !!np);
      pill.classList.toggle("is-off", s.muted || (s.music <= 0.001 && s.sfx <= 0.001));
      const pt = np ? np.title : s.muted ? "Muted" : "Radio";
      if (pillTxt.textContent !== pt) pillTxt.textContent = pt;
      track.hidden = !np;
      if (np) { title.textContent = np.title; artist.textContent = np.artist; }
      hint.textContent = np ? "" : s.muted ? "Muted." : !wantRadio ? "The radio starts when you join a room." : s.music <= 0.001
        ? (role === "phone" ? "The radio plays on the big screen. Turn it up to play it here too." : "Radio off.")
        : "Tuning in…";
    },
  };
  ui.refresh();
}
function updateUnlock() {
  if (!ui) return;
  // Only the big screen asks: nobody touches it, and it's the one with the radio.
  ui.unlockBtn.hidden = !(role === "screen" && !s.muted && (s.music > 0 || s.sfx > 0) && (!ctx || ctx.state !== "running"));
}
setInterval(updateUnlock, 1500);

// ---- tactile gestures --------------------------------------------------------------------
/**
 * Scratch card: covers `content` with a pink foil the player scratches off (like the shop's Sin Libre card).
 * Reveals by itself after `autoMs` (so nobody misses the info) and on Enter/Space or a double tap.
 */
export function scratch(content, { label = "scratch me", threshold = 0.45, autoMs = 0, onReveal } = {}) {
  const wrap = el("div", { class: "scratch", tabindex: "0", role: "button", "aria-label": `${label}. Press Enter to reveal.` });
  const canvas = el("canvas", { class: "scratch__foil", "aria-hidden": "true" });
  wrap.append(content, canvas);
  let done = false, drawing = false, last = null, moved = 0, ready = false;
  const g = canvas.getContext("2d");
  const paint = () => {
    const r = wrap.getBoundingClientRect();
    if (!r.width) return requestAnimationFrame(paint);
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    g.scale(dpr, dpr);
    const grad = g.createLinearGradient(0, 0, r.width, r.height);
    grad.addColorStop(0, "#fc048c"); grad.addColorStop(0.5, "#ff5cb6"); grad.addColorStop(1, "#b80066");
    g.fillStyle = grad; g.fillRect(0, 0, r.width, r.height);
    g.fillStyle = "rgba(255,255,255,.14)";
    for (let x = -r.height; x < r.width; x += 14) { g.beginPath(); g.moveTo(x, r.height); g.lineTo(x + r.height, 0); g.lineTo(x + r.height + 5, 0); g.lineTo(x + 5, r.height); g.fill(); }
    g.fillStyle = "#121212"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `${Math.max(10, Math.min(16, r.width / 22))}px "SA Pixel", monospace`;
    g.fillText(label.toUpperCase(), r.width / 2, r.height / 2);
    g.globalCompositeOperation = "destination-out";
    g.lineCap = g.lineJoin = "round"; g.lineWidth = Math.max(28, r.width / 9);
    ready = true;
  };
  requestAnimationFrame(paint);
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const cleared = () => {
    const { width: w, height: h } = canvas; const d = g.getImageData(0, 0, w, h).data; let n = 0, tot = 0;
    for (let i = 3; i < d.length; i += 4 * 24) { tot++; if (d[i] < 40) n++; }
    return n / tot;
  };
  const reveal = () => {
    if (done) return; done = true;
    wrap.classList.add("is-revealed"); wrap.removeAttribute("role"); wrap.setAttribute("aria-label", "");
    sfx("reveal"); haptic("reveal");
    setTimeout(() => canvas.remove(), 500);
    onReveal?.();
  };
  canvas.addEventListener("pointerdown", (e) => { if (!ready) return; drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing || done) return;
    const p = pos(e);
    g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke();
    moved += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p;
    if (moved > 40) { moved = 0; sfx("scratch"); haptic("scratch"); if (cleared() > threshold) reveal(); }
  });
  const up = () => { drawing = false; if (!done && ready && cleared() > threshold) reveal(); };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("dblclick", reveal);
  wrap.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); reveal(); } });
  if (autoMs) setTimeout(reveal, autoMs);
  wrap.reveal = reveal;
  return wrap;
}

/**
 * Swipe card: drag `card` left or right past the threshold to choose. Buttons stay as the accessible way.
 * Vibrates once when the card crosses the line, so you feel the choice before letting go.
 */
export function swipe(card, { onLeft, onRight, threshold = 90, disabled = false } = {}) {
  card.classList.add("swipe");
  if (disabled) return card;
  let x0 = null, y0 = 0, dx = 0, armed = 0, id = null;
  const set = (x, anim) => {
    card.style.transition = anim ? "transform .3s cubic-bezier(.2,.8,.2,1)" : "none";
    card.style.transform = x ? `translateX(${x}px) rotate(${x / 18}deg)` : "";
    card.dataset.lean = x > threshold * 0.5 ? "right" : x < -threshold * 0.5 ? "left" : "";
  };
  card.addEventListener("pointerdown", (e) => { if (e.button > 0) return; x0 = e.clientX; y0 = e.clientY; dx = 0; armed = 0; id = e.pointerId; });
  card.addEventListener("pointermove", (e) => {
    if (x0 == null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    if (Math.abs(dx) < 8 && Math.abs(e.clientY - y0) > 10) { x0 = null; set(0, true); return; } // scrolling
    if (Math.abs(dx) > 8 && !card.hasPointerCapture(id)) card.setPointerCapture(id);
    set(dx);
    const a = dx > threshold ? 1 : dx < -threshold ? -1 : 0;
    if (a && a !== armed) haptic("swipe");
    armed = a;
  });
  const end = () => {
    if (x0 == null) return; x0 = null;
    if (armed) {
      set(armed * (innerWidth + 200), true);
      fx("lock");
      setTimeout(() => (armed > 0 ? onRight : onLeft)?.(), 180);
    } else set(0, true);
  };
  card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
  return card;
}

/** Light tap feedback for every button in the game (call once). */
export function autoTap(root = document) {
  root.addEventListener("click", (e) => {
    const b = e.target.closest?.("button, a.btn, .chip, [data-fx-tap]");
    if (!b || b.disabled || b.closest(".fx") || b.dataset.fxTap === "off") return;
    fx("tap");
  }, true);
}
