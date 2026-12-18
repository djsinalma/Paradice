// PARADICE logo: heavy brush-script "Paradice" (Kaushan Script outlines, thickened with a same-colour stroke),
// white with a brand-pink offset shadow and a dark rim so it reads on the Positano photo. The i is dotless:
// a small tumbling die (pink pips on black) sits where the dot would be.
// Text outlines come from scripts/logo/text-paths.json (python3 scripts/logo/text-paths.py > scripts/logo/text-paths.json).
//   node scripts/logo.mjs   ->  public/img/paradice-logo.svg
import { readFileSync, writeFileSync } from "node:fs";
const T = JSON.parse(readFileSync(new URL("./logo/text-paths.json", import.meta.url))).word;

const PAD = 34;
const [x0, y0, x1, y1] = T.bounds;
const W = Math.ceil(x1 - x0 + PAD * 2 + 16), H = Math.ceil(y1 - y0 + PAD * 2 + 40);
const tx = PAD - x0, ty = PAD - y0 + 34; // room above for the die
const iDot = T.glyphs["5"]; // dotless i
const dieX = tx + iDot[2] - 14, dieY = ty + iDot[1] - 56, S = 44;

const pips = [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]].map(([u, v]) => `<circle cx="${(u * S).toFixed(1)}" cy="${(v * S).toFixed(1)}" r="${(S * 0.1).toFixed(1)}" fill="#fc048c"/>`).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Paradice">
  <defs><path id="pd-w" d="${T.d}"/></defs>
  <g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)})" stroke-linejoin="round" stroke-linecap="round">
    <use href="#pd-w" transform="translate(9 10)" fill="#121212" stroke="#121212" stroke-width="26" opacity="0.55"/>
    <use href="#pd-w" fill="#121212" stroke="#121212" stroke-width="24"/>
    <use href="#pd-w" transform="translate(7 8)" fill="#fc048c" stroke="#fc048c" stroke-width="9"/>
    <use href="#pd-w" fill="#ffffff" stroke="#ffffff" stroke-width="9"/>
  </g>
  <g transform="translate(${dieX.toFixed(1)} ${dieY.toFixed(1)}) rotate(-16 ${S / 2} ${S / 2})">
    <rect x="-5" y="-5" width="${S + 10}" height="${S + 10}" rx="14" fill="#121212"/>
    <rect x="3" y="4" width="${S}" height="${S}" rx="10" fill="#fc048c"/>
    <rect width="${S}" height="${S}" rx="10" fill="#121212" stroke="#ffffff" stroke-width="2.5"/>
    ${pips}
  </g>
</svg>
`;
writeFileSync(new URL("../public/img/paradice-logo.svg", import.meta.url), svg);
console.log("public/img/paradice-logo.svg", W, "x", H);
