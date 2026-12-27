// Living start photo: the picture behind the start screen answers the pointer and every tap next to the cards.
// A shader draws the game's own photo with depth (near things shift more than far ones), a light at the pointer, water
// that ripples, people or curtains that move. A second canvas on top holds sparks, glows and whatever a game throws.
// Each photo needs a map next to it (yard.webp -> yard-map.webp, made by scripts/backdrop-maps.py in the kit repo).
// Without WebGL, or on a device that is too slow, the still photo simply stays.
//
//   Backdrop.mount({ img: ".bg__home", scene, sfx: Fx.sfx, level: Fx.level });
//
// A scene (public/scene.js in each game) is plain data plus two hooks:
//   { torch: { color: [r, g, b], size, power }, amp, alive: "crowd" | "curtain", bpm,
//     photos: { yard: { lamps: [{ x, y, r, c, kind }], nod: [x, y, size, strength], split: [xTop, xBottom], ... } },
//     tick(s, dt), click(s, x, y) -> name of the sound to play, gain (how strongly lights flare, for bright photos),
//     egg: { life, sound, start(s), draw(s, k, dt) } }
// The egg is the hidden animation: rest the pointer on one of the photo's `eggs` ([x, y, r]) or tap it, and draw runs for
// `life` seconds with k from 0 to 1. A tiny glint now and then gives the spot away.
// All positions are fractions of the photo (0..1, y down). `s` is the stage object below.
// `?backdrop` in the address keeps it running on slow machines (for tests).

const VERT = "attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}";
const FRAG = `precision highp float;
varying vec2 v;
uniform sampler2D photo,map,field;
uniform vec4 crop,torch,nod;
uniform vec4 rings[8];
uniform vec3 tint,flash;
uniform vec2 look,split;
uniform float t,amp,asp,beat,curtain,side,swap;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  vec2 uv=crop.xy+v*crop.zw,o=look*amp*vec2(1.,asp);
  float d=texture2D(map,uv).r;
  d=texture2D(map,uv+o*(d-.45)).r;
  vec2 p=uv+o*(d-.45);
  vec3 m=texture2D(map,p).rgb,f=texture2D(field,uv).rgb;
  // people jump to the beat, higher where something is going on; curtains sway
  float ph=noise(p*vec2(asp,1.)*mix(46.,15.,d));
  float hop=abs(sin(3.14159*(beat+ph*1.3)));
  p.y+=(1.-curtain)*m.g*hop*(.0016+f.b*.017)*(.35+d);
  p.x+=curtain*m.g*(.0012+f.b*.011)*sin(uv.x*85.+uv.y*6.-t*2.4)*smoothstep(0.,.45,uv.y);
  vec2 nq=(uv-nod.xy)*vec2(asp,1.)/max(nod.z,.001);
  p.y+=nod.w*exp(-dot(nq,nq)*1.5)*(.5+.5*sin(6.28318*beat));
  // water
  p+=m.b*vec2(.0011*sin(uv.y*240.+t*2.3+2.*sin(uv.x*26.+t*.7)),.0008*sin(uv.x*90.+t*1.7));
  float glint=0.;vec2 push=vec2(0.);
  for(int i=0;i<8;i++){
    vec4 r=rings[i];
    if(r.w>.001){vec2 q=(uv-r.xy)*vec2(asp,2.1);float l=length(q),e=l-r.z,g=exp(-e*e*700.)*r.w,w=sin(e*170.)*g;push+=q/max(l,.002)*w;glint+=w;}
  }
  p+=push*m.b*.0075;
  vec3 c=texture2D(photo,p).rgb;
  float hot=smoothstep(.45,.95,max(c.r,max(c.g,c.b)));
  // light: a soft lamp at the pointer, lamps that flare or go out
  vec2 tq=(uv-torch.xy)*vec2(asp,1.);
  float k=exp(-dot(tq,tq)/(torch.w*torch.w))*torch.z;
  vec3 base=c;
  c+=base*tint*k*(.75+1.1*hot)+tint*k*.025;
  c+=base*f.r*(.22+1.5*hot);
  c=mix(c,base*vec3(.16,.13,.16),f.g);
  c+=(glint*.38+abs(glint)*.1)*m.b*(base+.14);
  if(split.x>0.){float e=smoothstep(-.012,.012,uv.x-mix(split.x,split.y,uv.y))*2.-1.;c*=1.+.24*side*e*(side*e>0.?1.:1.35);}
  if(swap>.001){float e=smoothstep(-.012,.012,uv.x-mix(split.x,split.y,uv.y)),l=dot(c,vec3(.35,.5,.15));c=mix(c,mix(vec3(1.05,.07,.22),vec3(.2,1.05,1.3),e)*(l*l*.75+l*.35+.02),swap);}
  c+=flash*(base+.12);
  gl_FragColor=vec4(c,1.);
}`;

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const css = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

/** Soft round light as a sprite, one per colour. */
const sprites = new Map();
function sprite(color) {
  const key = color.join();
  if (!sprites.has(key)) {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, css(color, 1)); r.addColorStop(0.25, css(color, 0.55)); r.addColorStop(0.6, css(color, 0.14)); r.addColorStop(1, css(color, 0));
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); sprites.set(key, c);
  }
  return sprites.get(key);
}

export const GLITTER = [[252, 4, 140], [0, 224, 255], [255, 214, 120], [255, 255, 255]];

export function mount({ img, scene, sfx = () => {}, level = () => 0 }) {
  const photoEl = document.querySelector(img), root = photoEl?.closest(".bg");
  if (!root) return null;
  const glc = document.createElement("canvas"), fxc = document.createElement("canvas");
  const gl = glc.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
  const g = fxc.getContext("2d"), field = document.createElement("canvas"), fg = field.getContext("2d");
  const keep = new URLSearchParams(location.search).has("backdrop");
  const calmQ = matchMedia("(prefers-reduced-motion: reduce)");

  // ---- the stage object scenes work with ----
  const parts = [], pulses = [], rings = [], masks = new Map();
  let seen = [0, 1], map = null, spec = { lamps: [] }, rect = null, crop = [0, 0, 1, 1], unit = 1, beat = 0, side = 0, flashC = [0, 0, 0], lastMove = -9, trail = null, W = 0, H = 0;
  const read = (x, y, ch) => { if (!map) return 0; const i = Math.min(map.width - 1, Math.max(0, Math.round(x * map.width))), j = Math.min(map.height - 1, Math.max(0, Math.round(y * map.height))); return map.data[(j * map.width + i) * 4 + ch] / 255; };
  const s = {
    t: 0, swap: 0 /* 0..1: the two halves of a split photo trade colours */, calm: calmQ.matches, sfx, look: { x: 0, y: 0 }, ptr: { x: 0.5, y: 0.5, vx: 0, vy: 0, on: 0 }, root, g, rnd, pick, name: "",
    get spec() { return spec; }, get beat() { return beat; }, get unit() { return unit; }, get width() { return W; }, get height() { return H; },
    amp: scene.amp ?? 0.016,
    depth: (x, y) => read(x, y, 0), alive: (x, y) => read(x, y, 1), water: (x, y) => read(x, y, 2),
    /** Canvas pixels of a photo position, moved along with the parallax. */
    at(x, y, z = read(x, y, 0)) { return [(x - s.look.x * s.amp * (z - 0.45) - crop[0]) / crop[2] * W, (y - s.look.y * s.amp * asp() * (z - 0.45) - crop[1]) / crop[3] * H]; },
    /** Distance in photo heights. */
    dist: (x0, y0, x1, y1) => Math.hypot((x0 - x1) * asp(), y0 - y1),
    ring(x, y, power = 1) { rings.push({ x, y, age: 0, power }); if (rings.length > 8) rings.shift(); },
    /** Something spreads through the picture. ch: "light", "dark" or "stir" (people, curtains). grow = speed, 0 stays. */
    pulse(ch, x, y, { r = 0.1, v = 1, life = 0.8, grow = 0 } = {}) { pulses.push({ ch, x, y, r, v, life, grow, age: 0 }); },
    flash(color, power = 0.4) { if (!s.calm) flashC = color.map((c) => (c / 255) * power); },
    /** A particle: x, y in canvas pixels, speeds in photo-height percent per second. draw(g, p) is optional (default: a glow). */
    add(p) { if (parts.length < 420) parts.push({ vx: 0, vy: 0, g: 0, drag: 0, rot: 0, vr: 0, size: 1, life: 1, age: 0, c: GLITTER[0], ...p }); },
    burst(x, y, n, { speed = 40, colors = GLITTER, size = 1, life = 0.9, g = 45, up = 10, spread = TAU, dir = 0 } = {}) {
      const [px, py] = s.at(x, y);
      for (let i = 0; i < (s.calm ? n / 3 : n); i++) { const a = dir + rnd(-spread / 2, spread / 2), v = speed * rnd(0.25, 1); s.add({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - up, g, drag: 1.2, size: size * rnd(0.5, 1.2), life: life * rnd(0.6, 1.2), c: pick(colors) }); }
    },
    glow(px, py, size, color, alpha) { if (alpha <= 0.01) return; g.globalAlpha = Math.min(1, alpha); g.globalCompositeOperation = "lighter"; g.drawImage(sprite(color), px - size, py - size, size * 2, size * 2); g.globalAlpha = 1; },
    /** A beam of light from one photo point towards another. */
    beam(x0, y0, x1, y1, width, color, alpha) {
      if (alpha <= 0.01) return;
      const [ax, ay] = s.at(x0, y0, 0.2), [bx, by] = s.at(x1, y1, 0.2), l = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / l, ny = (bx - ax) / l, w0 = unit * 0.25, w1 = unit * width;
      const gr = g.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, css(color, alpha)); gr.addColorStop(0.6, css(color, alpha * 0.4)); gr.addColorStop(1, css(color, 0));
      g.globalCompositeOperation = "lighter"; g.fillStyle = gr; g.beginPath(); g.moveTo(ax + nx * w0, ay + ny * w0); g.lineTo(bx + nx * w1, by + ny * w1); g.lineTo(bx - nx * w1, by - ny * w1); g.lineTo(ax - nx * w0, ay - ny * w0); g.fill();
    },
    /** Hides what was drawn so far behind everything nearer than z (the DJ stands in front of the lasers). */
    behind(z) {
      if (!map) return;
      let m = masks.get(z);
      if (!m) {
        m = document.createElement("canvas"); m.width = map.width; m.height = map.height;
        const mg = m.getContext("2d"), d = mg.createImageData(map.width, map.height);
        for (let i = 0; i < d.data.length; i += 4) d.data[i + 3] = Math.max(0, Math.min(1, (map.data[i] / 255 - z + 0.06) / 0.12)) * 255;
        mg.putImageData(d, 0, 0); masks.set(z, m);
      }
      const [x0, y0] = s.at(0, 0, 0.9), [x1, y1] = s.at(1, 1, 0.9);
      g.globalAlpha = 1; g.globalCompositeOperation = "destination-out"; g.drawImage(m, x0, y0, x1 - x0, y1 - y0); g.globalCompositeOperation = "source-over";
    },
    /** Left and right edge of the visible part of the photo. */
    get span() { return seen.map((v) => crop[0] + v * crop[2]); },
    /** The closest lamp to a photo position (within its reach). */
    lampAt(x, y, reach = 1.6) { let best = null, bd = 1e9; for (const l of spec.lamps) { const d = s.dist(x, y, l.x, l.y); if (d < l.r * reach && d < bd) { bd = d; best = l; } } return best; },
  };
  const asp = () => (photo ? photo.width / photo.height : 16 / 9);

  // ---- WebGL ----
  let u, tex, photo = null, dead = false, ready = false, loading = "", quality = 1, slow = 0;
  function setup() {
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return o; };
    const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog); gl.enable(gl.SCISSOR_TEST);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    u = Object.fromEntries(["photo", "map", "field", "crop", "torch", "nod", "rings", "tint", "flash", "look", "split", "t", "amp", "asp", "beat", "curtain", "side", "swap"].map((n) => [n, gl.getUniformLocation(prog, n)]));
    tex = [0, 1, 2].map((i) => { gl.activeTexture(gl.TEXTURE0 + i); const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); for (const [k, v] of [["MIN_FILTER", "LINEAR"], ["MAG_FILTER", "LINEAR"], ["WRAP_S", "CLAMP_TO_EDGE"], ["WRAP_T", "CLAMP_TO_EDGE"]]) gl.texParameteri(gl.TEXTURE_2D, gl["TEXTURE_" + k], gl[v]); return x; });
    gl.uniform1i(u.photo, 0); gl.uniform1i(u.map, 1); gl.uniform1i(u.field, 2);
    return true;
  }
  const upload = (i, source) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[i]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); };

  /** The browser picks the photo (wide or tall); we follow it and fetch the map that belongs to it. */
  async function load() {
    const src = photoEl.currentSrc || photoEl.src;
    if (dead || !src || src === loading) return;
    loading = src;
    try {
      const [p, m] = await Promise.all([loadImage(src), loadImage(src.replace(/(-small)?\.webp/, (all, small) => (scene.photos[nameOf(src)] ? all.replace(".webp", "-map.webp") : small ? "-map.webp" : all)))]);
      if (loading !== src || dead) return;
      const c = document.createElement("canvas"); c.width = m.width; c.height = m.height;
      const cg = c.getContext("2d", { willReadFrequently: true }); cg.drawImage(m, 0, 0);
      map = cg.getImageData(0, 0, m.width, m.height); photo = p; s.name = nameOf(src);
      const found = scene.photos[s.name] || scene.photos[s.name.replace("-small", "")] || {};
      spec = { ...found, lamps: (found.lamps || []).map((l) => ({ r: 0.03, c: [255, 170, 90], level: 0, hit: 0, off: 0, ph: Math.random() * 9, ...l })) };
      const k = 192 / Math.max(p.width, p.height); field.width = Math.round(p.width * k); field.height = Math.round(p.height * k);
      parts.length = pulses.length = rings.length = 0; masks.clear();
      upload(0, p); upload(1, m);
      if (!ready) { ready = true; glc.style.visibility = fxc.style.visibility = ""; root.classList.add("bd-live"); last = 0; requestAnimationFrame(frame); }
    } catch { loading = ""; if (!ready) stop(); }
  }
  const nameOf = (src) => src.split("/").pop().split(".")[0];

  function stop() {
    dead = true; glc.remove(); fxc.remove(); root.classList.remove("bd-live");
    removeEventListener("pointermove", move); removeEventListener("pointerdown", down); removeEventListener("pointerup", up); removeEventListener("touchmove", touch);
  }

  // ---- pointer ----
  const visible = () => ready && !dead && !document.hidden && Number(getComputedStyle(glc).opacity) > 0.02;
  function place(cx, cy) {
    if (!rect || !rect.width) return;
    const x = crop[0] + ((cx - rect.left) / rect.width) * crop[2], y = crop[1] + ((cy - rect.top) / rect.height) * crop[3], p = s.ptr, dt = Math.max(0.008, s.t - lastMove);
    if (p.on > 0.2 && dt < 0.2) { p.vx += ((x - p.x) / dt - p.vx) * 0.4; p.vy += ((y - p.y) / dt - p.vy) * 0.4; }
    p.x = x; p.y = y; p.held = true; lastMove = s.t;
    s.view = { x: (cx / innerWidth) * 2 - 1, y: (cy / innerHeight) * 2 - 1 };
  }
  const move = (e) => { over = !free(e); place(e.clientX, e.clientY); };
  const touch = (e) => { const f = e.touches[0]; if (f) place(f.clientX, f.clientY); }; // keeps coming while the page scrolls
  let press = null, over = false;
  const free = (e) => !e.target.closest?.("a,button,input,select,textarea,label,summary,dialog,[role=button],[role=dialog],.card,.pack,[class*=fx-]");
  const down = (e) => { place(e.clientX, e.clientY); press = free(e) && e.isPrimary && !e.button ? { x: e.clientX, y: e.clientY } : null; };
  const up = (e) => {
    if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12 || !visible()) return;
    press = null; place(e.clientX, e.clientY); click(s.ptr.x, s.ptr.y);
  };
  const eggAt = (x, y, k) => (spec.eggs || []).find((q) => s.dist(x, y, q[0], q[1]) < q[2] * k);
  let egg = null, rest = 0, pause = 0, glint = 4;
  function hatch() { if (egg || !scene.egg) return; egg = { age: 0 }; rest = 0; scene.egg.start?.(s); if (scene.egg.sound) sfx(scene.egg.sound); }
  function hunt(dt) {
    if (egg) { egg.age += dt; if (egg.age >= scene.egg.life) { egg = null; s.swap = 0; pause = 3; } else { g.save(); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; scene.egg.draw(s, egg.age / scene.egg.life, dt); g.restore(); g.globalAlpha = 1; } return; }
    if ((pause -= dt) > 0) return;
    rest = s.ptr.on > 0.3 && s.ptr.held && !over && !s.ptr.touch && eggAt(s.ptr.x, s.ptr.y, 1) ? rest + dt : 0;
    if (rest > 0.3) return hatch();
    if ((glint -= dt) < 0) { glint = rnd(6, 10); for (const [x, y] of spec.eggs || []) { const [a, b] = s.at(x, y); s.add({ x: a, y: b, size: 1.1, life: 0.7, c: [255, 255, 255] }); } }
  }
  function click(x, y) {
    if (!egg && eggAt(x, y, 1.5)) return hatch();
    const wet = s.water(x, y);
    s.pulse("light", x, y, { r: 0.05, v: 0.9, life: 1, grow: 0.75 });
    s.pulse("stir", x, y, { r: 0.08, v: 1, life: 1.1, grow: 0.55 });
    if (wet > 0.3) { s.ring(x, y, 1.1 * wet); setTimeout(() => s.ring(x, y, 0.6 * wet), 170); s.burst(x, y, 14, { speed: 26, up: 22, g: 110, size: 0.55, life: 0.6, colors: scene.drops || [[210, 245, 255], [140, 230, 255]] }); }
    const sound = scene.click?.(s, x, y);
    if (sound !== null) sfx(sound || (wet > 0.3 ? "drip" : "tap"));
  }

  // ---- one frame ----
  const ease = (a, b, dt, k) => a + (b - a) * (1 - Math.exp(-dt * k));
  let last = 0, idleCheck = 0, torchOn = 0;
  function layout() {
    rect = glc.getBoundingClientRect(); const w = glc.clientWidth, h = glc.clientHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2), k = Math.min(dpr, Math.sqrt(2.6e6 / Math.max(1, w * h))) * quality, gw = Math.max(1, Math.round(w * k)), gh = Math.max(1, Math.round(h * k));
    if (glc.width !== gw || glc.height !== gh) { glc.width = gw; glc.height = gh; gl.viewport(0, 0, gw, gh); fxc.width = gw; fxc.height = gh; }
    W = gw; H = gh;
    seen = rect.width ? [Math.max(0, -rect.left / rect.width), Math.min(1, (innerWidth - rect.left) / rect.width)] : [0, 1];
    gl.scissor(Math.floor(seen[0] * gw), 0, Math.ceil((seen[1] - seen[0]) * gw) + 1, gh); // on phones the photo is wider than the screen: draw only what shows
    const [ox, oy] = getComputedStyle(photoEl).objectPosition.split(" ").map((v) => (parseFloat(v) || 0) / 100), a = asp(), va = w / h;
    crop = va > a ? [0, (1 - a / va) * oy, 1, a / va] : [(1 - va / a) * ox, 0, va / a, 1];
    unit = H / crop[3] / 100; // one percent of the photo height in canvas pixels
  }

  function frame(now) {
    if (dead) return;
    if (!visible()) { last = 0; setTimeout(() => requestAnimationFrame(frame), 250); return; }
    requestAnimationFrame(frame);
    const raw = last ? (now - last) / 1000 : 0.016, dt = Math.min(0.05, raw); last = now;
    if (!keep && raw < 2) { // too slow: first a coarser picture, then back to the still photo
      slow = raw > 0.028 ? slow + (raw > 0.1 ? 5 : 1) : Math.max(0, slow - 2);
      if (slow > 45) { slow = 0; if (quality > 0.45) quality *= 0.7; else if (raw > 0.045) return stop(); }
    }
    s.calm = calmQ.matches; s.t += dt; beat += (dt * (scene.bpm || 140)) / 60 / 2;
    layout();
    // where we look: at the pointer, or slowly around when nobody touches anything
    const p = s.ptr, quiet = s.t - lastMove, on = p.held && quiet < (p.touch ? 1.4 : 6) ? 1 : 0;
    p.on = ease(p.on, on, dt, 4); torchOn = p.on; if (quiet > 0.08) { p.vx *= Math.exp(-dt * 8); p.vy *= Math.exp(-dt * 8); }
    const to = on && s.view ? s.view : { x: Math.sin(s.t * 0.33) * 0.55, y: Math.sin(s.t * 0.24 + 1) * 0.35 };
    s.look.x = s.calm ? 0 : ease(s.look.x, to.x, dt, 3.5); s.look.y = s.calm ? 0 : ease(s.look.y, to.y, dt, 3.5);
    root.style.setProperty("--bd-x", s.look.x.toFixed(4)); root.style.setProperty("--bd-y", s.look.y.toFixed(4));
    if (spec.split) { const l = spec.split, sd = p.x > l[0] + (l[1] - l[0]) * p.y ? 1 : -1; side = ease(side, sd * p.on, dt, 5); s.side = side; }

    // the pointer leaves rings on water
    if (p.on > 0.3 && !s.calm && s.water(p.x, p.y) > 0.3 && (!trail || s.dist(p.x, p.y, trail.x, trail.y) > 0.045)) { s.ring(p.x, p.y, 0.4 * s.water(p.x, p.y)); trail = { x: p.x, y: p.y }; }

    // light field: what flares, what is out, what gets moving
    fg.globalCompositeOperation = "source-over"; fg.globalAlpha = 1; fg.fillStyle = "#000"; fg.fillRect(0, 0, field.width, field.height); fg.globalCompositeOperation = "lighter";
    const FH = field.height, CH = { light: [255, 0, 0], dark: [0, 255, 0], stir: [0, 0, 255] };
    const dab = (ch, x, y, r, v) => { if (v <= 0.01) return; fg.globalAlpha = Math.min(1, v); const q = Math.max(1.5, r * FH); fg.drawImage(sprite(CH[ch]), x * field.width - q, y * FH - q, q * 2, q * 2); };
    const music = level() || 0, gain = scene.gain ?? 1;
    if (p.on > 0.02) dab("stir", p.x, p.y, 0.24, p.on * Math.min(1, 0.5 + Math.hypot(p.vx, p.vy) * 0.8));
    if (music > 0.02 && !scene.still) { fg.globalAlpha = Math.min(0.3, music * 0.4); fg.fillStyle = "#00f"; fg.fillRect(0, 0, field.width, FH); }
    for (let i = pulses.length - 1; i >= 0; i--) {
      const q = pulses[i]; q.age += dt; const f = (1 - q.age / q.life) * (q.ch === "light" ? gain : 1); if (f <= 0) { pulses.splice(i, 1); continue; }
      if (!q.grow) { dab(q.ch, q.x, q.y, q.r, q.v * f); continue; }
      const r = (q.r + q.grow * q.age) * FH, c = CH[q.ch], gr = fg.createRadialGradient(q.x * field.width, q.y * FH, Math.max(0, r * 0.55), q.x * field.width, q.y * FH, r);
      gr.addColorStop(0, css(c, 0)); gr.addColorStop(0.6, css(c, q.v * f)); gr.addColorStop(1, css(c, 0)); fg.globalAlpha = 1; fg.fillStyle = gr; fg.fillRect(0, 0, field.width, FH);
    }
    g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, W, H);
    for (const l of spec.lamps) {
      const near = Math.max(0, 1 - s.dist(p.x, p.y, l.x, l.y) / 0.24) * p.on, flick = l.kind === "candle" && !s.calm ? 0.16 * Math.sin(s.t * 9 + l.ph) * Math.sin(s.t * 5.3 + l.ph * 3) : 0.06 * Math.sin(s.t * 1.7 + l.ph);
      l.hit = Math.max(0, l.hit - dt * 1.3);
      if (l.off > 0) { l.off -= dt; if (l.off <= 0) l.hit = 1; }
      l.level = ease(l.level, l.off > 0 ? 0 : 0.18 + flick + near * 0.75 + l.hit, dt, l.off > 0 ? 14 : 9);
      l.dark = ease(l.dark || 0, l.off > 0 ? 1 : 0, dt, 12);
      dab("light", l.x, l.y, l.r * 1.5, l.level * 0.8 * gain); dab("dark", l.x, l.y, l.r * 1.15, l.dark);
      const [x, y] = s.at(l.x, l.y); s.glow(x, y, l.r * unit * 100 * (1.5 + l.level * 1.3), l.c, l.level * 0.42);
    }
    g.globalCompositeOperation = "source-over";
    scene.tick?.(s, dt);
    hunt(dt);
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i]; q.age += dt; if (q.age >= q.life) { parts.splice(i, 1); continue; }
      if (q.age < 0) continue;
      const k = Math.exp(-q.drag * dt); q.vx *= k; q.vy = q.vy * k + q.g * dt; q.x += q.vx * unit * dt; q.y += q.vy * unit * dt; q.rot += q.vr * dt; q.step?.(q, dt);
      const f = 1 - q.age / q.life;
      if (q.draw) { g.save(); g.globalCompositeOperation = "source-over"; g.translate(q.x, q.y); q.draw(g, q, f, unit); g.restore(); }
      else s.glow(q.x, q.y, q.size * unit * 1.4, q.c, f);
    }
    g.globalAlpha = 1;

    // draw the photo
    upload(2, field);
    const T = scene.torch || {}, tint = T.color || [255, 190, 150], buf = new Float32Array(32);
    for (let i = rings.length - 1; i >= 0; i--) { rings[i].age += dt; if (rings[i].age > 2.4) rings.splice(i, 1); }
    rings.forEach((r, i) => buf.set([r.x, r.y, r.age * 0.24, r.power * (1 - r.age / 2.4)], i * 4));
    flashC = flashC.map((c) => c * Math.exp(-dt * 4));
    gl.uniform4fv(u.crop, crop); gl.uniform4f(u.torch, p.x, p.y, torchOn * (T.power ?? 0.9), T.size || 0.3); gl.uniform4fv(u.rings, buf);
    gl.uniform4fv(u.nod, spec.nod && !s.calm ? spec.nod : [0, 0, 1, 0]);
    gl.uniform3f(u.tint, tint[0] / 255, tint[1] / 255, tint[2] / 255); gl.uniform3fv(u.flash, flashC);
    gl.uniform2f(u.look, s.look.x, s.look.y); gl.uniform2fv(u.split, spec.split || [0, 0]);
    gl.uniform1f(u.t, s.calm ? 0 : s.t); gl.uniform1f(u.beat, s.calm ? 0 : beat); gl.uniform1f(u.amp, s.amp); gl.uniform1f(u.asp, asp()); gl.uniform1f(u.curtain, scene.alive === "curtain" ? 1 : 0); gl.uniform1f(u.side, side); gl.uniform1f(u.swap, spec.split ? s.swap : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  if (!setup()) return null;
  // Same class as the photo, so the game's own rules (when it shows, slow drift, brightness) apply to the live version too.
  glc.className = photoEl.className + " bd"; fxc.className = photoEl.className + " bd bd--fx";
  glc.style.visibility = fxc.style.visibility = "hidden";
  const spot = photoEl.closest("picture") || photoEl;
  spot.after(glc, fxc);
  glc.addEventListener("webglcontextlost", stop);
  photoEl.addEventListener("load", load); load();
  addEventListener("pointermove", move, { passive: true }); addEventListener("pointerdown", down, { passive: true }); addEventListener("pointerup", up, { passive: true }); addEventListener("touchmove", touch, { passive: true });
  addEventListener("pointerdown", (e) => { s.ptr.touch = e.pointerType === "touch"; }, { passive: true });
  return { stage: s, click, stop };
}
