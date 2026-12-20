// TV as a stage: the Presentation Mode screen behaves like a live show.
// Camera cuts between phases, stage lights that pump with Sin Radio, live emoji reactions from the
// phones, and a highlight reel ("moments of the night") before the final podium.
// Game-agnostic and shared by all Sin Alma games: the game passes players, avatars and moments in.
// Part of the Sin Alma Game Kit: edit it there, never in a game.

export const EMOJI = ["😈", "🔥", "😂", "😱", "🍸", "💋"];
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const img = (src, cls = "") => { const i = el("img", cls); i.src = src; i.alt = ""; return i; };

// ---- stage layer (lights, flash, reaction lane), one per page --------------------------------
let ui = null;
export function mount({ level = () => 0 } = {}) {
  if (ui) return;
  const beams = el("div", "stg-lights", el("i", "stg-beam stg-beam--l"), el("i", "stg-beam stg-beam--r"), el("i", "stg-beam stg-beam--c"));
  const lane = el("div", "stg-lane");
  const flash = el("div", "stg-flash");
  const combo = el("div", "stg-combo");
  // Lights sit behind the game (so text stays crisp), reactions and flashes in front of it.
  const rig = el("div", "stg stg--rig", beams);
  const root = el("div", "stg", flash, lane, combo);
  rig.setAttribute("aria-hidden", "true"); root.setAttribute("aria-hidden", "true");
  document.body.append(rig, root);
  ui = { root, rig, lane, flash, combo, beams };
  // Lights breathe with the bass of whatever Sin Radio plays.
  if (!REDUCED) {
    let last = "";
    const pump = () => {
      requestAnimationFrame(pump);
      if (!document.body.classList.contains("is-present") || document.hidden) return;
      const v = Math.min(1, level() * 1.2).toFixed(2);
      if (v !== last) { last = v; rig.style.setProperty("--beat", v); root.style.setProperty("--beat", v); }
    };
    requestAnimationFrame(pump);
  }
}

/** Light mood: "off" (lobby), "sweep" (playing), "spot" (a reveal), "party" (final). */
export function mood(name) { if (ui) ui.rig.dataset.mood = name; }

/**
 * Camera move for a freshly rendered stage element. Moves:
 * dolly (push in from far), pan (slide in from the side), crash (punch-in + shake),
 * crane (drop in from above), whip (fast blur pan).
 */
export function cut(stageEl, move, { flash = null } = {}) {
  if (!stageEl || REDUCED) return;
  stageEl.classList.add("cam", `cam--${move}`);
  if (flash && ui) { ui.flash.dataset.c = flash; ui.flash.classList.remove("is-on"); void ui.flash.offsetWidth; ui.flash.classList.add("is-on"); }
}
/** Slow push-in while a countdown runs out (call every tick; cheap). */
export function tense(on) { document.body.classList.toggle("stg-tense", !!on); }

// ---- live reactions --------------------------------------------------------------------------
const recent = []; // [time, emoji] for combos
export function react(player, e, avatarSrc) {
  if (!ui || !EMOJI[e]) return;
  const emoji = EMOJI[e];
  const b = el("div", "stg-bubble", player?.avatar ? img(avatarSrc(player.avatar)) : null, el("span", "stg-bubble__e", emoji));
  b.style.left = `${4 + Math.random() * 88}%`;
  b.style.setProperty("--drift", `${(Math.random() - 0.5) * 16}vmin`);
  b.style.setProperty("--rot", `${(Math.random() - 0.5) * 30}deg`);
  b.style.animationDuration = `${3.2 + Math.random() * 1.4}s`;
  ui.lane.append(b);
  setTimeout(() => b.remove(), 5000);
  while (ui.lane.childElementCount > 40) ui.lane.firstElementChild.remove();
  // Combo: the same emoji 4+ times within 2.5 s fills the screen for a second.
  const now = Date.now();
  recent.push([now, e]);
  while (recent.length && now - recent[0][0] > 2500) recent.shift();
  const n = recent.filter((r) => r[1] === e).length;
  if (n >= 4 && n !== react.lastN) {
    react.lastN = n;
    ui.combo.textContent = `${emoji} ×${n}`;
    ui.combo.classList.remove("is-on"); void ui.combo.offsetWidth; ui.combo.classList.add("is-on");
    clearTimeout(react.t); react.t = setTimeout(() => (react.lastN = 0), 2500);
  }
}

/** Phone-side reaction strip. `send(i)` gets the emoji index. Throttled so a thumb can't spam. */
export function reactBar(send, { label = "react on the big screen" } = {}) {
  const bar = el("div", "react-bar", el("span", "react-bar__lbl", label));
  const row = el("div", "react-bar__row");
  EMOJI.forEach((e, i) => {
    const btn = el("button", "react-bar__btn", e);
    btn.type = "button";
    btn.setAttribute("aria-label", `React ${e}`);
    btn.setAttribute("data-fx-tap", "off");
    btn.addEventListener("click", () => {
      const now = Date.now();
      if (now - (reactBar.at || 0) < 450) return;
      reactBar.at = now;
      send(i);
      btn.classList.remove("is-pop"); void btn.offsetWidth; btn.classList.add("is-pop");
      navigator.vibrate?.(8);
    });
    row.append(btn);
  });
  bar.append(row);
  return bar;
}

// ---- moments of the night ------------------------------------------------------------------
// The screen collects moments while it watches (kept in sessionStorage, so a TV reload keeps them).
// heat = drama the game assigns + live reactions that came in while the moment was on screen.
export function night(key) {
  const sk = "stage:" + key;
  let data;
  try { data = JSON.parse(sessionStorage.getItem(sk) || "null"); } catch { data = null; }
  if (!data) data = { moments: [], cur: null };
  const save = () => { try { sessionStorage.setItem(sk, JSON.stringify(data)); } catch { /* full */ } };
  const find = (id) => data.moments.find((m) => m.id === id);
  return {
    key,
    /** Add or update a moment and make it the one reactions count towards. */
    moment(id, m) {
      const old = find(id);
      if (old) Object.assign(old, m, { reactions: old.reactions });
      else data.moments.push({ id, reactions: {}, drama: 0, ...m });
      data.cur = id; save();
    },
    /** Reactions count towards the current moment. */
    react(e) {
      const m = find(data.cur);
      if (!m) return;
      m.reactions[e] = (m.reactions[e] || 0) + 1; save();
    },
    heat(m) { return (m.drama || 0) + Object.values(m.reactions || {}).reduce((a, b) => a + b, 0); },
    /** Up to n moments for the reel: the hottest one last ("moment of the night"), one per kind. */
    reel(n = 3) {
      const ranked = [...data.moments].sort((a, b) => this.heat(b) - this.heat(a));
      const out = [], kinds = new Set();
      for (const m of ranked) { if (out.length >= n) break; if (kinds.has(m.kind) && out.length) continue; kinds.add(m.kind); out.push(m); }
      if (out.length < Math.min(n, ranked.length)) for (const m of ranked) { if (out.length >= n) break; if (!out.includes(m)) out.push(m); }
      return out.reverse();
    },
    get size() { return data.moments.length; },
  };
}

/**
 * Highlight reel element. Plays each moment as a short shot with its own camera move,
 * the last one as "moment of the night", then calls onDone (the game shows its podium).
 * moments: [{ eyebrow, title, text, people: [{ name, avatar }], reactions }]
 */
export function reel(moments, { avatarSrc, onDone, secs = 5, brand = "" }) {
  const wrap = el("section", "stg-reel");
  const head = el("div", "stg-reel__head", el("span", "stg-reel__tag", "● replay"), el("span", "stg-reel__brand", brand));
  const film = el("div", "stg-reel__film");
  const dots = el("div", "stg-reel__dots", moments.map(() => el("i")));
  wrap.append(head, film, dots);
  const moves = ["pan", "dolly", "crash"];
  let i = -1, timer = null;
  const show = () => {
    i++;
    if (i >= moments.length) { clearTimeout(timer); onDone?.(); return; }
    const m = moments[i];
    const best = i === moments.length - 1;
    const rx = Object.entries(m.reactions || {}).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const shot = el("article", `stg-shot ${best ? "stg-shot--best" : ""}`,
      el("span", "stg-shot__eyebrow", best ? "moment of the night" : m.eyebrow || "highlight"),
      best && m.eyebrow ? el("span", "stg-shot__sub", m.eyebrow) : null,
      el("h2", `stg-shot__title ${(m.title || "").length > 26 ? "is-long" : ""}`, m.title),
      m.text ? el("p", "stg-shot__text", m.text) : null,
      (m.people || []).length ? el("div", "stg-shot__people", m.people.slice(0, 8).map((p, k) => {
        const f = el("figure", "stg-shot__p", img(avatarSrc(p.avatar)), el("figcaption", "", p.name));
        f.style.animationDelay = `${0.5 + k * 0.12}s`;
        return f;
      })) : null,
      rx.length ? el("div", "stg-shot__rx", rx.map(([e, n]) => el("span", "", `${EMOJI[e] || ""} ${n}`))) : null,
    );
    film.replaceChildren(shot);
    dots.querySelectorAll("i").forEach((d, k) => d.classList.toggle("on", k <= i));
    cut(shot, best ? "crash" : moves[i % moves.length], { flash: best ? "pink" : null });
    timer = setTimeout(show, (best ? secs + 2 : secs) * 1000);
  };
  wrap.start = () => { if (i < 0) show(); };
  wrap.stop = () => clearTimeout(timer);
  return wrap;
}
