// The living start photo of PARADICE (kit/backdrop.js): the bay on a summer afternoon.
// Gulls dodge the pointer, the sea glitters and ripples under it, every tap throws a pair of dice into the picture.
const DIRS = [[0, 0, 1], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 0, -1]]; // faces 1..6, opposite sides add up to 7
const PIPS = [[], [[0, 0]], [[-1, -1], [1, 1]], [[-1, -1], [0, 0], [1, 1]], [[-1, -1], [1, -1], [-1, 1], [1, 1]], [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]]];
const LAND = [[0, 0], [Math.PI / 2, 0], [0, -Math.PI / 2], [0, Math.PI / 2], [-Math.PI / 2, 0], [Math.PI, 0]]; // turn (x, y) that shows face 1..6

function turn([x, y, z], ax, ay, az) {
  [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
  return [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az), z];
}

function drawDie(g, p, f, u) {
  const q = Math.min(1, p.age / p.roll), left = (1 - q) ** 2, r = p.size * u, T = (v) => { const [x, y, z] = turn(turn(v, p.to[0], p.to[1], 0), left * p.spin[0] - 0.42, left * p.spin[1] + 0.38, left * p.spin[2] + p.tilt); const k = r * (1 + z * 0.12); return [x * k, y * k, z]; };
  g.globalAlpha = Math.min(1, f * 5);
  g.fillStyle = "rgba(40,10,20,.28)"; g.beginPath(); if (p.floor >= p.y) g.ellipse(0, (p.floor - p.y) + r * 1.35, r * 1.5, r * 0.4, 0, 0, 7); g.fill();
  DIRS.forEach((n, i) => {
    const c = T(n); if (c[2] < 0.02) return;
    const a = n[0] ? [0, 1, 0] : [1, 0, 0], b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], at = (s, t) => T(n.map((v, k) => v + a[k] * s + b[k] * t));
    const light = 0.55 + 0.45 * Math.max(0, c[2]) - c[1] / r * 0.16;
    g.fillStyle = g.strokeStyle = p.pink ? `rgb(${252 * light + 6},${20 * light},${140 * light + 10})` : `rgb(${255 * light},${246 * light},${232 * light})`; g.lineJoin = "round"; g.lineWidth = r * 0.22;
    g.beginPath(); for (const [s, t] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) g.lineTo(...at(s, t).slice(0, 2)); g.closePath(); g.stroke(); g.fill();
    g.fillStyle = p.pink ? "#fff" : i ? "#241019" : "#fc048c";
    for (const [s, t] of PIPS[i + 1]) { g.beginPath(); for (let k = 0; k < 10; k++) { const w = k * 0.6283, e = i ? 0.19 : 0.3; g.lineTo(...at(s * 0.52 + Math.cos(w) * e, t * 0.52 + Math.sin(w) * e).slice(0, 2)); } g.fill(); }
  });
}

function dice(s, x, y) {
  const [px, py] = s.at(x, y), way = x > 0.5 ? -1 : 1;
  for (let i = 0; i < 2; i++) {
    const n = 1 + Math.floor(Math.random() * 6);
    s.add({ x: px, y: py, vx: way * (i ? 34 : 17) + s.rnd(-5, 5), vy: s.rnd(-62, -48), g: 170, drag: 0.25, life: 3.4, size: 2.7, roll: 1.35, spin: [s.rnd(9, 14), s.rnd(-12, 12), s.rnd(-5, 5)], to: LAND[n - 1], tilt: s.rnd(-0.3, 0.3), pink: i === 1, floor: py + s.unit * (5 + i * 2), draw: drawDie,
      step(p) { if (s.calm) p.age = Math.max(p.age, p.roll); if (p.y > p.floor) { p.y = p.floor; p.vx *= 0.62; p.vy = p.vy > 16 ? -p.vy * 0.42 : 0; if (!p.vy) { p.g = 0; p.vx *= 0.5; } } } });
  }
}

const gulls = Array.from({ length: 6 }, (_, i) => ({ x: 0.12 + i * 0.15, y: 0.12 + ((i * 7) % 5) * 0.045, vx: i % 2 ? 0.03 : -0.028, vy: 0, ph: i * 1.7, k: 0.8 + (i % 3) * 0.35, scare: 0 }));

const fish = { hop: -1, wet: true };

export default {
  amp: 0.014,
  torch: { color: [255, 216, 160], size: 0.3, power: 0.38 },
  gain: 0.45,
  photos: { home: { eggs: [[0.095, 0.79, 0.055]] }, "home-small": { eggs: [[0.1, 0.8, 0.045]] } },
  sounds: { dolphin: (t, k) => { for (let i = 0; i < 5; i++) k.blip("sine", 1900 + (i % 2) * 500, t + i * 0.09, 0.08, 0.1, 3000 - i * 200); }, gull: (t, k) => { k.blip("triangle", 1500, t, 0.16, 0.08, 900); k.blip("triangle", 1650, t + 0.2, 0.2, 0.08, 850); } },
  tick(s, dt) {
    const p = s.ptr, { g } = s;
    if (!s.calm) for (let i = 0; i < 3; i++) { // sun on the water, more of it around the pointer
      const near = p.on > 0.3 && i < 2 && s.water(p.x, p.y) > 0.2, x = near ? p.x + s.rnd(-0.09, 0.09) : s.rnd(0, 0.45), y = near ? p.y + s.rnd(-0.07, 0.07) : s.rnd(0.81, 1);
      if (s.water(x, y) > 0.5 && Math.random() < (near ? 0.5 : 0.25)) { const [a, b] = s.at(x, y); s.add({ x: a, y: b, size: s.rnd(0.3, 0.9), life: s.rnd(0.2, 0.55), c: [255, 246, 214] }); }
    }
    for (const b of gulls) {
      const dx = (b.x - p.x) * 1.7, dy = b.y - p.y, d = Math.hypot(dx, dy) || 1; if (p.on > 0.3 && d < 0.16) { b.scare = 1; b.vx += (dx / d) * dt * 1.6; b.vy += (dy / d) * dt * 1.2; }
      b.scare = Math.max(0, b.scare - dt * 0.6); const cruise = Math.sign(b.vx || 1) * 0.03;
      b.vx += (cruise - b.vx) * dt * 0.9; b.vy += ((0.16 + Math.sin(s.t * 0.4 + b.ph) * 0.09 - b.y) * 0.5 - b.vy) * dt * 1.2;
      if (!s.calm) { b.x += b.vx * dt; b.y += b.vy * dt; } if (b.x < -0.08) b.x = 1.07; if (b.x > 1.08) b.x = -0.07;
      const [x, y] = s.at(b.x, b.y, 0.6), r = s.unit * 1.7 * b.k, flap = Math.sin(s.t * (5 + b.scare * 12) + b.ph) * (0.35 + b.scare * 0.4), tip = -0.35 - flap * 0.6;
      g.save(); g.globalCompositeOperation = "source-over"; g.translate(x, y); g.rotate(b.vx * 2.5); g.fillStyle = "#fffaf0"; g.beginPath(); g.moveTo(-r, r * tip); g.quadraticCurveTo(-r * 0.45, -r * 0.42, 0, 0); g.quadraticCurveTo(r * 0.45, -r * 0.42, r, r * tip); g.quadraticCurveTo(r * 0.4, -r * 0.1, 0, r * 0.24); g.quadraticCurveTo(-r * 0.4, -r * 0.1, -r, r * tip); g.fill(); g.restore();
    }
  },
  // Easter egg: rest the pointer on the boats at the left. A pink dolphin jumps through the bay and always rolls a six.
  egg: {
    life: 6, sound: "dolphin",
    start() { fish.hop = -1; fish.wet = true; },
    draw(s, k) {
      const { g } = s, wide = s.width > s.height, u = s.unit * (wide ? 1.5 : 1.05), [l] = s.span, q = Math.min(2.999, k * 3), hop = Math.floor(q), f = q - hop, a = Math.min(1, f / 0.78), x0 = Math.max(l, 0) + (wide ? 0.015 : 0.04) + hop * (wide ? 0.05 : 0.16), dx = wide ? 0.13 : 0.42, x = x0 + dx * a, sea = (wide ? 0.9 : 0.96) + (hop % 2) * 0.03, y = sea - Math.sin(a * Math.PI) * 0.19, up = Math.atan2(-Math.cos(a * Math.PI) * 0.19 * Math.PI, dx * 1.78 * (wide ? 1 : 0.32));
      const splash = (sx) => { s.ring(sx, sea, 1.1); s.burst(sx, sea, 26, { speed: 32, up: 36, g: 120, size: 0.6, spread: 2, dir: -Math.PI / 2, colors: [[230, 255, 250], [120, 230, 210]] }); s.sfx("drip"); };
      if (hop !== fish.hop) { fish.hop = hop; fish.wet = false; splash(x0); }
      if (a >= 1) { if (!fish.wet) { fish.wet = true; splash(x); } return; }
      const [px, py] = s.at(x, y), [, water] = s.at(x, sea); g.beginPath(); g.rect(0, 0, s.width, water); g.clip(); g.translate(px, py); g.rotate(up);
      const c = g.createLinearGradient(0, -u * 2.4, 0, u * 2.2); c.addColorStop(0, "#ff3fa8"); c.addColorStop(0.6, "#ff8fcb"); c.addColorStop(1, "#ffe9f4"); g.fillStyle = c;
      g.beginPath(); g.moveTo(u * 8, u * 0.2); g.quadraticCurveTo(u * 6, -u * 0.4, u * 5.4, -u * 1.1); g.quadraticCurveTo(u * 3, -u * 2.7, 0, -u * 2.2); g.quadraticCurveTo(-u * 4, -u * 1.6, -u * 7, u * 0.4); g.lineTo(-u * 9.4, -u * 1); g.lineTo(-u * 8.4, u * 1); g.lineTo(-u * 9.2, u * 2.8); g.lineTo(-u * 6.4, u * 1.2); g.quadraticCurveTo(-u * 1, u * 2.4, u * 4, u * 1.6); g.quadraticCurveTo(u * 6, u * 1.2, u * 8, u * 0.2); g.fill();
      g.beginPath(); g.moveTo(u * 0.8, -u * 2.2); g.quadraticCurveTo(-u * 1.4, -u * 4.6, -u * 2.6, -u * 4.2); g.quadraticCurveTo(-u * 2, -u * 2.8, -u * 2.2, -u * 1.9); g.moveTo(u * 2.2, u * 1.4); g.quadraticCurveTo(u * 0.6, u * 3.9, -u * 0.8, u * 3.6); g.quadraticCurveTo(u * 0.4, u * 2.4, u * 0.4, u * 1.6); g.fill();
      g.fillStyle = "#241019"; g.beginPath(); g.arc(u * 4.8, -u * 0.4, u * 0.3, 0, 7); g.fill(); g.rotate(-up); g.translate(Math.cos(up) * u * 8.6, Math.sin(up) * u * 8.6 - u * 2.4 - Math.sin(a * Math.PI) * u * 2);
      drawDie(g, { age: a * 0.9, roll: 0.9, size: 1.5, spin: [6, 5, 3], to: LAND[5], tilt: 0.1, floor: -999, y: 999 }, 1, u);
    },
  },
  click(s, x, y) {
    const b = gulls.find((q) => s.dist(q.x, q.y, x, y) < 0.05);
    if (b) { for (const q of gulls) { q.scare = 1; q.vx += (q.x < x ? -1 : 1) * 0.3; q.vy -= 0.12; } return "gull"; }
    if (s.water(x, y) > 0.3) { s.burst(x, y, 26, { speed: 36, up: 40, g: 120, size: 0.6, life: 0.8, spread: 2, dir: -Math.PI / 2, colors: [[230, 255, 250], [120, 230, 210]] }); return "drip"; }
    dice(s, x, y); return "clack";
  },
};
