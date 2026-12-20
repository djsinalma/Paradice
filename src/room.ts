// Game room: one Durable Object per room code.
// It is the single source of truth for a game: players, the championship, the current round and every die.
//
// Flow: lobby -> roll (everyone rolls under the cup) -> bid (turn by turn: raise, BLUFF or EXACTLY)
// -> reveal (all dice up, someone loses or wins a die) -> roll ... until one player has dice left
// -> roundEnd (championship standings) -> roll (next round) ... -> final.
//
// Secrets: every player only ever receives their own dice. Everyone's dice go out to everyone only in a reveal.
// Ones are wild: they count for whatever face is bid. Bids are on 2 to 6.
//
// Enhanced mode adds cards (src/cards.ts): after every hand the survivors draft a power-up or, when far ahead, a curse.
// Cards change how your dice roll and what you get to see. Hidden dice and other players' cards never leave the server.
import { DurableObject } from "cloudflare:workers";
import type { Settings } from "./settings";
import type { Env } from "./worker";
import { AVATARS, AVATAR_IDS } from "./avatars";
import { BUILD } from "./build";
import { CARD, advantage, bannedFaces, clashes, bonusRarity, cardView, defView, dieOdds, draftFor, exactOdds, rerollOne, rollWith, type CardInst, type Offer } from "./cards";

type Phase = "lobby" | "roll" | "prep" | "draft" | "bid" | "reveal" | "roundEnd" | "final";
type Mode = "normal" | "chaos";

interface Player {
  id: string;
  name: string;
  token: string;
  connected: boolean;
  joinedAt: number;
  avatar: string;
  style: number; // dice look 0..7, unique per table
  wins: number; // rounds won
  pts: number; // championship points: one per player outlasted, per round
  sips: number;
  souls: number; // Pure Chaos: last dice claimed
  bluffs: number; goodBluffs: number; // BLUFF calls, and the ones that caught a lie
  exacts: number; goodExacts: number; // EXACTLY calls, and the ones that hit
  lies: number; // own bids that were called and turned out false
  bot?: boolean; // played by the table itself
}

interface Bid { pid: string; q: number; f: number; auto?: boolean }

interface Showdown {
  kind: "bluff" | "exactly";
  caller: string;
  bidder: string;
  bid: Bid;
  count: number; // dice showing the face, ones included
  correct: boolean; // bluff: the bid held up; exactly: the count was exact
  loser: string | null;
  gainer: string | null;
  out: string | null; // lost their last die
  claimedBy: string | null; // Pure Chaos: took the eliminated player's last die
  dice: Record<string, number[]>; // everyone's dice at the call
  auto?: boolean; // the clock made the call
  ghosts?: Record<string, { idx: number; shown: number }>; // Ghost Die: what its owner thought it showed
  bonus?: number | null; // Enhanced: a hit EXACTLY earns a bonus draft of at least this rarity
  ricochet?: { from: string; to: string } | null; // Pure Chaos card: the loss bounced from the bidder to this player
  doubled?: boolean; // Pure Chaos card: Double Down took two dice off the caller
  harvest?: boolean; // Pure Chaos card: the soul claim took two dice
}

// What an info card told its owner this hand. Private.
interface Intel { card: string; name: string; text: string; who?: string; dice?: number[] }

interface Round {
  no: number;
  seats: string[]; // clockwise
  dice: Record<string, number[]>;
  start: Record<string, number>; // dice at the start of the round
  out: string[]; // elimination order
  hand: number;
  turn: string;
  bid: Bid | null;
  bids: Bid[];
  show: Showdown | null;
  starter: string; // opens the next hand
  winner: string | null;
  champion: string | null; // started with a bonus die
  fallen: string | null; // started with one die less
  sips: Record<string, number>;
  pts: Record<string, number>;
  // Enhanced mode
  inv?: Record<string, CardInst[]>; // cards held (reset every round)
  cooldown?: Record<string, number>; // hands before the next curse can land
  offers?: Record<string, Offer & { done: boolean; chose: string | null }>; // the current draft
  hidden?: Record<string, number[]>; // dice (indexes) their owner can't see this hand
  glass?: Record<string, number[]>; // dice (indexes) on show for everyone this hand
  ghost?: Record<string, { idx: number; shown: number }>; // Ghost Die: the face its owner sees
  intel?: Record<string, Intel[]>; // info card results this hand
  prep?: string[]; // players with something to play before the bidding
  ready?: Record<string, boolean>;
  bonus?: { pid: string; rarity: number } | null; // EXACTLY bonus draft still to come
  draftKind?: "normal" | "bonus";
  dir?: 1 | -1; // Reverse flips the order for the rest of the hand
  events?: { text: string; pid: string; card: string }[]; // Pure Chaos cards played this hand, for everyone to see
}

interface RoomState {
  build?: string;
  code: string;
  createdAt: number;
  lastActivity: number;
  phase: Phase;
  phaseEndsAt: number | null;
  hostId: string | null;
  players: Record<string, Player>;
  parked?: Record<string, Player>; // left the lobby before the first game; kept so a reload gets the same seat back
  settings: Settings | null;
  gameNo: number;
  // lobby choices (host)
  mode: Mode;
  rounds: number; // 1 = single round, 3 or 5 = championship
  party: boolean; // optional drinking rules
  enhanced: boolean; // cards on (Enhanced) or off (Classic)
  // the game
  roundNo: number;
  totalRounds: number;
  round: Round | null;
  history: { no: number; winner: string; out: string[]; champion: string | null; fallen: string | null }[];
  shot: string[]; // final: worst championship takes a shot
}

const IDLE_TTL_MS = 3 * 60 * 60 * 1000;
const FACES = [2, 3, 4, 5, 6];
const STYLES = 8;
const FACE_ONE: Record<number, string> = { 1: "joker", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six" };
const FACE_MANY: Record<number, string> = { 1: "jokers", 2: "twos", 3: "threes", 4: "fours", 5: "fives", 6: "sixes" };
const USED: Record<string, string> = {
  second: "One die rolled again.", fresh: "Your whole hand rolled again.", manip: "One die nudged.",
  clean: "Your curse is lifted.", census: "Counting when the dice lock…", oracle: "Looking when the dice lock…",
}; // dice looks: every player at the table gets their own

function clean(v: unknown, max: number): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
export function rid(n = 8): string {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => abc[x % abc.length]).join("");
}
function rand(n: number): number {
  // Unbiased 0..n-1.
  const lim = Math.floor(0x100000000 / n) * n;
  let x: number;
  do x = crypto.getRandomValues(new Uint32Array(1))[0]; while (x >= lim);
  return x % n;
}
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const roll = (n: number) => Array.from({ length: n }, () => 1 + rand(6)).sort((a, b) => a - b);

// A raise: more dice (any face), or the same number of dice with a higher face.
export function beats(q: number, f: number, prev: { q: number; f: number } | null): boolean {
  if (!prev) return true;
  return q > prev.q || (q === prev.q && f > prev.f);
}

export class Room extends DurableObject<Env> {
  state: RoomState | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>("state")) ?? null;
      const s = this.state;
      if (s && s.build !== BUILD) {
        // Room from an older version: keep the code and the players, drop any game in progress.
        s.build = BUILD;
        s.mode = s.mode ?? "normal"; s.rounds = s.rounds ?? 3; s.party = s.party ?? true; s.enhanced = s.enhanced ?? true;
        this.resetGame(s);
        for (const p of Object.values(s.players ?? {})) {
          if (!p.avatar || !AVATAR_IDS.has(p.avatar)) p.avatar = shuffle(AVATARS.map((a) => a.id))[0];
          p.style = Number.isInteger(p.style) ? p.style % STYLES : 0;
          this.resetPlayer(p);
        }
        await ctx.storage.put("state", s);
      }
    });
  }

  resetPlayer(p: Player) {
    p.wins = 0; p.pts = 0; p.sips = 0; p.souls = 0; p.bluffs = 0; p.goodBluffs = 0; p.exacts = 0; p.goodExacts = 0; p.lies = 0;
  }

  resetGame(s: RoomState) {
    s.phase = "lobby"; s.phaseEndsAt = null; s.settings = null;
    s.roundNo = 0; s.totalRounds = 0; s.round = null; s.history = []; s.shot = [];
  }

  async save() {
    if (!this.state) return;
    await this.ctx.storage.put("state", this.state);
    await this.schedule();
  }

  async schedule() {
    if (!this.state) return;
    const idleAt = this.state.lastActivity + IDLE_TTL_MS;
    const at = this.state.phaseEndsAt ? Math.min(this.state.phaseEndsAt, idleAt) : idleAt;
    await this.ctx.storage.setAlarm(at);
  }

  configStub() { return this.env.CONFIG.get(this.env.CONFIG.idFromName("global")); }

  // ---- RPC from the worker ---------------------------------------------------
  async create(code: string): Promise<boolean> {
    if (this.state && Date.now() - this.state.lastActivity < IDLE_TTL_MS) return false;
    const now = Date.now();
    const s = { build: BUILD, code, createdAt: now, lastActivity: now, hostId: null, players: {}, gameNo: 0, mode: "normal", rounds: 3, party: true, enhanced: true } as unknown as RoomState;
    this.resetGame(s);
    this.state = s;
    await this.save();
    return true;
  }

  async exists(): Promise<boolean> {
    return !!this.state && Date.now() - this.state.lastActivity < IDLE_TTL_MS;
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null });
    if (!(await this.exists())) {
      server.send(JSON.stringify({ t: "error", code: "no_room", message: "This room doesn't exist (anymore)." }));
      server.close(4404, "no room");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- WebSocket handlers (hibernation API) ---------------------------------
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    try { await this.handleMessage(ws, raw); }
    catch (e: any) { console.error("room message failed", this.state?.code, e?.stack || e); try { this.sendError(ws, "server", "Something glitched. Try again."); } catch {} }
  }

  async handleMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (!this.state) return;
    let msg: any;
    try { msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)); } catch { return; }
    const att = (ws.deserializeAttachment() ?? {}) as { pid: string | null };
    const s = this.state;

    if (msg.t === "ping") { ws.send(JSON.stringify({ t: "pong", serverNow: Date.now() })); return; }
    s.lastActivity = Date.now();
    if (msg.t === "join") return this.onJoin(ws, msg);
    if (msg.t === "present") return this.onPresent(ws);

    const pid = att.pid;
    if (!pid || !s.players[pid]) { this.sendError(ws, "not_joined", "Join the room first."); return; }
    const isHost = s.hostId === pid;
    const me = s.players[pid];

    switch (msg.t) {
      case "react":
        return this.onReact(pid, msg.e);
      case "start":
        if (!isHost) return this.sendError(ws, "not_host", "Only the host can start.");
        return this.startGame(ws);
      case "avatar":
        if (!AVATAR_IDS.has(msg.id)) return;
        me.avatar = msg.id;
        return this.commit();
      case "style": {
        const st = Number(msg.style);
        if (!Number.isInteger(st) || st < 0 || st >= STYLES) return;
        if (Object.values(s.players).some((p) => p.id !== pid && p.style === st)) return this.sendError(ws, "style_taken", "Someone else rolls with those dice.");
        me.style = st;
        return this.commit();
      }
      case "setup": {
        if (!isHost || s.phase !== "lobby") return;
        if (msg.mode === "normal" || msg.mode === "chaos") s.mode = msg.mode;
        if ([1, 3, 5].includes(Number(msg.rounds))) s.rounds = Number(msg.rounds);
        if (typeof msg.party === "boolean") s.party = msg.party;
        if (typeof msg.cards === "boolean") s.enhanced = msg.cards;
        return this.commit();
      }
      case "addBot":
        if (!isHost || (s.phase !== "lobby" && s.phase !== "final")) return;
        return this.addBot(ws);
      case "pick":
        return this.onPick(ws, pid, String(msg.card ?? ""), msg.replace ? String(msg.replace) : null);
      case "pass":
        return this.onPick(ws, pid, null, null);
      case "use":
        return this.onUse(ws, pid, msg);
      case "aim":
        return this.onAim(ws, pid, msg);
      case "ready":
        return this.onReady(pid);
      case "bid":
        return this.onBid(ws, pid, Number(msg.q), Number(msg.f));
      case "bluff":
      case "exactly":
        return this.onCall(ws, pid, msg.t);
      case "skip":
        if (!isHost || s.phase === "lobby" || s.phase === "final") return;
        return this.advance();
      case "again":
        if (!isHost || s.phase !== "final") return;
        this.resetGame(s);
        return this.commit();
      case "kick": {
        if (!isHost || msg.pid === pid || !s.players[msg.pid]) return;
        for (const other of this.ctx.getWebSockets()) {
          const a = other.deserializeAttachment() as { pid: string | null };
          if (a?.pid === msg.pid) { other.send(JSON.stringify({ t: "kicked" })); other.close(4000, "kicked"); }
        }
        this.dropFromRound(msg.pid);
        delete s.players[msg.pid];
        if (s.phase === "roundEnd" || s.phase === "lobby" || s.phase === "final") return this.commit();
        return this.afterDrop();
      }
    }
  }

  async commit() {
    await this.save();
    this.broadcast();
  }

  async webSocketClose(ws: WebSocket) { try { if ((ws.deserializeAttachment() as any)?.screen) { this.broadcast(ws); return; } await this.onDisconnect(ws); } catch (e: any) { console.error("close failed", e?.stack || e); } }
  async webSocketError(ws: WebSocket) { try { await this.onDisconnect(ws); } catch (e: any) { console.error("error handler failed", e?.stack || e); } }

  async onDisconnect(ws: WebSocket) {
    const s = this.state;
    if (!s) return;
    const att = ws.deserializeAttachment() as { pid: string | null } | null;
    const pid = att?.pid;
    if (!pid || !s.players[pid]) return;
    const stillOpen = this.ctx.getWebSockets().some((o) => o !== ws && o.readyState === WebSocket.OPEN && (o.deserializeAttachment() as any)?.pid === pid);
    if (stillOpen) return;
    s.players[pid].connected = false;
    if (s.phase === "lobby" && !s.gameNo) { (s.parked ??= {})[pid] = s.players[pid]; delete s.players[pid]; }
    if (s.hostId === pid) s.hostId = this.humanIds()[0] ?? s.hostId;
    // Gone on their own turn: the clock gets short, then it plays for them.
    if (s.phase === "bid" && s.round?.turn === pid && s.phaseEndsAt) s.phaseEndsAt = Math.min(s.phaseEndsAt, Date.now() + 10000);
    if (s.phase === "prep" && s.round && !this.prepWaiting(s.round)) return this.lockDice();
    await this.commit();
  }

  async alarm() {
    try { await this.onAlarm(); }
    catch (e: any) {
      console.error("room alarm failed", this.state?.code, e?.stack || e);
      if (this.state?.phaseEndsAt) { this.state.phaseEndsAt = Date.now() + 3000; await this.save(); }
    }
  }

  async onAlarm() {
    const s = this.state;
    if (!s) return;
    const now = Date.now();
    if (now - s.lastActivity >= IDLE_TTL_MS) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4410, "expired");
      await this.ctx.storage.deleteAll();
      this.state = null;
      return;
    }
    if (s.phaseEndsAt && now >= s.phaseEndsAt - 250) await this.advance();
    else await this.schedule();
  }

  // ---- Joining -----------------------------------------------------------------
  async onJoin(ws: WebSocket, msg: any) {
    const s = this.state!;
    let player = msg.pid && s.players[msg.pid];
    // Back in the lobby after a reload, a wrong tap or an app switch: same name, avatar and seat as before.
    const back = msg.pid ? s.parked?.[msg.pid] : undefined;
    if (back) delete s.parked![msg.pid];
    const clash = (o: Player) => (["avatar", "color", "seat"] as const).some((k) => (back as any)?.[k] !== undefined && (o as any)[k] === (back as any)[k]);
    if (!player && back && back.token === msg.token && s.phase === "lobby" && !Object.values(s.players).some(clash)) player = s.players[back.id] = back;
    if (player && player.token === msg.token) {
      player.connected = true;
    } else {
      const max = s.settings?.game.maxPlayers ?? (await this.configStub().get()).game.maxPlayers;
      if (Object.keys(s.players).length >= max) return this.sendError(ws, "full", `This table is full (${max} players).`);
      let name = clean(msg.name, 16) || "Player";
      const taken = new Set(Object.values(s.players).map((p) => p.name.toLowerCase()));
      let n = 2;
      const base = name;
      while (taken.has(name.toLowerCase())) name = `${base.slice(0, 14)}${n++}`;
      const takenAv = new Set(Object.values(s.players).map((p) => p.avatar));
      const freeAv = AVATARS.map((a) => a.id).filter((a) => !takenAv.has(a));
      const avatar = shuffle(freeAv.length ? freeAv : AVATARS.map((a) => a.id))[0];
      const usedSt = new Set(Object.values(s.players).map((p) => p.style));
      const style = [...Array(STYLES).keys()].find((i) => !usedSt.has(i)) ?? 0;
      player = { id: rid(10), name, token: rid(24), connected: true, joinedAt: Date.now(), avatar, style } as Player;
      this.resetPlayer(player);
      s.players[player.id] = player;
    }
    if (!s.hostId || !s.players[s.hostId] || !s.players[s.hostId].connected || s.players[s.hostId].bot) s.hostId = player.id;
    ws.serializeAttachment({ pid: player.id });
    ws.send(JSON.stringify({ t: "welcome", pid: player.id, token: player.token, code: s.code, build: BUILD }));
    await this.commit();
  }

  // Live reactions: a phone throws an emoji onto the big screen. Not game state: nothing is saved,
  // only Presentation Mode screens get it. One per player every 400 ms.
  private reactAt = new Map<string, number>();
  onReact(pid: string, e: unknown) {
    const i = Number(e);
    if (!Number.isInteger(i) || i < 0 || i > 5) return;
    const now = Date.now();
    if (now - (this.reactAt.get(pid) ?? 0) < 400) return;
    this.reactAt.set(pid, now);
    const out = JSON.stringify({ t: "react", pid, e: i });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN || !(ws.deserializeAttachment() as any)?.screen) continue;
      try { ws.send(out); } catch { /* closing */ }
    }
  }

  // Presentation Mode: a big screen (TV, beamer) that watches the table without playing.
  async onPresent(ws: WebSocket) {
    const s = this.state!;
    ws.serializeAttachment({ pid: null, screen: true });
    ws.send(JSON.stringify({ t: "welcome", screen: true, code: s.code, build: BUILD }));
    await this.commit();
  }

  // ---- Engine ----------------------------------------------------------------
  connectedIds(): string[] {
    return Object.values(this.state!.players).sort((a, b) => a.joinedAt - b.joinedAt).filter((p) => p.connected).map((p) => p.id);
  }
  humanIds(): string[] { return this.connectedIds().filter((id) => !this.state!.players[id].bot); }
  isBot(id: string): boolean { return !!this.state!.players[id]?.bot; }

  // The host fills the table with bots: they take a free avatar (and its name) and play by the odds.
  async addBot(ws: WebSocket) {
    const s = this.state!;
    const max = s.settings?.game.maxPlayers ?? (await this.configStub().get()).game.maxPlayers;
    if (Object.keys(s.players).length >= max) return this.sendError(ws, "full", `This table is full (${max} players).`);
    const takenAv = new Set(Object.values(s.players).map((p) => p.avatar));
    const free = AVATARS.filter((a) => !takenAv.has(a.id));
    const av = shuffle(free.length ? free : [...AVATARS])[0];
    const taken = new Set(Object.values(s.players).map((p) => p.name.toLowerCase()));
    // Short names fit the seats: "Acrobatic Anna" plays as "Anna", "Kinky K" stays "Kinky K".
    const last = av.name.split(" ").pop()!;
    const short = last.length >= 3 ? last : av.name;
    let name = short.slice(0, 16), n = 2;
    while (taken.has(name.toLowerCase())) name = `${short.slice(0, 14)}${n++}`;
    const usedSt = new Set(Object.values(s.players).map((p) => p.style));
    const style = [...Array(STYLES).keys()].find((i) => !usedSt.has(i)) ?? 0;
    const bot = { id: rid(10), name, token: rid(24), connected: true, joinedAt: Date.now(), avatar: av.id, style, bot: true } as Player;
    this.resetPlayer(bot);
    s.players[bot.id] = bot;
    await this.commit();
  }

  setPhase(phase: Phase, seconds: number | null) {
    const s = this.state!;
    s.phase = phase;
    s.phaseEndsAt = seconds ? Date.now() + seconds * 1000 : null;
  }

  active(r: Round): string[] { return r.seats.filter((id) => (r.dice[id]?.length ?? 0) > 0 && !r.out.includes(id)); }
  totalDice(r: Round): number { return this.active(r).reduce((n, id) => n + r.dice[id].length, 0); }

  // Next player still in, clockwise from (and not counting) pid. pid itself may be out already.
  nextActive(r: Round, pid: string): string {
    const n = r.seats.length;
    const i = r.seats.indexOf(pid);
    const dir = r.dir ?? 1;
    for (let k = 1; k <= n; k++) {
      const id = r.seats[(((i + dir * k) % n) + n) % n];
      if (this.active(r).includes(id)) return id;
    }
    return this.active(r)[0];
  }

  async startGame(ws: WebSocket) {
    const s = this.state!;
    if (s.phase !== "lobby" && s.phase !== "final") return;
    const settings = await this.configStub().get();
    const connected = this.connectedIds();
    if (connected.length < settings.game.minPlayers) return this.sendError(ws, "too_few", `You need at least ${settings.game.minPlayers} players.`);
    this.resetGame(s);
    s.settings = settings;
    for (const p of Object.values(s.players)) {
      if (!p.connected) { delete s.players[p.id]; continue; }
      this.resetPlayer(p);
    }
    s.gameNo += 1;
    s.totalRounds = s.rounds || settings.game.rounds;
    await this.nextRound();
  }

  // Championship mode: last round's winner starts with a bonus die, the first to fall with one die less.
  async nextRound() {
    const s = this.state!;
    const st = s.settings!;
    const seats = this.connectedIds();
    if (s.roundNo >= s.totalRounds || seats.length < 2) return this.finish();
    const last = s.history[s.history.length - 1];
    const champion = last && seats.includes(last.winner) ? last.winner : null;
    const fallen = last && last.out[0] && seats.includes(last.out[0]) && last.out[0] !== champion ? last.out[0] : null;
    const start: Record<string, number> = {};
    for (const id of seats) start[id] = id === champion ? st.dice.start + 1 : id === fallen ? Math.max(1, st.dice.start - 1) : st.dice.start;
    s.roundNo += 1;
    // The first round opens with a random player, later rounds with the champion (or whoever sits next).
    const opener = champion ?? (last ? seats[0] : seats[rand(seats.length)]);
    s.round = {
      no: s.roundNo, seats, dice: {}, start, out: [], hand: 0, turn: opener, bid: null, bids: [], show: null,
      starter: opener, winner: null, champion, fallen, sips: {}, pts: {},
    };
    for (const id of seats) s.round.dice[id] = Array(start[id]).fill(0);
    if (s.enhanced) {
      // Cards reset every round; the round opens with a draft so everyone starts with something.
      s.round.inv = Object.fromEntries(seats.map((id) => [id, []]));
      s.round.cooldown = Object.fromEntries(seats.map((id) => [id, 0]));
      return this.startDraft();
    }
    await this.nextHand();
  }

  async nextHand() {
    const s = this.state!;
    const r = s.round!;
    r.hand += 1;
    r.hidden = {}; r.glass = {}; r.ghost = {}; r.intel = {}; r.prep = []; r.ready = {}; r.offers = undefined; r.dir = 1; r.events = [];
    for (const id of this.active(r)) {
      if (!s.enhanced) { r.dice[id] = roll(r.dice[id].length); continue; }
      const out = rollWith(r.dice[id].length, r.inv?.[id] ?? [], rand);
      r.dice[id] = out.dice;
      if (out.hiddenIdx.length) r.hidden[id] = out.hiddenIdx;
      if (out.glass.length) r.glass[id] = out.glass;
      if (out.ghost) r.ghost[id] = out.ghost;
    }
    r.bid = null; r.bids = []; r.show = null;
    r.turn = this.active(r).includes(r.starter) ? r.starter : this.nextActive(r, r.starter);
    this.setPhase("roll", s.settings!.timers.rollSeconds);
    await this.commit();
  }

  // ---- Cards (Enhanced) ----------------------------------------------------------
  // A hand is over: curses tick down, cooldowns run out.
  tickCards(r: Round) {
    const cfg = this.state!.settings!.cards;
    for (const id of r.seats) {
      const inv = r.inv?.[id];
      if (!inv) continue;
      let expired = false;
      for (const c of inv) if (CARD[c.def]?.category === "curse" && c.hands != null) { c.hands -= 1; if (c.hands <= 0) expired = true; }
      r.inv![id] = inv.filter((c) => !(CARD[c.def]?.category === "curse" && c.hands != null && c.hands <= 0));
      if (expired) r.cooldown![id] = cfg.curseCooldown;
      else if (!r.inv![id].some((c) => CARD[c.def]?.category === "curse")) r.cooldown![id] = Math.max(0, (r.cooldown![id] ?? 0) - 1);
    }
  }

  // Everyone still in gets a private draft, all at the same time. Who's behind gets better power-ups,
  // who's far ahead risks a curse.
  async startDraft() {
    const s = this.state!;
    const r = s.round!;
    const st = s.settings!;
    const act = this.active(r);
    r.offers = {};
    r.draftKind = "normal";
    for (const id of act) {
      const opp = act.filter((o) => o !== id).map((o) => r.dice[o].length);
      const adv = advantage(r.dice[id].length, opp, st.dice.start);
      const offer = draftFor(adv, r.inv![id] ?? [], r.cooldown![id] ?? 0, st.cards, rand, 0, s.mode === "chaos");
      if (offer) r.offers[id] = { ...offer, done: false, chose: null };
    }
    if (!Object.keys(r.offers).length) return this.nextHand();
    this.botDrafts();
    if (!Object.entries(r.offers).some(([id, o]) => !o.done && s.players[id]?.connected)) { this.setPhase("draft", 3); return this.commit(); }
    this.setPhase("draft", st.cards.draftSeconds);
    await this.commit();
  }

  // Take a card (card = id, replace = a held card to give up when the slots are full) or pass (card = null).
  async onPick(ws: WebSocket, pid: string, card: string | null, replace: string | null) {
    const s = this.state!;
    const r = s.round;
    const offer = r?.offers?.[pid];
    if (s.phase !== "draft" || !r || !offer || offer.done) return this.sendError(ws, "closed", "No draft for you right now.");
    if (card === null) {
      if (offer.mandatory) return this.sendError(ws, "mandatory", "Curses can't be refused. Pick one.");
      offer.done = true;
    } else {
      if (!offer.cards.includes(card)) return this.sendError(ws, "bad_card", "That card isn't on offer.");
      const err = this.giveCard(pid, card, replace);
      if (err) return this.sendError(ws, "slots_full", err);
      offer.done = true; offer.chose = card;
    }
    const waiting = Object.entries(r.offers!).some(([id, o]) => !o.done && s.players[id]?.connected);
    if (!waiting) return this.endDraft();
    await this.commit();
  }

  giveCard(pid: string, card: string, replace: string | null): string | null {
    const s = this.state!;
    const r = s.round!;
    const cfg = s.settings!.cards;
    const def = CARD[card];
    const inv = (r.inv![pid] ??= []);
    const slots = def.category === "permanent" ? cfg.permanentSlots : def.category === "consumable" ? cfg.consumableSlots : cfg.curseSlots;
    const same = inv.filter((c) => CARD[c.def]?.category === def.category);
    if (same.length >= slots) {
      if (!replace || !same.some((c) => c.iid === replace)) return "Your slots are full. Pick a card to give up.";
      r.inv![pid] = inv.filter((c) => c.iid !== replace);
    }
    const inst: CardInst = { iid: rid(6), def: card };
    if (def.category === "curse") inst.hands = def.params.hands ?? cfg.curseHands;
    if (def.family === "prophet") inst.extra = 2 + rand(5);
    r.inv![pid].push(inst);
    return null;
  }

  // Bots take the rarest card that fits (dice changers before one-shots, which they don't play), giving up their weakest if full.
  botDrafts() {
    const s = this.state!;
    const r = s.round!;
    for (const [id, o] of Object.entries(r.offers ?? {})) {
      if (!this.isBot(id) || o.done) continue;
      const score = (cid: string) => { const d = CARD[cid]; return d.rarity * 10 + (d.category === "permanent" && !d.info ? 5 : 0) + (d.category === "consumable" && !d.trigger ? -20 : 0) + rand(4); };
      const ranked = [...o.cards].sort((a, b) => (o.mandatory ? score(a) - score(b) : score(b) - score(a)));
      o.done = true;
      for (const cid of ranked) {
        if (!o.mandatory && score(cid) < 0) continue;
        if (!this.giveCard(id, cid, null)) { o.chose = cid; break; }
        const d = CARD[cid];
        const weakest = (r.inv![id] ?? []).filter((c) => CARD[c.def]?.category === d.category).sort((a, b) => CARD[a.def].rarity - CARD[b.def].rarity)[0];
        if (weakest && (o.mandatory || CARD[weakest.def].rarity < d.rarity) && !this.giveCard(id, cid, weakest.iid)) { o.chose = cid; break; }
      }
    }
  }

  // Time's up (or everyone chose): power-ups not taken are skipped, curses land anyway.
  async endDraft() {
    const s = this.state!;
    const r = s.round!;
    for (const [id, o] of Object.entries(r.offers ?? {})) {
      if (o.done) continue;
      o.done = true;
      if (o.mandatory && this.active(r).includes(id)) {
        const card = o.cards[rand(o.cards.length)];
        if (!this.giveCard(id, card, null)) o.chose = card;
      }
    }
    if (r.draftKind === "bonus") { r.draftKind = "normal"; return this.afterBonus(); }
    return this.nextHand();
  }

  // What a player may see of their own dice: hidden ones go to the end as null, so the order gives nothing away.
  visibleDice(pid: string): (number | null)[] | null {
    const s = this.state!;
    const r = s.round;
    if (!r || !r.dice[pid]) return null;
    const live = s.phase === "roll" || s.phase === "prep" || s.phase === "bid";
    if (!live) return r.dice[pid];
    const hid = r.hidden?.[pid] ?? [];
    const g = r.ghost?.[pid];
    const seen = r.dice[pid].map((v, i) => (g && g.idx === i ? g.shown : v));
    return [...seen.filter((_, i) => !hid.includes(i)), ...hid.map(() => null)];
  }

  // Visible position (as the phone shows it) -> real die index.
  realIdx(pid: string, v: number): number | null {
    const r = this.state!.round!;
    const hid = r.hidden?.[pid] ?? [];
    const order = r.dice[pid].map((_, i) => i).filter((i) => !hid.includes(i));
    return Number.isInteger(v) && v >= 0 && v < order.length ? order[v] : null;
  }

  // ---- Before the bidding (Enhanced): one-shot cards and info cards ----------------
  // Anyone holding a one-shot card, or an info card that needs aiming, gets a short window. Everyone else waits.
  async startPrep() {
    const s = this.state!;
    const r = s.round!;
    r.prep = this.active(r).filter((id) => !this.isBot(id) && (r.inv?.[id] ?? []).some((c) => {
      const d = CARD[c.def];
      return d && ((d.category === "consumable" && !d.trigger && !d.onTurn) || (d.info && d.target));
    }));
    r.ready = {};
    if (!r.prep.length || !this.prepWaiting(r)) return this.lockDice();
    this.setPhase("prep", s.settings!.cards.prepSeconds);
    await this.commit();
  }

  prepWaiting(r: Round): boolean {
    return (r.prep ?? []).some((id) => !r.ready?.[id] && this.state!.players[id]?.connected && this.active(r).includes(id));
  }

  async onReady(pid: string) {
    const s = this.state!;
    const r = s.round;
    if (s.phase !== "prep" || !r) return;
    r.ready![pid] = true;
    if (!this.prepWaiting(r)) return this.lockDice();
    await this.commit();
  }

  // Aim an info card that works every hand (Spy, Sixth Sense, Radar). Kept for later hands.
  async onAim(ws: WebSocket, pid: string, msg: any) {
    const s = this.state!;
    const r = s.round;
    if (!r || !(s.phase === "prep" || s.phase === "roll" || s.phase === "draft")) return this.sendError(ws, "closed", "Aim before the bidding starts.");
    const inst = (r.inv?.[pid] ?? []).find((c) => c.iid === String(msg.card));
    const d = inst && CARD[inst.def];
    if (!inst || !d?.target) return this.sendError(ws, "bad_card", "That card can't be aimed.");
    if (d.target.opp && msg.opp != null) {
      if (!this.active(r).includes(String(msg.opp)) || msg.opp === pid) return this.sendError(ws, "bad_target", "Pick an opponent who's still in.");
      inst.opp = String(msg.opp);
    }
    if (d.target.face && msg.face != null) {
      if (!FACES.includes(Number(msg.face))) return this.sendError(ws, "bad_target", "Pick a face from 2 to 6.");
      inst.face = Number(msg.face);
    }
    await this.commit();
  }

  // Play a one-shot card. Dice can only change here, before the bidding: bids rest on a fixed set of dice.
  async onUse(ws: WebSocket, pid: string, msg: any) {
    const s = this.state!;
    const r = s.round;
    if (s.phase === "bid" && r) return this.onReverse(ws, pid, msg);
    if (s.phase !== "prep" || !r || !this.active(r).includes(pid)) return this.sendError(ws, "closed", "One-shot cards are played after the roll, before the bidding.");
    const inv = r.inv?.[pid] ?? [];
    const inst = inv.find((c) => c.iid === String(msg.card));
    const d = inst && CARD[inst.def];
    if (!inst || !d || d.category !== "consumable") return this.sendError(ws, "bad_card", "You don't hold that card.");
    const dice = r.dice[pid];
    const pickDie = () => {
      const i = this.realIdx(pid, Number(msg.die));
      if (i == null) this.sendError(ws, "bad_die", "Tap one of your dice you can see.");
      return i;
    };
    const touched = (i: number) => { if (r.ghost?.[pid]?.idx === i) delete r.ghost[pid]; };
    switch (d.family) {
      case "second": {
        const i = pickDie(); if (i == null) return;
        dice[i] = rerollOne(dice, i, inv, rand); touched(i);
        break;
      }
      case "fresh": {
        const out = rollWith(dice.length, inv, rand);
        r.dice[pid] = out.dice;
        r.hidden![pid] = out.hiddenIdx; r.glass![pid] = out.glass;
        if (out.ghost) r.ghost![pid] = out.ghost; else delete r.ghost?.[pid];
        break;
      }
      case "manip": {
        const i = pickDie(); if (i == null) return;
        const dir = Number(msg.dir) === -1 ? -1 : 1;
        const shown = r.ghost?.[pid]?.idx === i ? r.ghost[pid].shown : dice[i];
        const v = shown + dir;
        if (v < 1 || v > 6) return this.sendError(ws, "bad_die", dir > 0 ? "A six can't go up." : "A joker can't go down.");
        if (bannedFaces(inv).has(v)) return this.sendError(ws, "bad_die", "Your cards don't allow that face.");
        dice[i] = v; touched(i);
        break;
      }
      case "clean": {
        const curse = inv.find((c) => CARD[c.def]?.category === "curse");
        if (!curse) return this.sendError(ws, "no_curse", "No curse on you to lift.");
        r.inv![pid] = inv.filter((c) => c !== curse);
        delete r.hidden?.[pid]; delete r.glass?.[pid]; delete r.ghost?.[pid];
        r.cooldown![pid] = s.settings!.cards.curseCooldown;
        break;
      }
      case "census": {
        const f = Number(msg.face);
        if (!FACES.includes(f)) return this.sendError(ws, "bad_target", "Pick a face from 2 to 6.");
        inst.face = f;
        break; // counted when the dice lock
      }
      case "oracle": {
        const o = String(msg.opp ?? "");
        if (!this.active(r).includes(o) || o === pid) return this.sendError(ws, "bad_target", "Pick an opponent who's still in.");
        if ((r.dice[o]?.length ?? 0) < 2) return this.sendError(ws, "bad_target", "Not on a player down to one die. That would decide the duel.");
        inst.opp = o;
        break; // read when the dice lock
      }
      // ---- Pure Chaos ----
      case "plague": {
        const f = Number(msg.face);
        if (!FACES.includes(f)) return this.sendError(ws, "bad_target", "Pick a face from 2 to 6.");
        // Every die on the table showing that face rolls again, through its owner's cards, and can't land on it.
        for (const id of this.active(r)) {
          const held = r.inv?.[id] ?? [];
          r.dice[id].forEach((v, i) => {
            if (v !== f) return;
            let nv = v;
            for (let k = 0; k < 60 && nv === f; k++) nv = rerollOne(r.dice[id], i, held, rand);
            if (nv === f) nv = [1, 2, 3, 4, 5, 6].find((x) => x !== f && !bannedFaces(held).has(x)) ?? 1;
            r.dice[id][i] = nv;
            if (r.ghost?.[id]?.idx === i) delete r.ghost[id];
          });
        }
        (r.events ??= []).push({ pid, card: d.id, text: `${s.players[pid]?.name ?? "?"} spread the Plague: no ${FACE_MANY[f]} this hand.` });
        break;
      }
      case "pickpocket": {
        const o = String(msg.opp ?? "");
        if (!this.active(r).includes(o) || o === pid) return this.sendError(ws, "bad_target", "Pick an opponent who's still in.");
        const loot = (r.inv?.[o] ?? []).filter((c) => CARD[c.def]?.category !== "curse" && !(c as any).played);
        if (!loot.length) return this.sendError(ws, "bad_target", `${s.players[o]?.name ?? "They"} has no blessing to steal.`);
        const got = loot[rand(loot.length)];
        const gd = CARD[got.def];
        r.inv![o] = r.inv![o].filter((c) => c !== got);
        // Into my pockets: the card itself is played already, so its slot is free; a full slot gives up my weakest.
        r.inv![pid] = (r.inv![pid] ?? []).filter((c) => c !== inst);
        const mineNow = r.inv![pid];
        const same = mineNow.filter((c) => CARD[c.def]?.category === gd.category);
        const cfg = s.settings!.cards;
        const slots = gd.category === "permanent" ? cfg.permanentSlots : cfg.consumableSlots;
        if (same.length >= slots) { const weakest = same.sort((a, b) => CARD[a.def].rarity - CARD[b.def].rarity)[0]; r.inv![pid] = mineNow.filter((c) => c !== weakest); }
        if (clashes(gd, r.inv![pid])) r.inv![pid] = r.inv![pid].filter((c) => !clashes(gd, [c]));
        r.inv![pid].push({ iid: rid(6), def: got.def, ...(got.extra ? { extra: got.extra } : {}) });
        (r.events ??= []).push({ pid, card: d.id, text: `${s.players[pid]?.name ?? "?"} picked ${s.players[o]?.name ?? "?"}'s pocket: ${gd.name}.` });
        (r.intel![pid] ??= []).push({ card: d.id, name: d.name, text: `You stole ${gd.name}. It works from the next roll.` });
        await this.commit();
        return;
      }
      case "devil": {
        if (bannedFaces(inv).has(1)) return this.sendError(ws, "bad_card", "Your curse forbids jokers. The devil can't help you now.");
        r.dice[pid] = dice.map(() => 1);
        delete r.ghost?.[pid];
        (r.events ??= []).push({ pid, card: d.id, text: `${s.players[pid]?.name ?? "?"} made a deal with the devil.` });
        break;
      }
      default: return this.sendError(ws, "bad_card", "That card isn't played like this.");
    }
    // One-shot: gone once played. Census and Oracle are read at the lock, so they wait there as "played".
    if (d.family === "census" || d.family === "oracle") (inst as any).played = true;
    else r.inv![pid] = (r.inv![pid] ?? []).filter((c) => c !== inst);
    (r.intel![pid] ??= []).push({ card: d.id, name: d.name, text: USED[d.family] ?? "Played." });
    await this.commit();
  }

  // Dice are final now. Info cards read the real dice, then the bidding starts.
  async lockDice() {
    const s = this.state!;
    const r = s.round!;
    const act = this.active(r);
    const name = (id: string) => s.players[id]?.name ?? "?";
    for (const pid of act) {
      const inv = r.inv?.[pid] ?? [];
      const opps = act.filter((o) => o !== pid);
      if (!opps.length) continue;
      const out = (r.intel![pid] ??= []);
      const word = (f: number, n = 2) => (n === 1 ? FACE_ONE[f] : FACE_MANY[f]);
      for (const inst of [...inv]) {
        const d = CARD[inst.def];
        if (!d?.info) continue;
        if (d.category === "consumable" && !(inst as any).played) continue;
        const anyOpp = (min = 1) => {
          const ok = opps.filter((o) => r.dice[o].length >= min);
          if (inst.opp && ok.includes(inst.opp)) return inst.opp;
          return ok.length ? ok[rand(ok.length)] : null;
        };
        const face = inst.face && FACES.includes(inst.face) ? inst.face : FACES[rand(FACES.length)];
        switch (d.family) {
          case "halftruth": {
            const o = opps[rand(opps.length)];
            const v = r.dice[o][rand(r.dice[o].length)];
            out.push({ card: d.id, name: d.name, who: o, text: `One of ${name(o)}'s dice is ${v % 2 ? "odd" : "even"}.` });
            break;
          }
          case "spy": {
            const o = anyOpp(2);
            if (!o) { out.push({ card: d.id, name: d.name, text: "Everyone's down to one die. Your spy lies low." }); break; }
            const v = r.dice[o][rand(r.dice[o].length)];
            out.push({ card: d.id, name: d.name, who: o, dice: [v], text: `${name(o)} has a ${FACE_ONE[v]}.` });
            break;
          }
          case "sixth": {
            const o = anyOpp(1)!;
            const yes = r.dice[o].includes(face);
            out.push({ card: d.id, name: d.name, who: o, text: `${name(o)} ${yes ? "has" : "has no"} ${yes ? `at least one ${FACE_ONE[face]}` : word(face)} (jokers not counted).` });
            break;
          }
          case "radar": {
            const yes = opps.some((o) => r.dice[o].includes(face));
            out.push({ card: d.id, name: d.name, text: yes ? `${word(face)[0].toUpperCase()}${word(face).slice(1)} are out there (jokers not counted).` : `No opponent rolled a ${FACE_ONE[face]} (jokers not counted).` });
            break;
          }
          case "census": {
            const n = act.reduce((a, id) => a + r.dice[id].filter((v) => v === face).length, 0);
            out.push({ card: d.id, name: d.name, text: `Exactly ${n} ${word(face, n)} on the table, yours included (jokers not counted).` });
            r.inv![pid] = (r.inv![pid] ?? []).filter((c) => c !== inst);
            break;
          }
          case "oracle": {
            const o = inst.opp && opps.includes(inst.opp) && r.dice[inst.opp].length >= 2 ? inst.opp : null;
            if (o) out.push({ card: d.id, name: d.name, who: o, dice: [...r.dice[o]].sort((a, b) => a - b), text: `${name(o)}'s whole hand.` });
            r.inv![pid] = (r.inv![pid] ?? []).filter((c) => c !== inst);
            break;
          }
        }
      }
    }
    this.turnTimer();
    await this.commit();
  }

  // The EXACTLY bonus comes first, on its own, then the normal draft.
  async startBonusDraft() {
    const s = this.state!;
    const r = s.round!;
    const st = s.settings!;
    const b = r.bonus!;
    r.bonus = null;
    const act = this.active(r);
    const opp = act.filter((o) => o !== b.pid).map((o) => r.dice[o].length);
    const offer = draftFor(advantage(r.dice[b.pid].length, opp, st.dice.start), r.inv![b.pid] ?? [], 0, st.cards, rand, b.rarity, s.mode === "chaos");
    if (!offer) return this.afterBonus();
    r.offers = { [b.pid]: { ...offer, done: false, chose: null, bonus: true } as any };
    r.draftKind = "bonus";
    this.botDrafts();
    this.setPhase("draft", this.isBot(b.pid) ? 3 : st.cards.draftSeconds);
    await this.commit();
  }

  afterBonus() {
    const s = this.state!;
    const r = s.round!;
    r.bonus = null;
    return r.hand % Math.max(1, s.settings!.cards.draftEvery) === 0 ? this.startDraft() : this.nextHand();
  }

  turnTimer() {
    const s = this.state!;
    const p = s.players[s.round!.turn];
    const secs = s.settings!.timers.turnSeconds;
    if (p?.bot) return this.setPhase("bid", 2 + rand(3));
    this.setPhase("bid", p?.connected ? secs : Math.min(10, secs));
  }

  async onBid(ws: WebSocket, pid: string, q: number, f: number, auto = false) {
    const s = this.state!;
    const r = s.round;
    if (s.phase !== "bid" || !r) return this.sendError(ws, "closed", "Not bidding right now.");
    if (r.turn !== pid) return this.sendError(ws, "not_turn", "Not your turn.");
    if (!Number.isInteger(q) || !FACES.includes(f) || q < 1) return this.sendError(ws, "bad_bid", "Pick a number of dice and a face from 2 to 6.");
    if (q > this.totalDice(r)) return this.sendError(ws, "bad_bid", `Only ${this.totalDice(r)} dice on the table. Call BLUFF or EXACTLY.`);
    if (!beats(q, f, r.bid)) return this.sendError(ws, "low_bid", "Raise it: more dice, or the same number with a higher face.");
    r.bid = { pid, q, f, ...(auto ? { auto: true } : {}) };
    r.bids.push(r.bid);
    r.turn = this.nextActive(r, pid);
    this.turnTimer();
    await this.commit();
  }

  // Reverse (Pure Chaos): on your turn, flip the order. The bidder has to raise their own bid.
  async onReverse(ws: WebSocket, pid: string, msg: any) {
    const s = this.state!;
    const r = s.round!;
    const inv = r.inv?.[pid] ?? [];
    const inst = inv.find((c) => c.iid === String(msg.card));
    const d = inst && CARD[inst.def];
    if (!inst || d?.family !== "reverse") return this.sendError(ws, "bad_card", "Only Reverse is played during the bidding.");
    if (r.turn !== pid) return this.sendError(ws, "not_turn", "Play it on your turn.");
    if (!r.bid) return this.sendError(ws, "no_bid", "Nothing to send back yet. Open with a bid.");
    if (this.active(r).length < 3) return this.sendError(ws, "too_few", "Reverse needs three players or more.");
    if (r.bid.q >= this.totalDice(r) && r.bid.f >= 6) return this.sendError(ws, "maxed", "That bid can't be raised. Call it instead.");
    r.inv![pid] = inv.filter((c) => c !== inst);
    r.dir = (r.dir ?? 1) === 1 ? -1 : 1;
    r.turn = r.bid.pid;
    (r.events ??= []).push({ pid, card: d.id, text: `${s.players[pid]?.name ?? "?"} played Reverse: ${s.players[r.bid.pid]?.name ?? "?"} has to raise their own bid.` });
    this.turnTimer();
    await this.commit();
  }

  async onCall(ws: WebSocket | null, pid: string, kind: "bluff" | "exactly", auto = false) {
    const s = this.state!;
    const r = s.round;
    if (s.phase !== "bid" || !r) return ws && this.sendError(ws, "closed", "Not bidding right now.");
    if (r.turn !== pid) return ws && this.sendError(ws, "not_turn", "Not your turn.");
    if (!r.bid) return ws && this.sendError(ws, "no_bid", "Nothing to call yet. Open with a bid.");
    if (r.bid.pid === pid) return ws && this.sendError(ws, "own_bid", "That's your own bid. Raise it.");
    const st = s.settings!;
    const bid = r.bid;
    const dice: Record<string, number[]> = {};
    for (const id of this.active(r)) dice[id] = [...r.dice[id]];
    const count = Object.values(dice).flat().filter((d) => d === bid.f || d === 1).length;
    const caller = s.players[pid], bidder = s.players[bid.pid];
    const show: Showdown = { kind, caller: pid, bidder: bid.pid, bid, count, correct: false, loser: null, gainer: null, out: null, claimedBy: null, dice, ...(auto ? { auto: true } : {}) };
    let other: string; // the other side of the showdown: claims the soul in Pure Chaos
    let lose = 1; // Double Down makes it two
    const fire = (owner: string, fam: string) => {
      if (!s.enhanced || s.mode !== "chaos") return false;
      const c = (r.inv?.[owner] ?? []).find((x) => CARD[x.def]?.family === fam);
      if (!c) return false;
      r.inv![owner] = r.inv![owner].filter((x) => x !== c);
      return true;
    };
    if (kind === "bluff") {
      show.correct = count >= bid.q;
      show.loser = show.correct ? pid : bid.pid;
      other = show.correct ? bid.pid : pid;
      if (show.correct && fire(bid.pid, "doubledown")) { lose = 2; show.doubled = true; }
      if (!show.correct && this.active(r).length >= 3) {
        // Ricochet: the die the bidder should lose bounces to the player after the caller.
        const to = this.nextActive(r, pid);
        if (to !== bid.pid && to !== pid && fire(bid.pid, "ricochet")) { show.loser = to; show.ricochet = { from: bid.pid, to }; other = bid.pid; }
      }
      if (caller) { caller.bluffs += 1; if (!show.correct) caller.goodBluffs += 1; }
      if (!show.correct && bidder) bidder.lies += 1;
    } else {
      show.correct = count === bid.q;
      if (caller) { caller.exacts += 1; if (show.correct) caller.goodExacts += 1; }
      if (show.correct) show.gainer = pid; else show.loser = pid;
      other = bid.pid;
    }
    if (show.gainer && s.enhanced) {
      // The odds before the call, from public info only: N dice on the table, k in the bid.
      const rarity = bonusRarity(exactOdds(this.totalDice(r), bid.q), st.cards.exactlyBonus);
      show.bonus = rarity;
      r.bonus = { pid, rarity };
    }
    if (r.ghost && Object.keys(r.ghost).length) show.ghosts = { ...r.ghost };
    if (show.gainer) {
      r.dice[pid].push(1); // no cap: EXACTLY can grow your stack without limit
      r.starter = pid;
    }
    if (show.loser) {
      const lid = show.loser;
      for (let k = 0; k < lose && r.dice[lid].length; k++) r.dice[lid].pop();
      r.starter = lid;
      if (!r.dice[lid].length) {
        show.out = lid;
        this.knockOut(lid);
        // Pure Chaos: whoever's play caused the fall takes the last die.
        if (s.mode === "chaos" && this.active(r).includes(other)) {
          show.claimedBy = other;
          r.dice[other].push(1);
          if ((r.inv?.[other] ?? []).some((x) => CARD[x.def]?.family === "harvest")) { r.dice[other].push(1); show.harvest = true; }
          if (s.players[other]) s.players[other].souls += 1;
        }
        // Knocked out: the next player still in, clockwise, opens the next hand.
        r.starter = this.nextActive(r, lid);
      }
    }
    r.show = show;
    this.setPhase("reveal", st.timers.revealSeconds + (show.claimedBy ? st.timers.chaosSeconds : 0));
    await this.commit();
  }

  knockOut(pid: string) {
    const s = this.state!;
    const r = s.round!;
    if (!r.out.includes(pid)) r.out.push(pid);
    r.dice[pid] = [];
    if (s.party && s.players[pid]) this.addSips(pid, s.settings!.sips.out);
  }

  addSips(pid: string, n: number) {
    const s = this.state!;
    if (!s.players[pid] || n <= 0) return;
    if (s.round) s.round.sips[pid] = (s.round.sips[pid] ?? 0) + n;
    s.players[pid].sips += n;
  }

  // A kicked player leaves the round without drinking or feeding a chaos claim.
  dropFromRound(pid: string) {
    const s = this.state!;
    const r = s.round;
    if (!r || !r.seats.includes(pid)) return;
    if (r.show) delete r.show.dice[pid];
    if (r.offers) delete r.offers[pid];
    if (this.active(r).includes(pid)) {
      const next = this.nextActive(r, pid);
      r.dice[pid] = [];
      if (!r.out.includes(pid)) r.out.push(pid);
      if (r.turn === pid) r.turn = next;
      if (r.starter === pid) r.starter = next;
    }
    r.seats = r.seats.filter((id) => id !== pid);
    r.out = r.out.filter((id) => id !== pid);
  }

  async afterDrop() {
    const s = this.state!;
    const r = s.round;
    if (r && this.active(r).length <= 1 && s.phase !== "reveal") return this.endRound();
    if (s.phase === "bid") this.turnTimer();
    return this.commit();
  }

  async endRound() {
    const s = this.state!;
    const r = s.round!;
    const left = this.active(r);
    r.winner = left[0] ?? r.out[r.out.length - 1] ?? null;
    // Championship points: one for every player you outlasted.
    const order = [...r.out.filter((id) => id !== r.winner), ...(r.winner ? [r.winner] : [])];
    order.forEach((id, i) => { r.pts[id] = i; if (s.players[id]) s.players[id].pts += i; });
    if (r.winner && s.players[r.winner]) s.players[r.winner].wins += 1;
    s.history = [...s.history, { no: r.no, winner: r.winner ?? "", out: r.out.filter((id) => id !== r.winner), champion: r.champion, fallen: r.fallen }];
    this.setPhase("roundEnd", s.settings!.timers.roundEndSeconds);
    await this.commit();
  }

  standings(): Player[] {
    const s = this.state!;
    return Object.values(s.players).sort((a, b) => b.wins - a.wins || b.pts - a.pts || b.souls - a.souls || a.joinedAt - b.joinedAt);
  }

  async finish() {
    const s = this.state!;
    s.shot = [];
    // Party rule: the worst championship takes a shot (everyone tied at the bottom, unless everyone is tied).
    const played = Object.values(s.players).filter((p) => s.history.some((h) => h.winner === p.id || h.out.includes(p.id)));
    if (s.party && played.length >= 2) {
      const score = (p: Player) => p.wins * 1000 + p.pts;
      const low = Math.min(...played.map(score));
      const worst = played.filter((p) => score(p) === low);
      if (worst.length < played.length) for (const p of worst) { s.shot.push(p.id); p.sips += s.settings?.sips.worst ?? 1; }
    }
    this.setPhase("final", null);
    await this.commit();
  }

  // The clock ran out on a turn: play it safe for them. Open low, raise by one, or call BLUFF on a long shot.
  async autoPlay() {
    const s = this.state!;
    const r = s.round!;
    const pid = r.turn;
    const mine = (this.visibleDice(pid) ?? []).filter((d): d is number => d != null);
    const has = (f: number) => mine.filter((d) => d === f || d === 1).length;
    const best = [...FACES].sort((a, b) => has(b) - has(a) || b - a)[0];
    const total = this.totalDice(r);
    const others = total - (r.dice[pid]?.length ?? 0);
    if (!r.bid) return this.onBid(null as any, pid, Math.max(1, has(best)), best, true);
    const expect = has(r.bid.f) + others / 3;
    if (r.bid.pid !== pid && (r.bid.q > expect + 0.5 || r.bid.q + 1 > total)) return this.onCall(null, pid, "bluff", true);
    if (r.bid.q + 1 > total) return this.onBid(null as any, pid, r.bid.q, r.bid.f + 1, true); // own bid after a Reverse, table maxed: higher face
    return this.onBid(null as any, pid, r.bid.q + 1, r.bid.f, true);
  }

  // A bot's turn: it knows its own dice (as it sees them) and its odds, assumes 1 in 3 for everyone else.
  async botPlay() {
    const s = this.state!;
    const r = s.round!;
    const pid = r.turn;
    const inv = s.enhanced ? r.inv?.[pid] ?? [] : [];
    const odds = dieOdds(inv);
    const seen = this.visibleDice(pid) ?? [];
    const mine = seen.filter((d): d is number => d != null);
    const blind = seen.length - mine.length;
    const total = this.totalDice(r);
    const others = total - (r.dice[pid]?.length ?? 0);
    const has = (f: number) => mine.filter((d) => d === f || d === 1).length;
    // P(at least / exactly q of face f on the table)
    const dist = (f: number) => {
      let d = [1];
      const add = (p: number, n: number) => { for (let i = 0; i < n; i++) { const nx = Array(d.length + 1).fill(0); d.forEach((v, k) => { nx[k] += v * (1 - p); nx[k + 1] += v * p; }); d = nx; } };
      add(1 / 3, others); add(Math.min(1, odds[f] + odds[1]), blind);
      return d;
    };
    const atLeast = (q: number, f: number) => { const need = q - has(f); if (need <= 0) return 1; return dist(f).slice(need).reduce((a, b) => a + b, 0); };
    const exactly = (q: number, f: number) => { const need = q - has(f); return need < 0 ? 0 : dist(f)[need] ?? 0; };
    const nerve = 0.75 + Math.random() * 0.5; // some bots are braver than others, every turn
    const raises: { q: number; f: number; p: number }[] = [];
    for (const f of FACES) for (let q = 1; q <= total; q++) {
      if (!beats(q, f, r.bid)) continue;
      raises.push({ q, f, p: atLeast(q, f) });
      if (r.bid && q > r.bid.q + 1) break;
    }
    const best = raises.sort((a, b) => b.p - a.p || b.q - a.q || b.f - a.f)[0];
    if (!r.bid) {
      // Open: a bid that's likely, a bit greedy, now and then a bluff on a face it doesn't have.
      const good = raises.filter((x) => x.p >= 0.6 / nerve).sort((a, b) => b.q - a.q || b.f - a.f);
      const pick = Math.random() < 0.15 ? raises.find((x) => x.q === Math.max(1, Math.round(total / 4))) : good[rand(Math.min(3, good.length))];
      const o = pick ?? best ?? { q: 1, f: 6 };
      return this.onBid(null as any, pid, o.q, o.f, false);
    }
    const holds = atLeast(r.bid.q, r.bid.f);
    const spot = exactly(r.bid.q, r.bid.f);
    const own = r.bid.pid === pid; // after a Reverse: raise your own bid, no calling it
    if (!own && spot > 0.3 && Math.random() < spot) return this.onCall(null, pid, "exactly");
    if (!own && (!best || holds < 0.35 * nerve || (best.p < 0.4 && holds < best.p + 0.1))) return this.onCall(null, pid, "bluff");
    // Raise: mostly the safest raise, sometimes a cheeky one a step bigger.
    const pool = raises.filter((x) => x.p >= best.p - 0.12).sort((a, b) => a.q - b.q || a.f - b.f);
    const o = Math.random() < 0.2 && pool.length > 1 ? pool[pool.length - 1] : pool[0] ?? best;
    return this.onBid(null as any, pid, o.q, o.f, false);
  }

  // Timer ran out or the host skipped: take the default for the current phase.
  async advance() {
    const s = this.state!;
    const r = s.round;
    if (s.phase === "roll") return s.enhanced ? this.startPrep() : (this.turnTimer(), this.commit());
    if (s.phase === "prep" && r) return this.lockDice();
    if (s.phase === "bid" && r) return this.isBot(r.turn) ? this.botPlay() : this.autoPlay();
    if (s.phase === "draft" && r) return this.endDraft();
    if (s.phase === "reveal" && r) {
      if (this.active(r).length <= 1) return this.endRound();
      if (!s.enhanced) return this.nextHand();
      this.tickCards(r);
      if (r.bonus && this.active(r).includes(r.bonus.pid)) return this.startBonusDraft();
      return this.afterBonus();
    }
    if (s.phase === "roundEnd") return this.nextRound();
  }

  // ---- Views -----------------------------------------------------------------
  sendError(ws: WebSocket | null, code: string, message: string) {
    ws?.send(JSON.stringify({ t: "error", code, message }));
  }

  broadcast(closing?: WebSocket) {
    const sockets = this.ctx.getWebSockets().filter((w) => w !== closing);
    const screens = sockets.filter((w) => w.readyState === WebSocket.OPEN && (w.deserializeAttachment() as any)?.screen).length;
    const r = this.state!.round;
    let view: string | null = null;
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as { pid: string | null; screen?: boolean } | null;
      if (!att?.pid && !att?.screen) continue;
      // One public view for everyone; each phone gets only its own dice spliced in.
      view ??= JSON.stringify({ ...this.view(), screens });
      const out = att.screen
        ? view.replace('"me":null,"myDice":null', '"me":null,"myDice":null,"screen":true')
        : view.replace('"me":null,"myDice":null', `"me":${JSON.stringify(att.pid)},"myDice":${JSON.stringify(att.pid ? this.visibleDice(att.pid) : null)},"mine":${JSON.stringify(att.pid ? this.privateView(att.pid) : null)},"odds":${JSON.stringify(att.pid ? this.oddsFor(att.pid) : null)}`);
      try { ws.send(out); } catch { /* socket closing */ }
    }
  }

  // My chance per die for faces 1..6 (index 0 = joker), with my cards. Classic: a fair die.
  oddsFor(pid: string): number[] {
    const s = this.state!;
    const inv = s.enhanced ? s.round?.inv?.[pid] ?? [] : [];
    return dieOdds(inv).slice(1).map((v) => Math.round(v * 1000) / 1000);
  }

  // Only for that player's phone: their cards, their draft.
  privateView(pid: string) {
    const s = this.state!;
    const r = s.round;
    if (!r || !s.enhanced) return null;
    const o = r.offers?.[pid];
    const live = s.phase === "roll" || s.phase === "prep" || s.phase === "bid";
    const g = r.ghost?.[pid];
    return {
      cards: (r.inv?.[pid] ?? []).map(cardView).filter(Boolean),
      offer: s.phase === "draft" && o ? { kind: o.kind, mandatory: o.mandatory, rarity: o.rarity, done: o.done, chose: o.chose, bonus: !!(o as any).bonus, cards: o.cards.map(defView),
        // Odds per die (faces 1..6) if I take this card: shown while choosing.
        odds: Object.fromEntries(o.cards.map((id) => [id, dieOdds([...(r.inv?.[pid] ?? []), { iid: "_", def: id }]).slice(1).map((v) => Math.round(v * 1000) / 1000)])) } : null,
      hidden: live ? r.hidden?.[pid]?.length ?? 0 : 0,
      ghost: live && g ? this.visibleIdx(pid, g.idx) : null, // which of my dice (as shown) may be a ghost
      intel: live ? r.intel?.[pid] ?? [] : [],
      prep: s.phase === "prep" && (r.prep ?? []).includes(pid) ? { ready: !!r.ready?.[pid] } : null,
      banned: [...bannedFaces(r.inv?.[pid] ?? [])],
      exactlyBonus: s.settings!.cards.exactlyBonus,
      cooldown: r.cooldown?.[pid] ?? 0,
      slots: { permanent: s.settings!.cards.permanentSlots, consumable: s.settings!.cards.consumableSlots, curse: s.settings!.cards.curseSlots },
    };
  }

  visibleIdx(pid: string, real: number): number | null {
    const hid = this.state!.round!.hidden?.[pid] ?? [];
    if (hid.includes(real)) return null;
    return real - hid.filter((i) => i < real).length;
  }

  view() {
    const s = this.state!;
    const r = s.round;
    const players = Object.values(s.players).sort((a, b) => a.joinedAt - b.joinedAt).map((x) => ({
      id: x.id, name: x.name, connected: x.connected, avatar: x.avatar, style: x.style,
      bot: !!x.bot, wins: x.wins, pts: x.pts, sips: x.sips, souls: x.souls, bluffs: x.bluffs, goodBluffs: x.goodBluffs, exacts: x.exacts, goodExacts: x.goodExacts, lies: x.lies,
      dice: r ? r.dice[x.id]?.length ?? 0 : 0,
    }));
    const out: any = {
      t: "state",
      me: null,
      myDice: null,
      build: BUILD,
      serverNow: Date.now(),
      code: s.code,
      hostId: s.hostId,
      phase: s.phase,
      phaseEndsAt: s.phaseEndsAt,
      gameNo: s.gameNo,
      roundNo: s.roundNo,
      totalRounds: s.totalRounds,
      players,
      setup: { mode: s.mode, rounds: s.rounds, party: s.party, cards: s.enhanced },
      maxPlayers: s.settings?.game.maxPlayers ?? 8,
      history: s.history ?? [],
      shot: s.shot ?? [],
      standings: this.standings().map((p) => p.id),
    };
    if (r) {
      out.round = {
        no: r.no, seats: r.seats, start: r.start, out: r.out, hand: r.hand, turn: r.turn, bid: r.bid, bids: r.bids,
        total: this.totalDice(r), active: this.active(r), winner: r.winner, champion: r.champion, fallen: r.fallen, sips: r.sips, pts: r.pts,
        // Everyone's dice only once they're on the table.
        show: s.phase === "reveal" || s.phase === "roundEnd" ? r.show : null,
      };
      if (s.enhanced) {
        // Public (Phil 2026-12-19): everyone's cards lie open on the table. Aims and drafts stay private.
        out.round.cards = Object.fromEntries(r.seats.map((id) => [id, (r.inv?.[id] ?? []).map((c) => {
          const v = cardView(c);
          return v && { iid: v.iid, id: v.id, name: v.name, desc: v.desc, category: v.category, rarity: v.rarity, family: v.family, hands: v.hands, c: v.category, r: v.rarity };
        }).filter(Boolean)]));
        out.round.draft = s.phase === "draft" && r.offers
          ? Object.fromEntries(Object.entries(r.offers).map(([id, o]) => [id, { kind: o.kind, done: o.done, bonus: !!(o as any).bonus, took: o.chose ? CARD[o.chose]?.rarity ?? null : null }]))
          : null;
        // Glass Hand: that die is on show for everyone while the hand is played.
        out.round.dir = r.dir ?? 1;
        out.round.events = r.events ?? [];
        out.round.prep = s.phase === "prep" ? Object.fromEntries((r.prep ?? []).map((id) => [id, !!r.ready?.[id]])) : null;
        const live = s.phase === "roll" || s.phase === "prep" || s.phase === "bid";
        out.round.glass = live ? Object.fromEntries(Object.entries(r.glass ?? {}).map(([id, idx]) => [id, idx.map((i) => r.dice[id]?.[i]).filter((v) => v != null)])) : {};
      }
    }
    return out;
  }
}
