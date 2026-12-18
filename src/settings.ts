// Game settings (timers, sips, player limits). One global Durable Object, edited in the admin dashboard (/admin).
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./worker";

export interface Settings {
  timers: { rollSeconds: number; turnSeconds: number; revealSeconds: number; chaosSeconds: number; roundEndSeconds: number };
  dice: { start: number; max: number }; // dice per player at the start of a round, most dice anyone can hold
  sips: { out: number; worst: number }; // party rules: knocked out = a sip, worst championship = a shot (counted as sips)
  game: { minPlayers: number; maxPlayers: number; rounds: number };
}

export const DEFAULT_SETTINGS: Settings = {
  timers: { rollSeconds: 3, turnSeconds: 45, revealSeconds: 8, chaosSeconds: 4, roundEndSeconds: 12 },
  dice: { start: 5, max: 6 },
  sips: { out: 1, worst: 1 },
  game: { minPlayers: 2, maxPlayers: 8, rounds: 3 },
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// Keep only known keys, numbers only.
function merge<T>(base: T, patch: any): T {
  if (typeof base !== "object" || base === null) return (Number.isFinite(Number(patch)) ? Number(patch) : base) as T;
  const out: any = { ...base };
  for (const k of Object.keys(base as any)) if (patch && k in patch) out[k] = merge((base as any)[k], patch[k]);
  return out;
}

export class Config extends DurableObject<Env> {
  async get(): Promise<Settings> {
    const saved = await this.ctx.storage.get<Settings>("settings");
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
      next.dice.max = Math.max(next.dice.start + 1, Math.min(10, Math.round(next.dice.max)));
      for (const k of Object.keys(next.timers) as (keyof Settings["timers"])[]) next.timers[k] = Math.max(1, Math.min(600, next.timers[k]));
      await this.ctx.storage.put("settings", next);
      return json({ settings: next });
    }
    return json({ error: "Not found" }, 404);
  }
}
