/**
 * Pure helpers behind the landing page's animations. Keeping the math
 * here (and out of the components) makes it easy to test.
 */

/* ---------- Globe ---------- */

export type Vec3 = { x: number; y: number; z: number };

/**
 * Points spread evenly over a sphere (a Fibonacci spiral) and the pairs
 * of neighbours close enough to join with a line, which gives the
 * triangulated wireframe look.
 */
export function buildSphere(count: number, maxDistance: number) {
  const points: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = i * golden;
    points.push({ x: Math.cos(angle) * ring, y, z: Math.sin(angle) * ring });
  }

  const edges: [number, number][] = [];
  const limit = maxDistance * maxDistance;

  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      const dz = points[i].z - points[j].z;
      if (dx * dx + dy * dy + dz * dz < limit) edges.push([i, j]);
    }
  }

  return { points, edges };
}

/** Turn a point around the vertical axis, then tilt it towards the viewer. */
export function rotatePoint(point: Vec3, spin: number, tilt: number): Vec3 {
  const cosS = Math.cos(spin);
  const sinS = Math.sin(spin);
  const x = point.x * cosS + point.z * sinS;
  const z = -point.x * sinS + point.z * cosS;

  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  return { x, y: point.y * cosT - z * sinT, z: point.y * sinT + z * cosT };
}

/* ---------- Fading stack ---------- */

/**
 * Where item `item` sits in a vertical stack that shows `index` in the
 * middle: -1 above, 0 in the middle, 1 below. Items two or more places
 * away are parked out of sight at -2 or 2. Because they are invisible
 * there, an item can jump from the top to the bottom without being seen.
 */
export function slotFor(item: number, index: number, total: number): number {
  return ((((item - index + 2) % total) + total) % total) - 2;
}

/* ---------- Scripted agent conversation ---------- */

export const AGENT_MESSAGE = "Find AI hackathons and grants I can apply to";

const TYPE_MS_PER_CHAR = 38;

/** When each stage of the scripted conversation begins, in milliseconds. */
export const AGENT_TIMELINE = (() => {
  const typed = AGENT_MESSAGE.length * TYPE_MS_PER_CHAR;
  const thinking = typed + 500;
  const calling = thinking + 900;
  const responded = calling + 1400;
  const analyzing = responded + 600;
  const results = analyzing + 1100;
  const hold = results + 3 * 350 + 4200;
  return { typed, thinking, calling, responded, analyzing, results, cycle: hold };
})();

export type AgentFrame = {
  /** The user's message as typed so far. */
  typed: string;
  /**
   * 0 typing, 1 thinking, 2 calling the tool, 3 tool responded,
   * 4 analyzing, 5 showing results.
   */
  stage: 0 | 1 | 2 | 3 | 4 | 5;
  /** How many result cards are visible (0 to 3). */
  cards: number;
};

/** What the scripted conversation looks like `elapsedMs` after it starts. */
export function agentFrame(elapsedMs: number): AgentFrame {
  const t = ((elapsedMs % AGENT_TIMELINE.cycle) + AGENT_TIMELINE.cycle) % AGENT_TIMELINE.cycle;
  const T = AGENT_TIMELINE;

  const chars = Math.min(AGENT_MESSAGE.length, Math.floor(t / TYPE_MS_PER_CHAR));
  const typed = AGENT_MESSAGE.slice(0, chars);

  let stage: AgentFrame["stage"] = 0;
  if (t >= T.thinking) stage = 1;
  if (t >= T.calling) stage = 2;
  if (t >= T.responded) stage = 3;
  if (t >= T.analyzing) stage = 4;
  if (t >= T.results) stage = 5;

  const cards = stage === 5 ? Math.min(3, 1 + Math.floor((t - T.results) / 350)) : 0;

  return { typed, stage, cards };
}

/** The finished state, for people who prefer reduced motion. */
export const AGENT_FINAL_FRAME: AgentFrame = { typed: AGENT_MESSAGE, stage: 5, cards: 3 };
