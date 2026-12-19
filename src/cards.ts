// Enhanced mode: power-ups and curses.
//
// Cards come from a handful of families; each family generates its variations (one per face, per face pair, ...),
// so players learn a few mechanics and the deck still holds dozens of cards.
// The engine below reads a card's family and parameters. Nothing else in the game knows individual cards.
//
// Everything random happens here, on the server: the draft, the card picks, every die.
import type { CardSettings } from "./settings";

export type Category = "permanent" | "consumable" | "curse";
export const RARITIES = ["common", "uncommon", "rare", "epic", "legendary"] as const;

export interface CardDef {
  id: string;
  family: string;
  name: string;
  desc: string;
  category: Category;
  rarity: number; // 0 common .. 4 legendary
  icon: string;
  params: { face?: number; from?: number; to?: number; boost?: number; hands?: number };
  // What the owner chooses before bidding: an opponent, a face, one of their own dice (+/- for Manipulation).
  target?: { opp?: boolean; face?: boolean; die?: boolean; dir?: boolean };
  info?: boolean; // tells you something, changes no dice
  chaos?: boolean; // only drawn in Pure Chaos
  trigger?: boolean; // one-shot that fires by itself (Ricochet, Double Down)
  onTurn?: boolean; // one-shot played on your turn in the bidding (Reverse)
}

// One card someone holds. The definition stays shared; the instance tracks what is personal to it.
export interface CardInst {
  iid: string;
  def: string;
  hands?: number; // curses: hands left
  extra?: number; // False Prophet: the ordinary face it bans, drawn when the curse lands
  opp?: string; // info cards: last opponent picked (kept from hand to hand)
  face?: number; // info cards: last face picked
}

const WORD: Record<number, [string, string]> = { 1: ["Joker", "jokers"], 2: ["Two", "twos"], 3: ["Three", "threes"], 4: ["Four", "fours"], 5: ["Five", "fives"], 6: ["Six", "sixes"] };
const pct = (b: number) => `+${Math.round(b * 100)}%`;
// How useful a face is: jokers count for everything, sixes top the bids, low faces bid worst.
const VALUE: Record<number, number> = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 1: 5 };

function buildDeck(): CardDef[] {
  const deck: CardDef[] = [];
  // Loaded: one face rolls more often. Relative boost b: that face goes from 1/6 to (1+b)/6, the rest share what's left.
  const LOADED: Record<number, (number | null)[]> = {
    2: [0.2, 0.35, 0.5, 1.0], 3: [0.2, 0.35, 0.5, 1.0],
    4: [null, 0.2, 0.35, 0.5], 5: [null, 0.2, 0.35, 0.5],
    6: [null, null, 0.2, 0.35], 1: [null, null, null, 0.2],
  };
  for (const [f, boosts] of Object.entries(LOADED)) boosts.forEach((b, rarity) => {
    if (b == null) return;
    const face = Number(f);
    deck.push({
      id: `loaded-${face}-${rarity}`, family: "loaded", category: "permanent", rarity, icon: "🎯",
      name: `Loaded ${WORD[face][0]}`, desc: `You roll ${WORD[face][1]} more often (${pct(b)}).`, params: { face, boost: b },
    });
  });
  // Transmutation: every die showing A turns into B. Only trades up (low face to a better one); the jump sets the rarity.
  for (const from of [2, 3, 4, 5, 6]) for (const to of [2, 3, 4, 5, 6, 1]) {
    const jump = VALUE[to] - VALUE[from];
    if (jump <= 0) continue;
    deck.push({
      id: `trans-${from}-${to}`, family: "trans", category: "permanent", rarity: Math.min(4, jump - 1), icon: "⚗️",
      name: `${WORD[from][0]} into ${WORD[to][0]}`, desc: `Every ${WORD[from][0].toLowerCase()} you roll turns into a ${WORD[to][0].toLowerCase()}.`, params: { from, to },
    });
  }
  // Extinction: you never roll that face. Its share goes to the other five.
  for (const face of [2, 3, 4, 5, 6]) deck.push({
    id: `extinct-${face}`, family: "extinct", category: "permanent", rarity: face <= 3 ? 1 : 0, icon: "🚫",
    name: `No More ${WORD[face][1][0].toUpperCase()}${WORD[face][1].slice(1)}`, desc: `You never roll ${WORD[face][1]}. The other faces come up more.`, params: { face },
  });
  // Correlations: shape the whole hand, not single faces.
  deck.push(
    { id: "twins", family: "twins", category: "permanent", rarity: 1, icon: "👯", name: "Twins", desc: "Two of your dice always show the same face. Needs 2 dice.", params: {} },
    { id: "mono", family: "mono", category: "permanent", rarity: 1, icon: "💍", name: "Monogamist", desc: "Your dice never repeat a face. Off when you hold more dice than faces.", params: {} },
  );
  // King of X: one die always rolls X. Off when you're down to one die, so the endgame stays a gamble.
  const KING: Record<number, number> = { 2: 0, 3: 0, 4: 1, 5: 1, 6: 2, 1: 3 };
  for (const [f, rarity] of Object.entries(KING)) {
    const face = Number(f);
    deck.push({
      id: `king-${face}`, family: "king", category: "permanent", rarity, icon: "👑",
      name: `King of ${WORD[face][1][0].toUpperCase()}${WORD[face][1].slice(1)}`, desc: `One of your dice always rolls a ${WORD[face][0].toLowerCase()}. Off at one die.`, params: { face },
    });
  }
  // Information: tells you something every hand, changes nothing. Results stay on your phone.
  deck.push(
    { id: "halftruth", family: "halftruth", category: "permanent", rarity: 1, icon: "🌗", info: true, name: "Half Truth", desc: "Every hand: is one random opposing die odd or even?", params: {} },
    { id: "spy", family: "spy", category: "permanent", rarity: 2, icon: "🕵️", info: true, target: { opp: true }, name: "Spy", desc: "Every hand: see one random die of the opponent you pick (2+ dice).", params: {} },
    { id: "sixth", family: "sixth", category: "permanent", rarity: 2, icon: "🔮", info: true, target: { opp: true, face: true }, name: "Sixth Sense", desc: "Every hand: pick an opponent and a face. Do they have at least one?", params: {} },
    { id: "radar", family: "radar", category: "permanent", rarity: 2, icon: "📡", info: true, target: { face: true }, name: "Radar", desc: "Every hand: pick a face. Does any opponent have one?", params: {} },
  );
  // Consumables: one use, after the roll and before the bidding. Dice are locked once bidding starts.
  deck.push(
    { id: "second", family: "second", category: "consumable", rarity: 0, icon: "🎲", target: { die: true }, name: "Second Chance", desc: "Once: reroll one of your dice.", params: {} },
    { id: "fresh", family: "fresh", category: "consumable", rarity: 1, icon: "🌅", name: "Fresh Start", desc: "Once: reroll your whole hand.", params: {} },
    { id: "manip", family: "manip", category: "consumable", rarity: 2, icon: "🪄", target: { die: true, dir: true }, name: "Manipulation", desc: "Once: turn one die up or down by one. No wrapping past 1 or 6.", params: {} },
    { id: "clean", family: "clean", category: "consumable", rarity: 2, icon: "🕊️", name: "Clean Slate", desc: "Once: lift the curse on you.", params: {} },
    { id: "census", family: "census", category: "consumable", rarity: 3, icon: "📜", info: true, target: { face: true }, name: "Census", desc: "Once: the exact count of one face on the whole table (jokers not counted).", params: {} },
    { id: "oracle", family: "oracle", category: "consumable", rarity: 4, icon: "👁️", info: true, target: { opp: true }, name: "Oracle", desc: "Once: see an opponent's whole hand (2+ dice).", params: {} },
  );
  // ---- Pure Chaos only (Phil 2026-12-19): escalations, cards that hit the table, cards that bend the bidding ----
  deck.push(
    { id: "rigged-5", family: "rigged", chaos: true, category: "permanent", rarity: 2, icon: "🛠️", name: "Rigged Five", desc: "Your dice are forged: two fives, no two. Fives come up 1 in 3.", params: { face: 5 } },
    { id: "rigged-6", family: "rigged", chaos: true, category: "permanent", rarity: 3, icon: "🛠️", name: "Rigged Six", desc: "Your dice are forged: two sixes, no two. Sixes come up 1 in 3.", params: { face: 6 } },
    { id: "triplets", family: "triplets", chaos: true, category: "permanent", rarity: 2, icon: "🎲", name: "Triplets", desc: "Three of your dice always show the same face. Needs 3 dice.", params: {} },
    { id: "harvest", family: "harvest", chaos: true, category: "permanent", rarity: 3, icon: "🌾", name: "Soul Harvest", desc: "When you claim a soul, you take two dice instead of one.", params: {} },
    { id: "plague", family: "plague", chaos: true, category: "consumable", rarity: 2, icon: "☣️", target: { face: true }, name: "Plague", desc: "Once, before the bidding: pick a face. Every die on the table showing it rolls again, and can't land on it.", params: {} },
    { id: "pickpocket", family: "pickpocket", chaos: true, category: "consumable", rarity: 2, icon: "🧤", target: { opp: true }, name: "Pickpocket", desc: "Once, before the bidding: steal a random blessing from an opponent. Works from the next roll.", params: {} },
    { id: "devil", family: "devil", chaos: true, category: "consumable", rarity: 4, icon: "😈", name: "Devil's Dice", desc: "Once, before the bidding: every one of your dice turns into a joker.", params: {} },
    { id: "ricochet", family: "ricochet", chaos: true, trigger: true, category: "consumable", rarity: 3, icon: "🪃", name: "Ricochet", desc: "Fires by itself: a BLUFF that would catch your bid bounces. The player after the caller loses the die instead.", params: {} },
    { id: "doubledown", family: "doubledown", chaos: true, trigger: true, category: "consumable", rarity: 2, icon: "✌️", name: "Double Down", desc: "Fires by itself: someone calls BLUFF on your bid and it holds? They lose two dice.", params: {} },
    { id: "reverse", family: "reverse", chaos: true, onTurn: true, category: "consumable", rarity: 1, icon: "🔁", name: "Reverse", desc: "Once, on your turn: play flips direction. The bidder has to raise their own bid.", params: {} },
  );
  // ---- Curses ----
  // Tunnel Vision: one face comes up far too often. Low faces hurt most.
  const TUNNEL: Record<number, number> = { 6: 0, 5: 0, 4: 1, 3: 2, 2: 3 };
  for (const [f, rarity] of Object.entries(TUNNEL)) {
    const face = Number(f);
    deck.push({
      id: `tunnel-${face}`, family: "tunnel", category: "curse", rarity, icon: "🌀",
      name: `Tunnel Vision ${WORD[face][0]}`, desc: `${WORD[face][1][0].toUpperCase()}${WORD[face][1].slice(1)} come up far too often (+150%).`, params: { face, boost: 1.5 },
    });
  }
  deck.push(
    { id: "glass", family: "glass", category: "curse", rarity: 0, icon: "🔍", name: "Glass Hand", desc: "One of your dice is on show for the whole table.", params: { hands: 1 } },
    { id: "blindspot", family: "blind", category: "curse", rarity: 1, icon: "🙈", name: "Blind Spot", desc: "One of your dice is hidden from you. It still counts.", params: {} },
    { id: "godless", family: "godless", category: "curse", rarity: 1, icon: "⛪", name: "Godless", desc: "You can't roll jokers. Every other face comes up 20% of the time.", params: { face: 1 } },
    { id: "blindfaith", family: "blind", category: "curse", rarity: 2, icon: "🕶️", name: "Blind Faith", desc: "Half your dice (rounded down) are hidden from you.", params: {} },
    { id: "prophet", family: "prophet", category: "curse", rarity: 3, icon: "📜", name: "False Prophet", desc: "No jokers, and one more face is banned. Four faces left.", params: { face: 1 } },
    { id: "broken", family: "broken", category: "curse", rarity: 0, icon: "💔", name: "Broken Pair", desc: "Your dice can never all show the same face.", params: {} },
    { id: "ghost", family: "ghost", category: "curse", rarity: 2, icon: "👻", name: "Ghost Die", desc: "One of your dice may have secretly changed. You see the old face.", params: {} },
    { id: "hive", family: "hive", category: "curse", rarity: 4, icon: "🐝", name: "Hive Mind", desc: "All your dice show the same face. Feast or famine.", params: { hands: 1 } },
  );
  return deck;
}

export const DECK = buildDeck();
// Admin switches families on and off (1 = in the deck, 0 = out), in this order.
export const FAMILIES = ["loaded", "trans", "extinct", "twins", "mono", "king", "halftruth", "spy", "sixth", "radar", "second", "fresh", "manip", "clean", "census", "oracle", "tunnel", "glass", "blind", "godless", "prophet", "hive", "broken", "ghost",
  "rigged", "triplets", "harvest", "plague", "pickpocket", "devil", "ricochet", "doubledown", "reverse"];
export const CARD: Record<string, CardDef> = Object.fromEntries(DECK.map((c) => [c.id, c]));

// Families that can't be held twice (identical cards never stack anyway).
const ONE_PER_FAMILY = new Set(["trans", "extinct", "king", "rigged"]);

// Would this card clash with what the player already holds?
export function clashes(def: CardDef, held: CardInst[]): boolean {
  const defs = held.map((h) => CARD[h.def]).filter(Boolean);
  if (defs.some((d) => d.id === def.id)) return true;
  if (ONE_PER_FAMILY.has(def.family) && defs.some((d) => d.family === def.family)) return true;
  for (const d of defs) {
    // Loaded F next to Extinction F (or the other way round), or a transmutation into a face you can't roll.
    const pair = [def, d];
    const loaded = pair.find((c) => c.family === "loaded"), extinct = pair.find((c) => c.family === "extinct");
    if (loaded && extinct && loaded.params.face === extinct.params.face) return true;
    if (pair.some((c) => c.family === "twins" || c.family === "triplets") && pair.some((c) => c.family === "mono")) return true;
    if (pair.some((c) => c.family === "twins") && pair.some((c) => c.family === "triplets")) return true;
    // Rigged dice have no two: nothing that needs a two.
    const rigged = pair.find((c) => c.family === "rigged");
    if (rigged && pair.some((c) => (c.family === "trans" && c.params.from === 2) || (c.family === "king" && c.params.face === 2) || (c.family === "loaded" && c.params.face === 2) || (c.family === "extinct" && c.params.face === 2))) return true;
    const king = pair.find((c) => c.family === "king");
    if (king && extinct && king.params.face === extinct.params.face) return true;
    const trans = pair.find((c) => c.family === "trans");
    if (trans && extinct && (trans.params.to === extinct.params.face || trans.params.from === extinct.params.face)) return true;
  }
  return false;
}

// ---- Probabilities ------------------------------------------------------------
type Rand = (n: number) => number;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Piecewise linear between evenly spaced points from -1 to +1.
export function interp(points: number[], x: number): number {
  const n = points.length - 1;
  const t = ((Math.max(-1, Math.min(1, x)) + 1) / 2) * n;
  const i = Math.min(n - 1, Math.floor(t));
  return lerp(points[i], points[i + 1], t - i);
}
export function interpRow(rows: number[][], x: number): number[] {
  const cols = rows[0].length;
  const w = Array.from({ length: cols }, (_, c) => Math.max(0, interp(rows.map((r) => r[c]), x)));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((v) => v / sum);
}
function pick(weights: number[], rand: Rand): number {
  // Integer weights so the server's unbiased rand() does the draw.
  const ints = weights.map((w) => Math.round(w * 1e6));
  const total = ints.reduce((a, b) => a + b, 0);
  if (total <= 0) return rand(weights.length);
  let x = rand(total);
  for (let i = 0; i < ints.length; i++) { if (x < ints[i]) return i; x -= ints[i]; }
  return ints.length - 1;
}

export function advantage(mine: number, opponents: number[], start: number): number {
  if (!opponents.length) return 0;
  const avg = opponents.reduce((a, b) => a + b, 0) / opponents.length;
  return Math.max(-1, Math.min(1, (mine - avg) / Math.max(1, start - 1)));
}

// Faces 1..6 as probabilities for one player, after every card. Curses beat conflicting power-ups.
export function faceOdds(held: CardInst[]): number[] {
  const w = [0, 1, 1, 1, 1, 1, 1]; // index = face
  const banned = new Set<number>();
  for (const h of held) {
    const d = CARD[h.def];
    if (!d) continue;
    // 1. probability modifiers: a relative boost b means the face lands (1+b)/6 of the time.
    if ((d.family === "loaded" || d.family === "tunnel") && d.params.face && d.params.boost) {
      const b = Math.min(4.9, d.params.boost);
      w[d.params.face] *= (5 * (1 + b)) / (5 - b);
    }
    // 2. banned faces
    if (d.family === "extinct" || d.family === "godless") banned.add(d.params.face!);
    if (d.family === "prophet") { banned.add(1); if (h.extra) banned.add(h.extra); }
  }
  // Rigged: the two is struck off the die and stamped with the rigged face.
  for (const h of held) { const d = CARD[h.def]; if (d?.family === "rigged" && d.params.face) { w[d.params.face] += w[2]; w[2] = 0; } }
  for (const f of banned) w[f] = 0;
  // 3. normalise (if everything got banned, fall back to a fair die)
  const sum = w.reduce((a, b) => a + b, 0);
  return sum > 0 ? w.map((v) => v / sum) : [0, 1, 1, 1, 1, 1, 1].map((v) => v / 6);
}

export function bannedFaces(held: CardInst[]): Set<number> {
  const odds = faceOdds(held);
  return new Set([1, 2, 3, 4, 5, 6].filter((f) => odds[f] === 0));
}

export interface Rolled {
  dice: number[]; // the real dice, sorted
  hidden: number; // how many of them the owner can't see
  hiddenIdx: number[]; // which ones (indexes into dice)
  glass: number[]; // indexes on show for everyone
  changed: number; // dice a transmutation turned
  ghost: { idx: number; shown: number } | null; // Ghost Die: what the owner sees on that die
}

const famOf = (held: CardInst[]) => held.map((h) => CARD[h.def]).filter(Boolean);

// One die through the odds, the transmutation and the bans. Used for rolls and rerolls alike.
function oneDie(held: CardInst[], rand: Rand): { v: number; turned: boolean } {
  const odds = faceOdds(held);
  const banned = bannedFaces(held);
  const trans = famOf(held).find((d) => d.family === "trans");
  const v = pick(odds, rand);
  if (trans && !banned.has(trans.params.to!) && v === trans.params.from) return { v: trans.params.to!, turned: true };
  return { v, turned: false };
}

// Chance per die for each face (index 1..6), after bans and the transmutation. What the phone shows as "your odds".
export function dieOdds(held: CardInst[]): number[] {
  const odds = faceOdds(held);
  const banned = bannedFaces(held);
  const trans = famOf(held).find((d) => d.family === "trans");
  const out = [...odds];
  if (trans && !banned.has(trans.params.to!)) { out[trans.params.to!] += out[trans.params.from!]; out[trans.params.from!] = 0; }
  return out;
}

// Faces a die can still end on for this player (after bans and the transmutation).
function finalFaces(held: CardInst[]): Set<number> {
  const odds = faceOdds(held);
  const banned = bannedFaces(held);
  const trans = famOf(held).find((d) => d.family === "trans");
  const out = new Set<number>();
  for (let f = 1; f <= 6; f++) if (odds[f] > 0) out.add(trans && !banned.has(trans.params.to!) && f === trans.params.from ? trans.params.to! : f);
  return out;
}

// Hand-wide rules: Monogamist (no repeats) and Broken Pair (never all the same). Null = no rule applies.
function handRule(held: CardInst[], n: number): ((d: number[]) => boolean) | null {
  const fam = new Set(famOf(held).map((d) => d.family));
  const mono = fam.has("mono") && n >= 2 && n <= finalFaces(held).size;
  const broken = fam.has("broken") && n >= 2 && finalFaces(held).size >= 2;
  if (!mono && !broken) return null;
  return (d) => (!mono || new Set(d).size === d.length) && (!broken || new Set(d).size >= 2);
}

// The roll pipeline: odds -> bans -> normalise -> roll -> transformations -> King -> Twins -> hand rules -> Hive -> lock -> visibility.
// Hand rules are met by rolling again (so the odds stay those of the cards, just conditioned on the rule).
export function rollWith(n: number, held: CardInst[], rand: Rand): Rolled {
  const banned = bannedFaces(held);
  const defs = famOf(held);
  const has = (f: string) => defs.find((d) => d.family === f);
  const king = has("king");
  const kingOn = !!king && n >= 2 && !banned.has(king.params.face!);
  // Twins needs two free dice (the King's die is spoken for). Broken Pair beats Twins on a two-dice hand.
  const twinsOn = !!has("twins") && n - (kingOn ? 1 : 0) >= 2 && !(has("broken") && n === 2);
  const tripletsOn = !!has("triplets") && n - (kingOn ? 1 : 0) >= 3 && !(has("broken") && n === 3);
  const rule = handRule(held, n);
  let dice: number[] = [];
  let changed = 0;
  for (let attempt = 0; attempt < 400; attempt++) {
    changed = 0;
    dice = Array.from({ length: n }, () => { const o = oneDie(held, rand); if (o.turned) changed++; return o.v; });
    if (kingOn) dice[0] = king!.params.face!;
    if (twinsOn) {
      const pool = Array.from({ length: n }, (_, i) => i).filter((i) => !(kingOn && i === 0));
      const a = pool.splice(rand(pool.length), 1)[0], b = pool[rand(pool.length)];
      dice[b] = dice[a];
    }
    if (tripletsOn) {
      const pool = Array.from({ length: n }, (_, i) => i).filter((i) => !(kingOn && i === 0));
      const a = pool.splice(rand(pool.length), 1)[0];
      for (let k = 0; k < 2; k++) dice[pool.splice(rand(pool.length), 1)[0]] = dice[a];
    }
    if (!rule || rule(dice)) break;
  }
  // Hive Mind (a curse) beats everything: one face on every die.
  if (has("hive") && n > 0) { const f = dice[0]; dice = dice.map(() => f); }
  dice.sort((a, b) => a - b);
  // visibility
  let hidden = 0;
  if (defs.some((d) => d.id === "blindfaith")) hidden = Math.floor(n / 2);
  else if (defs.some((d) => d.id === "blindspot")) hidden = n > 0 ? 1 : 0;
  const order = shuffleIdx(n, rand);
  const hiddenIdx = order.slice(0, hidden).sort((a, b) => a - b);
  const glass = defs.some((d) => d.family === "glass") && n > 0 ? [order[n - 1]] : [];
  // Ghost Die: one die keeps the face its owner saw, but half the time the real one changed underneath.
  let ghost: Rolled["ghost"] = null;
  if (has("ghost") && n > 0) {
    const idx = order[n - 1];
    ghost = { idx, shown: dice[idx] };
    if (rand(2) === 0) {
      const other = [...finalFaces(held)].filter((f) => f !== dice[idx]);
      if (other.length) dice[idx] = other[rand(other.length)];
    }
  }
  return { dice, hidden, hiddenIdx, glass, changed, ghost };
}

// Second Chance / Selective rerolls: one die again, through the same cards. Hive Mind keeps its face; hand rules still hold.
export function rerollOne(dice: number[], idx: number, held: CardInst[], rand: Rand): number {
  if (famOf(held).some((d) => d.family === "hive")) return dice[idx];
  const rule = handRule(held, dice.length);
  let v = dice[idx];
  for (let attempt = 0; attempt < 400; attempt++) {
    v = oneDie(held, rand).v;
    if (!rule || rule(dice.map((d, i) => (i === idx ? v : d)))) break;
  }
  return v;
}

function shuffleIdx(n: number, rand: Rand): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---- Drafts -------------------------------------------------------------------
export interface Offer { kind: "power" | "curse"; mandatory: boolean; cards: string[]; rarity: number }

// Decide what a player gets after a hand. null: nothing this time (a curse draft while cursed or cooling down is skipped,
// never turned into a power-up).
export function draftFor(adv: number, held: CardInst[], cooldown: number, cfg: CardSettings, rand: Rand, minRarity = 0, chaos = false): Offer | null {
  const curseChance = interp(cfg.curseCurve, adv) / 100;
  const isCurse = minRarity === 0 && rand(1e6) < curseChance * 1e6;
  if (isCurse) {
    const cursed = held.some((h) => CARD[h.def]?.category === "curse");
    if (cursed || cooldown > 0) return null;
  }
  const kind = isCurse ? "curse" : "power";
  let rarity = pick(interpRow(isCurse ? cfg.curseRarity : cfg.powerRarity, adv), rand);
  rarity = Math.max(rarity, minRarity);
  const off = new Set(FAMILIES.filter((_, i) => (cfg.families?.[i] ?? 1) <= 0));
  if (!chaos) for (const d of DECK) if (d.chaos) off.add(d.family);
  const cards = threeCards(kind, rarity, held, rand, off);
  if (!cards.length) return null;
  return { kind, mandatory: isCurse, cards, rarity };
}

export function threeCards(kind: "power" | "curse", rarity: number, held: CardInst[], rand: Rand, off: Set<string> = new Set()): string[] {
  const fits = (d: CardDef) => (kind === "curse" ? d.category === "curse" : d.category !== "curse") && !off.has(d.family) && !clashes(d, held);
  const at = (r: number) => shuffleArr(DECK.filter((d) => d.rarity === r && fits(d)), rand);
  const out: CardDef[] = [];
  // Three at the drawn rarity where possible; short of that, fill from the next lower rarities (higher ones only as a last resort).
  // Same family and face never twice, so the three are a real choice.
  const order = [rarity, ...[3, 2, 1, 0].filter((r) => r < rarity).sort((a, b) => b - a), ...[1, 2, 3, 4].filter((r) => r > rarity)];
  for (const r of order) {
    for (const d of at(r)) {
      if (out.length >= 3) break;
      if (!out.some((o) => o.family === d.family && o.params.face === d.params.face && o.params.from === d.params.from)) out.push(d);
    }
    if (out.length >= 3) break;
  }
  return out.map((d) => d.id);
}
function shuffleArr<T>(arr: T[], rand: Rand): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// What a phone may see of a card.
export const cardView = (inst: CardInst) => {
  const d = CARD[inst.def];
  if (!d) return null;
  const desc = d.family === "prophet" && inst.extra ? `No jokers and no ${WORD[inst.extra][1]}. Four faces left.` : d.desc;
  return { iid: inst.iid, id: d.id, name: d.name, desc, category: d.category, rarity: d.rarity, icon: d.icon, family: d.family, hands: inst.hands ?? null, target: d.target ?? null, info: !!d.info, opp: inst.opp ?? null, face: inst.face ?? null, chaos: !!d.chaos, trigger: !!d.trigger, onTurn: !!d.onTurn };
};
export const defView = (id: string) => {
  const d = CARD[id];
  return d && { id: d.id, name: d.name, desc: d.desc, category: d.category, rarity: d.rarity, icon: d.icon, family: d.family, target: d.target ?? null, info: !!d.info, chaos: !!d.chaos, trigger: !!d.trigger, onTurn: !!d.onTurn };
};

// EXACTLY bonus: how unlikely was the call, from public info only? N dice on the table, k in the bid, p = 1/3 (face or joker).
export function exactOdds(N: number, k: number, p = 1 / 3): number {
  if (k < 0 || k > N) return 0;
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (N - k + i)) / i;
  return c * Math.pow(p, k) * Math.pow(1 - p, N - k);
}
// Thresholds in % (descending): at or above the first = uncommon, the second = rare, the third = epic, below all = legendary.
export function bonusRarity(prob: number, thresholds: number[]): number {
  const pc = prob * 100;
  for (let i = 0; i < thresholds.length; i++) if (pc >= thresholds[i]) return i + 1;
  return Math.min(4, thresholds.length + 1);
}
