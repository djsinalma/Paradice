// Plays PARADICE games against a running dev server (npm run dev) and checks the rules.
//   node scripts/simulate.mjs [http://localhost:8787]
// Uses the admin API (ADMIN_TOKEN=dev-admin in .dev.vars) to shorten the timers, and restores them after.
import assert from "node:assert/strict";

const BASE = process.argv[2] || "http://localhost:8787";
const ADMIN = { authorization: "Bearer dev-admin", "content-type": "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHAOS_FAM = ["rigged", "triplets", "harvest", "plague", "pickpocket", "devil", "ricochet", "doubledown", "reverse"];

class Bot {
  constructor(name) { this.name = name; this.state = null; this.errors = []; this.states = []; }
  async join(code, { present = false } = {}) {
    this.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/rooms/${code}/ws`);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "state") { this.state = m; this.states.push(m); if (this.onState) this.onState(m); }
      else if (m.t === "welcome") this.pid = m.pid;
      else if (m.t === "error") this.errors.push(m);
    };
    this.send(present ? { t: "present" } : { t: "join", name: this.name });
    await this.until(() => this.state);
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async until(fn, ms = 15000) {
    const t0 = Date.now();
    while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`${this.name}: timeout waiting`); await sleep(15); }
  }
  me() { return this.state.players.find((p) => p.id === this.pid); }
}

async function settings(patch) {
  const cur = await fetch(`${BASE}/api/admin/settings`, { headers: ADMIN }).then((r) => r.json());
  const next = structuredClone(cur.settings);
  for (const [g, v] of Object.entries(patch)) Object.assign(next[g], v);
  await fetch(`${BASE}/api/admin/settings`, { method: "PUT", headers: ADMIN, body: JSON.stringify(next) });
  return cur.settings;
}
const room = async () => (await fetch(`${BASE}/api/rooms`, { method: "POST" }).then((r) => r.json())).code;

const old = await settings({ timers: { rollSeconds: 1, turnSeconds: 30, revealSeconds: 1, chaosSeconds: 1, roundEndSeconds: 1 }, dice: { start: 3 } });
let failed = false;
try {
  // ---- a 3-round Pure Chaos championship with 4 players and a TV ----
  const code = await room();
  const bots = ["Ana", "Ben", "Cy", "Dee"].map((n) => new Bot(n));
  for (const b of bots) await b.join(code);
  const tv = new Bot("TV"); await tv.join(code, { present: true });
  const host = bots[0];
  host.send({ t: "setup", mode: "chaos", rounds: 3, party: true, cards: false });
  await host.until(() => host.state.setup.mode === "chaos" && host.state.setup.rounds === 3 && host.state.setup.cards === false);
  host.send({ t: "start" });
  await host.until(() => host.state.phase === "roll");
  console.log("✓ game started");

  // Secrets: a phone only ever gets its own dice; the TV gets none; nobody sees others' dice before a reveal.
  const r0 = host.state.round;
  for (const b of bots) assert.equal(b.state.myDice.length, 3, "own dice");
  assert.equal(tv.state.myDice, null, "TV has no dice");
  assert.equal(tv.state.round.show, null, "no reveal yet");
  assert.ok(!JSON.stringify(tv.state).includes('"dice":{'), "no dice map leaks");
  assert.equal(host.state.mine, null, "Classic: no cards");
  assert.equal(tv.state.round.cards, undefined, "Classic: no card markers");
  console.log("✓ dice stay secret, Classic has no cards");

  await host.until(() => host.state.phase === "bid");
  const turnBot = () => bots.find((b) => b.pid === host.state.round.turn);
  // Out of turn and bad bids are refused.
  const notTurn = bots.find((b) => b.pid !== host.state.round.turn);
  notTurn.send({ t: "bid", q: 1, f: 2 }); await notTurn.until(() => notTurn.errors.some((e) => e.code === "not_turn"));
  const t = turnBot();
  t.send({ t: "bluff" }); await t.until(() => t.errors.some((e) => e.code === "no_bid"));
  t.send({ t: "bid", q: 1, f: 1 }); await t.until(() => t.errors.some((e) => e.code === "bad_bid"));
  t.send({ t: "bid", q: 99, f: 3 }); await t.until(() => t.errors.filter((e) => e.code === "bad_bid").length >= 2);
  t.send({ t: "bid", q: 2, f: 4 }); await host.until(() => host.state.round.bid?.q === 2);
  const t2 = turnBot();
  t2.send({ t: "bid", q: 2, f: 3 }); await t2.until(() => t2.errors.some((e) => e.code === "low_bid"));
  t2.send({ t: "bid", q: 2, f: 5 }); await host.until(() => host.state.round.bid?.f === 5);
  assert.notEqual(host.state.round.turn, t2.pid, "turn moves on");
  console.log("✓ bids: turn order, raises, refusals");

  // Play it out. Bots raise, BLUFF and EXACTLY at random. Every reveal is checked against the dice on the table.
  let shows = 0, chaosClaims = 0, exacts = 0;
  const seen = new Set();
  tv.onState = (s) => {
    const r = s.round;
    if (!r) return;
    if (s.phase !== "reveal" || !r.show) return;
    const key = `${r.no}:${r.hand}`;
    if (seen.has(key)) return;
    seen.add(key);
    shows++;
    const sh = r.show;
    const count = Object.values(sh.dice).flat().filter((d) => d === sh.bid.f || d === 1).length;
    assert.equal(sh.count, count, "count includes ones as wild");
    if (sh.kind === "bluff") {
      assert.equal(sh.correct, count >= sh.bid.q);
      assert.equal(sh.loser, sh.correct ? sh.caller : sh.bidder, "bluff loser");
    } else {
      exacts++;
      assert.equal(sh.correct, count === sh.bid.q);
      assert.equal(sh.gainer, sh.correct ? sh.caller : null);
      assert.equal(sh.loser, sh.correct ? null : sh.caller);
    }
    if (sh.out) {
      assert.ok(r.out.includes(sh.out), "knocked out");
      if (sh.claimedBy) {
        chaosClaims++;
        const other = sh.kind === "bluff" ? (sh.loser === sh.caller ? sh.bidder : sh.caller) : sh.bidder;
        assert.equal(sh.claimedBy, other, "the other side of the showdown claims the soul");
        assert.equal(s.players.find((p) => p.id === sh.claimedBy).dice, sh.dice[sh.claimedBy].length + 1, "claimed die added");
      }
    }
  };
  // Starter rule check: the first bid of every hand comes from the right player.
  const play = (b) => {
    b.onState = (s) => {
      if (s.phase !== "bid" || s.round.turn !== b.pid) return;
      const key = `${s.round.no}:${s.round.hand}:${s.round.bids.length}`;
      if (b.last === key) return; b.last = key;
      const bid = s.round.bid;
      setTimeout(() => {
        const x = Math.random();
        if (bid && (x < 0.4 || bid.q >= s.round.total)) b.send({ t: "bluff" });
        else if (bid && x < 0.55) b.send({ t: "exactly" });
        else b.send({ t: "bid", q: bid ? bid.q + 1 : 1, f: bid ? bid.f : 2 + Math.floor(Math.random() * 5) });
      }, 20);
    };
  };
  bots.forEach(play);
  // nudge whoever is on turn now
  const cur = turnBot(); cur.send({ t: "bluff" });

  // Track starters across hands.
  let lastShow = null, starterChecks = 0;
  const tvStates = tv.states;
  await host.until(() => host.state.phase === "final", 120000);
  for (const s of tvStates) {
    const r = s.round;
    if (!r) continue;
    if (s.phase === "reveal" && r.show) lastShow = { show: r.show, no: r.no, hand: r.hand, active: r.active, seats: r.seats };
    if (s.phase === "roll" && lastShow && r.no === lastShow.no && r.hand === lastShow.hand + 1) {
      const sh = lastShow.show;
      let want = sh.gainer ?? sh.loser;
      if (sh.out) { const i = r.seats.indexOf(sh.out); for (let k = 1; k <= r.seats.length; k++) { const id = r.seats[(i + k) % r.seats.length]; if (r.active.includes(id)) { want = id; break; } } }
      assert.equal(r.turn, want, `hand ${r.hand} opens with the right player`);
      starterChecks++;
    }
  }
  // Championship: round 2+ champion +1 die, first to fall -1.
  let champChecks = 0;
  for (let n = 2; n <= 3; n++) {
    const st = tvStates.find((s) => s.round?.no === n);
    const prev = st.history[n - 2];
    assert.equal(st.round.start[prev.winner], 4, "champion starts with an extra die");
    if (prev.out[0]) assert.equal(st.round.start[prev.out[0]], 2, "first to fall starts with one less");
    champChecks++;
  }
  const fin = host.state;
  assert.equal(fin.history.length, 3, "3 rounds played");
  const wins = fin.players.reduce((n, p) => n + p.wins, 0);
  assert.equal(wins, 3, "one winner per round");
  assert.ok(fin.players.some((p) => p.sips > 0), "party rules: sips for knocked-out players");
  console.log(`✓ ${shows} reveals checked (${exacts} EXACTLY, ${chaosClaims} souls claimed), ${starterChecks} hand openers, ${champChecks} championship bonus/malus`);
  console.log(`✓ final: ${fin.standings.map((id) => fin.players.find((p) => p.id === id).name).join(" > ")}, shot: ${fin.shot.map((id) => fin.players.find((p) => p.id === id).name).join(", ") || "nobody"}`);
  for (const b of [...bots, tv]) b.ws.close();

  // ---- Enhanced: card drafts, curses, hidden dice ----
  // Half the drafts are curse drafts here, so every curse path gets played.
  await settings({ cards: { curseCurve: [50, 50, 50, 50, 50, 50, 50, 50, 50], draftSeconds: 5, prepSeconds: 5, powerRarity: [[0, 0, 70, 30, 0], [0, 0, 70, 30, 0], [0, 0, 70, 30, 0], [0, 0, 70, 30, 0], [0, 0, 70, 30, 0]] } });
  const codeE = await room();
  const eb = ["Eve", "Fox", "Gus"].map((n) => new Bot(n));
  for (const b of eb) await b.join(codeE);
  const etv = new Bot("TV2"); await etv.join(codeE, { present: true });
  eb[0].send({ t: "setup", cards: true, rounds: 3, mode: "normal" });
  await eb[0].until(() => eb[0].state.setup.cards === true && eb[0].state.setup.rounds === 3);
  eb[0].send({ t: "start" });
  await eb[0].until(() => eb[0].state.phase === "draft");
  // Opening draft: everyone at 0 advantage gets three distinct cards (or a skipped curse draft, never both).
  for (const b of eb) {
    const o = b.state.mine.offer;
    if (o) { assert.equal(o.cards.length, 3); assert.equal(new Set(o.cards.map((c) => c.id)).size, 3, "three different cards"); }
  }
  const withOffer = eb.filter((b) => b.state.mine.offer);
  assert.ok(withOffer.length, "someone drafts");
  withOffer[0].send({ t: "pick", card: "nope" }); await withOffer[0].until(() => withOffer[0].errors.some((e) => e.code === "bad_card"));
  // Privacy: nobody else (and no TV) ever sees what's on offer.
  const offerIds = (b) => (b.state.mine?.offer?.cards ?? []).map((c) => c.id);
  assert.equal(etv.state.mine, undefined, "TV gets no private part");
  for (const b of eb) for (const o of eb) if (o !== b) for (const id of offerIds(o)) if (!offerIds(b).includes(id)) assert.ok(!JSON.stringify({ ...b.state, round: { ...b.state.round, cards: null } }).includes(`"id":"${id}"`), "offers stay private");
  console.log("✓ Enhanced: opening draft, three distinct cards, offers stay private");

  let drafts = 0, picks = 0, passes = 0, curses = 0, hiddenSeen = 0, glassSeen = 0, revealsE = 0, preps = 0, uses = 0, intels = 0, bonuses = 0, exactHits = 0;
  const leak = [];
  const seenE = new Set();
  for (const b of eb) {
    b.onState = (s) => {
      // Cards lie open on the table, but where info cards are aimed stays private.
      for (const list of Object.values(s.round?.cards ?? {})) for (const c of list) if ("opp" in c || "face" in c || "target" in c) leak.push(c);
      if (s.mine?.offer && !s.mine.offer.done) for (const c of s.mine.offer.cards) { const o = s.mine.offer.odds?.[c.id]; assert.ok(o && o.length === 6 && Math.abs(o.reduce((a, v) => a + v, 0) - 1) < 0.01, "odds with each offered card"); }
      if (s.odds) assert.ok(s.odds.length === 6 && Math.abs(s.odds.reduce((a, v) => a + v, 0) - 1) < 0.01, "my odds sum to 100%");
      if (s.phase === "draft" && s.mine?.offer && !s.mine.offer.done) {
        if (s.mine.offer.bonus) { bonuses++; assert.equal(s.mine.offer.kind, "power", "a bonus draft is never a curse"); }
        const key = `d:${s.round.no}:${s.round.hand}`;
        if (b.last === key) return; b.last = key;
        drafts++;
        const o = s.mine.offer;
        if (o.kind === "curse") {
          curses++;
          b.send({ t: "pass" }); // refused: curses are mandatory
        }
        setTimeout(() => {
          if (o.kind === "power" && Math.random() < 0.25) { passes++; b.send({ t: "pass" }); return; }
          const card = o.cards[Math.floor(Math.random() * 3)];
          const same = s.mine.cards.filter((c) => c.category === card.category);
          const full = same.length >= s.mine.slots[card.category];
          picks++;
          b.send({ t: "pick", card: card.id, replace: full ? same[0].iid : null });
        }, 30);
        return;
      }
      // Before the bidding: play one-shot cards, aim info cards, then lock.
      if (s.phase === "prep" && s.mine?.prep && !s.mine.prep.ready) {
        const key = `p:${s.round.no}:${s.round.hand}`;
        if (b.last === key) return; b.last = key;
        preps++;
        const opps = s.round.active.filter((id) => id !== b.pid);
        const visible = s.myDice.map((d, i) => (d == null ? null : i)).filter((i) => i != null);
        for (const c of s.mine.cards) {
          const opp = opps[Math.floor(Math.random() * opps.length)];
          const face = 2 + Math.floor(Math.random() * 5);
          if (c.category === "consumable") {
            uses++;
            const die = visible[Math.floor(Math.random() * visible.length)] ?? 0;
            b.send({ t: "use", card: c.iid, die, dir: s.myDice[die] >= 6 ? -1 : 1, opp, face });
          } else if (c.target) b.send({ t: "aim", card: c.iid, opp, face });
        }
        setTimeout(() => b.send({ t: "ready" }), 40);
        return;
      }
      if (s.phase === "bid" && s.mine) {
        // Intel and its dice only reach their owner.
        for (const x of s.mine.intel ?? []) if (x.text && !/^(One die|Your|Counting|Looking)/.test(x.text)) intels++;
        for (const o of eb) if (o !== b) for (const x of o.state?.mine?.intel ?? []) if (x.who && x.dice) assert.ok(!JSON.stringify(s).includes(JSON.stringify(x.text)), "intel stays on its owner's phone");
        const nulls = s.myDice.filter((d) => d === null).length;
        assert.equal(nulls, s.mine.hidden, "hidden dice arrive as null");
        if (nulls) { hiddenSeen++; assert.ok(s.myDice.slice(s.myDice.length - nulls).every((d) => d === null), "hidden dice sit at the end"); }
      }
      if (s.phase !== "bid" || s.round.turn !== b.pid) return;
      const key = `${s.round.no}:${s.round.hand}:${s.round.bids.length}`;
      if (b.last === key) return; b.last = key;
      const bid = s.round.bid;
      setTimeout(() => {
        if (bid && Math.random() < 0.15) b.send({ t: "exactly" });
        else if (bid && (Math.random() < 0.45 || bid.q >= s.round.total)) b.send({ t: "bluff" });
        else b.send({ t: "bid", q: bid ? bid.q + 1 : 1, f: bid ? bid.f : 2 + Math.floor(Math.random() * 5) });
      }, 20);
    };
    b.onState(b.state);
  }
  etv.onState = (s) => {
    const r = s.round;
    if (!r) return;
    if (Object.values(r.glass ?? {}).some((g) => g.length)) glassSeen++;
    if (s.phase === "reveal" && r.show && !seenE.has(`${r.no}:${r.hand}`)) {
      seenE.add(`${r.no}:${r.hand}`); revealsE++;
      const count = Object.values(r.show.dice).flat().filter((d) => d === r.show.bid.f || d === 1).length;
      assert.equal(r.show.count, count, "Enhanced: the count is the real dice");
      for (const d of Object.values(r.show.dice).flat()) assert.ok(Number.isInteger(d) && d >= 1 && d <= 6, "every die is 1 to 6");
      if (r.show.kind === "exactly" && r.show.correct) { exactHits++; assert.ok(r.show.bonus >= 1, "a hit EXACTLY shows its bonus rarity"); }
      assert.ok(!JSON.stringify(s).includes('"intel"'), "no intel on the big screen");
    }
  };
  await eb[0].until(() => eb[0].state.phase === "final", 300000);
  assert.equal(leak.length, 0, "no card details in the public view");
  const curseErr = eb.some((b) => b.errors.some((e) => e.code === "mandatory"));
  if (curses) assert.ok(curseErr, "a curse can't be passed");
  assert.ok(eb.some((b) => b.errors.some((e) => e.code === "bad_card")), "unknown cards refused");
  console.log(`✓ Enhanced B: ${preps} card windows, ${uses} one-shots played, ${intels} intel results, ${exactHits} EXACTLY hits, ${bonuses} bonus drafts`);
  console.log(`✓ Enhanced: ${drafts} drafts (${curses} curse, ${picks} picks, ${passes} passes), ${revealsE} reveals on real dice, hidden dice seen ${hiddenSeen}×, glass hand ${glassSeen}×`);
  for (const b of [...eb, etv]) b.ws.close();

  // ---- bots: one human, three bots, Enhanced, the bots play it out ----
  await settings({ timers: { turnSeconds: 2, revealSeconds: 2, chaosSeconds: 1, roundEndSeconds: 2, rollSeconds: 1 }, cards: { draftSeconds: 2, prepSeconds: 2 }, dice: { start: 2 } });
  const codeB = await room();
  const solo = new Bot("Solo");
  await solo.join(codeB);
  for (let i = 0; i < 3; i++) solo.send({ t: "addBot" });
  await solo.until(() => solo.state.players.filter((p) => p.bot).length === 3);
  assert.equal(solo.state.hostId, solo.pid, "a bot is never host");
  assert.equal(new Set(solo.state.players.map((p) => p.avatar)).size, 4, "bots take free avatars");
  solo.send({ t: "setup", rounds: 1, mode: "chaos", cards: true });
  await solo.until(() => solo.state.setup.cards === true && solo.state.setup.rounds === 1);
  solo.send({ t: "start" });
  let botBids = 0, botCalls = 0, botCards = 0;
  const botIds = new Set(solo.state.players.filter((p) => p.bot).map((p) => p.id));
  solo.onState = (s) => {
    const r = s.round;
    if (!r) return;
    botBids = Math.max(botBids, r.bids.filter((b) => botIds.has(b.pid) && !b.auto).length);
    if (r.show && botIds.has(r.show.caller) && !r.show.auto) botCalls++;
    for (const id of botIds) botCards = Math.max(botCards, (r.cards?.[id] ?? []).length);
  };
  await solo.until(() => solo.state.phase === "final", 240000);
  assert.ok(botBids > 0, "bots bid on their own");
  assert.ok(botCalls > 0, "bots call BLUFF or EXACTLY");
  assert.ok(botCards > 0, "bots take cards in drafts");
  console.log(`✓ bots: ${botBids}+ bot bids, ${botCalls} bot calls, bots held up to ${botCards} cards, game finished`);
  solo.ws.close();

  // ---- Pure Chaos cards: only chaos families on, one human playing every card, three bots ----
  {
    const cur = await fetch(`${BASE}/api/admin/settings`, { headers: ADMIN }).then((r) => r.json());
    const fam = cur.settings.cards.families.map((_, i) => (i >= 24 ? 1 : 0));
    await settings({ timers: { turnSeconds: 3, revealSeconds: 2, chaosSeconds: 1, roundEndSeconds: 2, rollSeconds: 1 }, dice: { start: 3 },
      cards: { draftSeconds: 3, prepSeconds: 3, families: fam, curseCurve: Array(9).fill(0), powerRarity: Array(5).fill([0, 20, 30, 25, 25]) } });
    const codeC = await room();
    const ch = new Bot("Chaos");
    await ch.join(codeC);
    for (let i = 0; i < 3; i++) ch.send({ t: "addBot" });
    await ch.until(() => ch.state.players.length === 4);
    ch.send({ t: "setup", rounds: 1, mode: "chaos", cards: true });
    await ch.until(() => ch.state.setup.mode === "chaos" && ch.state.setup.cards);
    ch.send({ t: "start" });
    const seen = new Set();
    let drafted = 0;
    ch.onState = (s) => {
      const r = s.round;
      if (!r) return;
      for (const e of r.events ?? []) seen.add(e.text.split(" ").slice(1, 3).join(" "));
      if (r.show?.ricochet) seen.add("RICOCHET");
      if (r.show?.doubled) seen.add("DOUBLE");
      if (r.show?.harvest) seen.add("HARVEST");
      for (const list of Object.values(r.cards ?? {})) for (const c of list) assert.ok(CHAOS_FAM.includes(c.family), "only chaos cards on: " + c.family);
      const o = s.mine?.offer;
      if (s.phase === "draft" && o && !o.done) {
        const k = `d${r.no}:${r.hand}`; if (ch.k === k) return; ch.k = k; drafted++;
        const card = o.cards.find((c) => !s.mine.cards.some((m) => m.category === c.category)) ?? o.cards[0];
        const same = s.mine.cards.filter((c) => c.category === card.category);
        ch.send({ t: "pick", card: card.id, replace: same.length >= s.mine.slots[card.category] ? same[0].iid : null });
      }
      if (s.phase === "prep" && s.mine?.prep && !s.mine.prep.ready) {
        const k = `p${r.no}:${r.hand}`; if (ch.k2 === k) return; ch.k2 = k;
        const opp = r.active.find((id) => id !== ch.pid);
        for (const c of s.mine.cards) {
          if (c.family === "plague") ch.send({ t: "use", card: c.iid, face: 6 });
          if (c.family === "pickpocket") ch.send({ t: "use", card: c.iid, opp });
          if (c.family === "devil") ch.send({ t: "use", card: c.iid });
        }
        setTimeout(() => ch.send({ t: "ready" }), 200);
      }
      if (s.phase === "bid" && r.turn === ch.pid) {
        const k = `b${r.no}:${r.hand}:${r.bids.length}:${r.events?.length}`; if (ch.k3 === k) return; ch.k3 = k;
        const rev = s.mine?.cards.find((c) => c.family === "reverse");
        if (rev && r.bid && r.bid.pid !== ch.pid && r.active.length >= 3 && !(r.bid.q >= r.total && r.bid.f >= 6)) { seen.add("REVERSE-SENT"); return ch.send({ t: "use", card: rev.iid }); }
        if (r.bid && r.bid.pid !== ch.pid && r.bid.q > r.total / 3) ch.send({ t: "bluff" });
        else ch.send({ t: "bid", q: r.bid ? (r.bid.q + 1 <= r.total ? r.bid.q + 1 : r.bid.q) : 1, f: r.bid ? (r.bid.q + 1 <= r.total ? r.bid.f : r.bid.f + 1) : 6 });
      }
    };
    await ch.until(() => ch.state.phase === "final", 240000);
    assert.ok(drafted > 0, "chaos drafts happened");
    assert.ok(!ch.errors.some((e) => e.code === "server"), "no server errors");
    console.log(`✓ Pure Chaos cards: ${drafted} drafts, seen: ${[...seen].join(", ") || "none"}; game finished`);
    ch.ws.close();
  }

  // ---- time's up: the clock plays for an idle player ----
  await settings({ timers: { turnSeconds: 2 } });
  const code2 = await room();
  const a = new Bot("Idle1"), b2 = new Bot("Idle2");
  await a.join(code2); await b2.join(code2);
  a.send({ t: "setup", rounds: 1, mode: "normal", cards: false });
  a.send({ t: "start" });
  await a.until(() => a.state.phase === "bid");
  await a.until(() => a.state.round.bid?.auto, 8000);
  await a.until(() => a.state.round.bids.length >= 2 || a.state.phase === "reveal", 8000);
  console.log("✓ the clock opens and raises for idle players");
  // Kick mid-round ends the round cleanly.
  a.send({ t: "kick", pid: b2.pid });
  await a.until(() => a.state.phase === "roundEnd" || a.state.phase === "final" || a.state.phase === "reveal", 8000);
  await a.until(() => a.state.phase === "final", 8000);
  assert.equal(a.state.standings[0], a.pid);
  console.log("✓ kick mid-round: last player standing wins");
  a.ws.close(); b2.ws.close();
} catch (e) { failed = true; console.error("✗", e); }
finally { await settings(old); }
process.exit(failed ? 1 : 0);
