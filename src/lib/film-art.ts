// Original black and white film strip art, drawn as SVG. Each strip shows the sun crossing a hill,
// one step per frame, so it reads as a few seconds of film.

const FRAME = 38;
const GAP = 4;
const HOLE = 9.5;

/** A small, steady random number for each strip, so no two look the same. */
function vary(seed: number, n: number) {
  const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Film whose ends meet, for running past without a seam. It repeats every `length`, where 84 holes
    are as long as 19 frames. The picture is 4px longer, to lie under the next one. */
export function filmLoop(height: number, seed: number) {
  const length = HOLE * 84;
  return { src: filmStrip(length + 4, height, seed, true), length };
}

export function filmStrip(width: number, height: number, seed: number, loop = false): string {
  const holes: string[] = [];
  for (let x = HOLE / 2 - 2.5; x < width; x += HOLE) {
    for (const y of [3.5, height - 7.5]) {
      holes.push(`<rect x="${x.toFixed(1)}" y="${y}" width="5" height="4" rx="1.2"/>`);
    }
  }
  const top = 11;
  const tall = height - top * 2;
  const count = Math.ceil(width / (FRAME + GAP)) + (loop ? 0 : 1);
  const offset = loop ? 0 : -vary(seed, 1) * FRAME;
  const from = vary(seed, 2) * 0.3;
  const hill = 0.55 + vary(seed, 3) * 0.2;
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    const x = offset + i * (FRAME + GAP);
    const t = from + (i / count) * 0.75;
    const sunX = FRAME * t;
    const sunY = tall * (0.78 - Math.sin(t * Math.PI) * 0.5);
    const a = tall * hill;
    const b = tall * (hill + 0.18);
    frames.push(
      `<svg x="${x.toFixed(1)}" y="${top}" width="${FRAME}" height="${tall}" viewBox="0 0 ${FRAME} ${tall}">` +
        `<rect width="${FRAME}" height="${tall}" rx="1.5" fill="url(#sky)"/>` +
        `<circle cx="${sunX.toFixed(1)}" cy="${sunY.toFixed(1)}" r="4" fill="#f4f6f8"/>` +
        `<path d="M0 ${b} Q${FRAME * 0.3} ${a} ${FRAME * 0.6} ${b} T${FRAME} ${a} V${tall} H0Z" fill="#1b1e21"/>` +
        `<path d="M0 ${a + 4} Q${FRAME * 0.5} ${b + 5} ${FRAME} ${b + 1} V${tall} H0Z" fill="#0c0d0f"/></svg>`,
    );
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4046"/><stop offset="1" stop-color="#a3abb3"/></linearGradient>` +
    `<mask id="cut"><rect width="${width}" height="${height}" rx="${loop ? 0 : 3}" fill="#fff"/><g fill="#000">${holes.join("")}</g></mask></defs>` +
    `<g mask="url(#cut)"><rect width="${width}" height="${height}" fill="#2a2e32"/>${frames.join("")}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
