// PARADICE worker: routes API calls to game rooms and the settings, serves the static app.
import type { Config } from "./settings";
import type { Room } from "./room";

export { Config } from "./settings";
export { Room } from "./room";

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  CONFIG: DurableObjectNamespace<Config>;
  ASSETS: Fetcher;
  ADMIN_TOKEN?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I/O to avoid mix-ups
function makeCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(b, (x) => CODE_ABC[x % CODE_ABC.length]).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/api/rooms" && req.method === "POST") {
      for (let i = 0; i < 8; i++) {
        const code = makeCode();
        const ok = await env.ROOMS.get(env.ROOMS.idFromName(code)).create(code);
        if (ok) return json({ code });
      }
      return json({ error: "Could not create a room, try again." }, 503);
    }

    const roomMatch = path.match(/^\/api\/rooms\/([A-Za-z]{4})(\/ws)?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      if (roomMatch[2]) return stub.fetch(req);
      return json({ code, exists: await stub.exists() });
    }

    if (path.startsWith("/api/admin/")) {
      const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!env.ADMIN_TOKEN || !token || !timingSafeEqual(token, env.ADMIN_TOKEN)) return json({ error: "Wrong admin password" }, 401);
      return env.CONFIG.get(env.CONFIG.idFromName("global")).fetch(req);
    }

    if (path.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
