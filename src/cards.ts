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
}

// One card someone holds. The definition stays shared; the instance tracks what is personal to it.
export interface CardInst {
  iid: string;
  def: string;
  hands?: number; // curses: hands left
  extra?: number; // False Prophet: the ordinary face it bans, drawn when the curse lands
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
    { id: "hive", family: "hive", category: "curse", rarity: 4, icon: "🐝", name: "Hive Mind", desc: "All your dice show the same face. Feast or famine.", params: { hands: 1 } },
  );
  return deck;
}

export const DECK = buildDeck();
export const CARD: Record<string, CardDef> = Object.fromEntries(DECK.map((c) => [c.id, c]));

// Families that can't be held twice (identical cards never stack anyway).
const ONE_PER_FAMILY = new Set(["trans", "extinct"]);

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
}

// The roll pipeline: odds -> bans -> normalise -> roll -> transformations -> correlations -> lock -> visibility.
export function rollWith(n: number, held: CardInst[], rand: Rand): Rolled {
  const odds = faceOdds(held);
  const banned = bannedFaces(held);
  const defs = held.map((h) => CARD[h.def]).filter(Boolean);
  let dice = Array.from({ length: n }, () => pick(odds, rand));
  // automatic transformations: one per player, applied once, never into a banned face
  let changed = 0;
  const trans = defs.find((d) => d.family === "trans");
  if (trans && !banned.has(trans.params.to!)) dice = dice.map((d) => (d === trans.params.from ? (changed++, trans.params.to!) : d));
  // correlated dice: Hive Mind puts one face on every die
  if (defs.some((d) => d.family === "hive") && n > 0) { const f = dice[0]; dice = dice.map(() => f); }
  dice.sort((a, b) => a - b);
  // visibility
  let hidden = 0;
  if (defs.some((d) => d.id === "blindfaith")) hidden = Math.floor(n / 2);
  else if (defs.some((d) => d.id === "blindspot")) hidden = n > 0 ? 1 : 0;
  const order = shuffleIdx(n, rand);
  const hiddenIdx = order.slice(0, hidden).sort((a, b) => a - b);
  const glass = defs.some((d) => d.family === "glass") && n > 0 ? [order[n - 1]] : [];
  return { dice, hidden, hiddenIdx, glass, changed };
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
export function draftFor(adv: number, held: CardInst[], cooldown: number, cfg: CardSettings, rand: Rand, minRarity = 0): Offer | null {
  const curseChance = interp(cfg.curseCurve, adv) / 100;
  const isCurse = minRarity === 0 && rand(1e6) < curseChance * 1e6;
  if (isCurse) {
    const cursed = held.some((h) => CARD[h.def]?.category === "curse");
    if (cursed || cooldown > 0) return null;
  }
  const kind = isCurse ? "curse" : "power";
  let rarity = pick(interpRow(isCurse ? cfg.curseRarity : cfg.powerRarity, adv), rand);
  rarity = Math.max(rarity, minRarity);
  const cards = threeCards(kind, rarity, held, rand);
  if (!cards.length) return null;
  return { kind, mandatory: isCurse, cards, rarity };
}

export function threeCards(kind: "power" | "curse", rarity: number, held: CardInst[], rand: Rand): string[] {
  const fits = (d: CardDef) => (kind === "curse" ? d.category === "curse" : d.category !== "curse") && !clashes(d, held);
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
  return { iid: inst.iid, id: d.id, name: d.name, desc, category: d.category, rarity: d.rarity, icon: d.icon, family: d.family, hands: inst.hands ?? null };
};
export const defView = (id: string) => {
  const d = CARD[id];
  return d && { id: d.id, name: d.name, desc: d.desc, category: d.category, rarity: d.rarity, icon: d.icon, family: d.family };
};
