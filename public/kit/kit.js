// Sin Alma Game Kit v2 · shared helpers of all Sin Alma party games (ES module).
// Edit it in github.com/djsinalma/sin-alma-game-kit, never inside a game (games get a copy in public/kit/).
//
//   import { h, toast, confetti, qrSvg, keepAwake, toggleFullscreen } from "/kit/kit.js?v=…";

/** Tiny DOM builder: h("button", { class: "btn", onclick }, "Start"). `html` only ever with static strings. */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

/** Short glass toast at the top. Needs <div id="toast" class="toast" role="status" hidden></div> in the page. */
export function toast(msg, ms = 2600) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = true; void el.offsetWidth; el.hidden = false; // restart the pop-in
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), ms);
}

/** Confetti over the whole screen, in brand colours plus the game's second accent. */
export function confetti(n = 80) {
  const a2 = getComputedStyle(document.documentElement).getPropertyValue("--a2").trim() || "#00e0ff";
  const colors = ["#fc048c", a2, "#ffffff", "#fc048c", "#ff3aa8"];
  const box = h("div", { class: "confetti", "aria-hidden": "true" });
  for (let i = 0; i < n; i++) {
    const s = h("i");
    s.style.left = Math.random() * 100 + "vw";
    s.style.background = colors[i % colors.length];
    s.style.animationDuration = 2.4 + Math.random() * 2.6 + "s";
    s.style.animationDelay = Math.random() * 0.9 + "s";
    s.style.transform = `rotate(${Math.random() * 360}deg)`;
    box.append(s);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 6500);
}

/** QR code as an SVG string (needs /kit/qrcode.js loaded as a classic script). */
export function qrSvg(text, label = "QR code to join") {
  if (typeof qrcode !== "function") return "";
  const qr = qrcode(0, "M"); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), q = 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + q * 2} ${n + q * 2}" shape-rendering="crispEdges" role="img" aria-label="${label.replace(/"/g, "")}"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#121212"/></svg>`;
}

/** Keep the screen awake (TV / beamer). */
export async function keepAwake() {
  try { keepAwake.lock = await navigator.wakeLock?.request("screen"); } catch { /* not supported */ }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
