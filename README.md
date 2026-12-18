# PARADICE

**The Ultimate Bluff Game. Roll. Bluff. Survive.** A bluff dice party game by Sin Alma for 2 to 8 players, played on phones.
Sister game of sinlash, Never Have I Ever Sinned, SIN & TONIC, Sinner's Cup, Kink Rank and SIN & SPEED: same stack, avatars,
Presentation Mode, Sin Alma Radio and haptics.

## How it plays

1. Players join a 4-letter table on their phones, pick one of the 16 Sin Alma avatars and one of four dice looks
   (8 looks: Phil's four, pink pips on black, blue pips on black, black pips on pink, pink pips on blue, plus four more; every player at the table has their own). Seat order = join order, clockwise.
2. The host picks **Normal** or **Pure Chaos**, a single round or a **championship** of 3 or 5 rounds, and party rules on/off.
3. **Roll:** everyone rolls under their cup (tap the cup to peek). Each phone only ever receives its own dice.
4. **Bid** on the whole table, e.g. "3 × fives". Bids are on 2 to 6, **ones are wild** and count as any face.
   A raise is more dice (any face) or the same number of dice with a higher face.
5. **BLUFF:** all cups up. Bid wrong, the bidder loses a die; bid right, the caller loses one.
   **EXACTLY:** exact count, the caller wins a die (no upper limit); otherwise the caller loses one.
6. No dice left = out (party rules: a sip). Last player holding dice wins the round.
7. **Next hand:** whoever lost (BLUFF) or won/lost (EXACTLY) a die opens. If that player is out, the next player still in, clockwise.
8. **Pure Chaos:** when a call knocks someone out, the other side of that showdown claims their last die: **SOUL CLAIMED**
   (laughing devil, glitch title, the die flies across the table). A bid that survives a BLUFF call gets **NAUGHTY!**. The opener rule stays the same.
9. **Championship:** the round's champion starts the next round with 6 dice, the first to fall with 4, everyone else 5.
   Points: one per player outlasted, per round. Ranking: rounds won, then points. Party rules: the worst championship takes a shot.
   Awards: Lie Detector, Sharpshooter, Soul Collector, Worst Poker Face.
10. **Turn clock** (45 s): if it runs out, the game plays it safe for that player (opens low, raises by one, or calls BLUFF on a long shot).

## How it works

- **Cloudflare Worker** (`src/worker.ts`) serves the app from `public/` and routes the API.
- **Room** Durable Object (`src/room.ts`), one per table code: players, championship, every die. Each phase has a timer (DO alarm).
  The public view goes to everyone, each phone gets its own dice spliced in; everyone's dice are only sent in a reveal.
  Rooms delete themselves 3 hours after the last activity.
- **Config** Durable Object (`src/settings.ts`): timers, dice counts, sips, player limits. Edited at `/admin` (password = secret `ADMIN_TOKEN`).
- **Art:** logo `npm run art` (`scripts/logo.mjs`, Kaushan Script outlines from `scripts/logo/text-paths.py`, SIL OFL; a die sits on the i).
  Dice are drawn as SVG in `public/app.js` (`dieSvg`). Backgrounds: Positano (Unsplash photo by Florian Klassen, Unsplash license)
  for home, an original Canva AI photo of a beach restaurant table (wine, flatbread, sea) for the lobby and final, blurred in game.
- **Presentation Mode:** `/?present` or the TV chip in the lobby: the table, the current bid, the bid log, the big reveal, standings.
- **Sin Alma Radio, sound effects, haptics:** `public/fx.js` (radio playlist hosted by sinlash).

## Develop

```sh
npm install
echo 'ADMIN_TOKEN=dev-admin' > .dev.vars
npm run dev                 # http://localhost:8787 and /admin
npm run simulate            # plays a Pure Chaos championship against the dev server and checks every reveal, opener and bonus
```

## Deploy

Cloudflare dashboard > Workers & Pages > Create > Import a repository > pick this repo (build command empty,
deploy command `npx wrangler deploy`). Then Settings > Variables and Secrets > add secret `ADMIN_TOKEN`.

## Releasing

Bump `BUILD` in `src/build.ts`, `public/app.js` and the `?v=` in `public/index.html` (same value) on every
release that changes the client or the room state. Open tabs reload themselves, old tables reset to their lobby.
