// Game settings (timers, sips, player limits). One global Durable Object, edited in the admin dashboard (/admin).
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./worker";

export interface Settings {
  timers: { rollSeconds: number; turnSeconds: number; revealSeconds: number; chaosSeconds: number; roundEndSeconds: number };
  dice: { start: number }; // dice per player at the start of a round (no upper limit afterwards)
  sips: { out: number; worst: number }; // party rules: knocked out = a sip, worst championship = a shot (counted as sips)
  game: { minPlayers: number; maxPlayers: number; rounds: number };
  cards: CardSettings;
}

// Enhanced mode balancing. Curves run from advantage -1 (far behind) to +1 (far ahead) in even steps.
export interface CardSettings {
  permanentSlots: number;
  consumableSlots: number;
  curseSlots: number;
  curseHands: number; // a curse lasts this many hands (unless the card says otherwise)
  curseCooldown: number; // hands without a new curse after one wears off
  draftEvery: number; // a draft after every Nth hand
  draftSeconds: number;
  prepSeconds: number; // after the roll: time to play a one-use card or aim an info card
  exactlyBonus: number[]; // EXACTLY bonus draft: % odds thresholds for uncommon, rare, epic (below the last = legendary)
  families: number[]; // card families on (1) or off (0), in the order of FAMILIES in cards.ts
  curseCurve: number[]; // % chance that a draft is a curse draft, at -1, -0.75 ... +1
  powerRarity: number[][]; // % common..legendary at -1, -0.5, 0, +0.5, +1
  curseRarity: number[][];
}

export const DEFAULT_SETTINGS: Settings = {
  timers: { rollSeconds: 3, turnSeconds: 45, revealSeconds: 8, chaosSeconds: 4, roundEndSeconds: 12 },
  dice: { start: 6 }, // Phil 2026-12-19: six, not five
  sips: { out: 1, worst: 1 },
  game: { minPlayers: 2, maxPlayers: 8, rounds: 3 },
  cards: {
    permanentSlots: 2, consumableSlots: 1, curseSlots: 1, curseHands: 2, curseCooldown: 2, draftEvery: 1, draftSeconds: 20, prepSeconds: 12,
    exactlyBonus: [30, 15, 5],
    families: Array(33).fill(1), // = FAMILIES.length in cards.ts (24 classic + 9 Pure Chaos)
    curseCurve: [0, 1, 2, 4, 8, 15, 30, 55, 90],
    // Phil 2026-12-19: even at equal dice a wild card must always be possible.
    powerRarity: [[5, 10, 25, 30, 30], [20, 25, 28, 17, 10], [40, 27, 18, 10, 5], [60, 22, 11, 5, 2], [75, 15, 6, 3, 1]],
    curseRarity: [[95, 5, 0, 0, 0], [82, 14, 4, 0, 0], [65, 23, 9, 2.5, 0.5], [35, 30, 20, 12, 3], [3, 7, 20, 30, 40]],
  },
};

const OLD_POWER_RARITY = [[5, 10, 25, 30, 30], [25, 25, 30, 15, 5], [58, 25, 12, 4, 1], [80, 15, 4, 0.8, 0.2], [92, 7, 0.8, 0.15, 0.05]];

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// Keep only known keys, numbers only. Arrays keep their length.
function merge<T>(base: T, patch: any): T {
  if (Array.isArray(base)) return (Array.isArray(patch) && patch.length === base.length ? base.map((b, i) => merge(b, patch[i])) : base) as T;
  if (typeof base !== "object" || base === null) return (Number.isFinite(Number(patch)) ? Number(patch) : base) as T;
  const out: any = { ...base };
  for (const k of Object.keys(base as any)) if (patch && k in patch) out[k] = merge((base as any)[k], patch[k]);
  return out;
}

export class Config extends DurableObject<Env> {
  async get(): Promise<Settings> {
    const saved = await this.ctx.storage.get<Settings>("settings");
    // Saved before the rarity update with the old, too careful default: take the new default.
    // Phil 2026-12-19: start with six dice. Settings saved with the old five move up once; later admin changes stay.
    if (saved && !(await this.ctx.storage.get("six"))) { if (saved.dice?.start === 5) saved.dice.start = 6; await this.ctx.storage.put("six", true); await this.ctx.storage.put("settings", saved); }
    // New card families get appended: older saved switches keep theirs, the new ones start on.
    if (saved?.cards?.families && saved.cards.families.length < DEFAULT_SETTINGS.cards.families.length)
      saved.cards.families = [...saved.cards.families, ...Array(DEFAULT_SETTINGS.cards.families.length - saved.cards.families.length).fill(1)];
    if (saved?.cards?.powerRarity && JSON.stringify(saved.cards.powerRarity) === JSON.stringify(OLD_POWER_RARITY)) saved.cards.powerRarity = DEFAULT_SETTINGS.cards.powerRarity;
    return merge(DEFAULT_SETTINGS, saved ?? {});
  }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === "/api/admin/settings" && req.method === "GET") return json({ settings: await this.get(), defaults: DEFAULT_SETTINGS });
    if (path === "/api/admin/settings" && req.method === "PUT") {
      const next = merge(DEFAULT_SETTINGS, merge(await this.get(), await req.json().catch(() => ({}))));
      next.game.minPlayers = Math.max(2, Math.min(8, Math.round(next.game.minPlayers)));
      next.game.maxPlayers = Math.max(next.game.minPlayers, Math.min(8, Math.round(next.game.maxPlayers)));
      next.dice.start = Math.max(1, Math.min(8, Math.round(next.dice.start)));
      for (const k of Object.keys(next.timers) as (keyof Settings["timers"])[]) next.timers[k] = Math.max(1, Math.min(600, next.timers[k]));
      const c = next.cards;
      for (const k of ["permanentSlots", "consumableSlots", "curseSlots", "curseHands", "curseCooldown", "draftEvery", "draftSeconds", "prepSeconds"] as const)
        c[k] = Math.max(k === "draftEvery" || k === "draftSeconds" || k === "prepSeconds" || k === "curseHands" ? 1 : 0, Math.min(k === "draftSeconds" || k === "prepSeconds" ? 120 : 10, Math.round(c[k])));
      c.families = c.families.map((v) => (v > 0 ? 1 : 0));
      c.exactlyBonus = c.exactlyBonus.map((v) => Math.max(0, Math.min(100, v)));
      c.curseCurve = c.curseCurve.map((v) => Math.max(0, Math.min(100, v)));
      c.powerRarity = c.powerRarity.map((row) => row.map((v) => Math.max(0, v)));
      c.curseRarity = c.curseRarity.map((row) => row.map((v) => Math.max(0, v)));
      await this.ctx.storage.put("settings", next);
      return json({ settings: next });
    }
    return json({ error: "Not found" }, 404);
  }
}
