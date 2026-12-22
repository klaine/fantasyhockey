// Headless AI-vs-AI match runner. Bundled and started by scripts/simulate.mjs.
import './simulate-dom';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TEAM_MODIFIERS } from '../src/config/modifiers';
import { TEAM_ORDER } from '../src/config/teams';
import { ModelLibrary } from '../src/core/ModelLibrary';
import { GameController } from '../src/game/GameController';

interface Options {
  root: string;
  index: number;
  difficulty: 'rookie' | 'pro' | 'legend';
  seed: number;
  home?: string;
  away?: string;
  arenas?: boolean;
  shootout?: boolean;
}

const STEP = 1 / 60;

/** Accepts any property access or call, so view-only collaborators can be left out. */
function nullObject(): any {
  const fn = () => undefined;
  return new Proxy(fn, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : fn) });
}

/** Reads a GLB and drops its textures, which need a browser to decode. */
function readGlbWithoutTextures(file: string): ArrayBuffer {
  const src = readFileSync(file);
  const jsonLen = src.readUInt32LE(12);
  const json = JSON.parse(src.subarray(20, 20 + jsonLen).toString('utf8'));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  json.materials = (json.materials ?? []).map((m: { name?: string }) => ({ name: m.name }));
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const body = Buffer.from(text);
  const head = Buffer.from(src.subarray(0, 20));
  const out = Buffer.concat([head, body, src.subarray(20 + jsonLen)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(body.length, 12);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length) as ArrayBuffer;
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const modifierIds = Object.values(TEAM_MODIFIERS).flat().map((mod) => mod.id).filter((id) => id !== 'none');
let canvas: HTMLCanvasElement;

export async function prepare(root: string): Promise<void> {
  GLTFLoader.prototype.load = function (this: GLTFLoader, url: string, onLoad: any, _p: any, onError: any) {
    this.parse(readGlbWithoutTextures(`${root}/public/${url.replace('./', '')}`), '', onLoad, onError);
  } as any;
  await ModelLibrary.loadAll();
  canvas = document.createElement('canvas');
}

export function playMatch(opts: Options): { line: string; tally: Record<string, number> } {
  Math.random = seededRandom(opts.seed * 1000 + opts.index);
  const m = opts.index;
  const homeTeamId = (opts.home ?? TEAM_ORDER[m % TEAM_ORDER.length]) as any;
  const awayTeamId = (opts.away ?? TEAM_ORDER[(m + 1 + Math.floor(m / 4)) % TEAM_ORDER.length]) as any;
  const game = new GameController(nullObject(), nullObject(), nullObject(), canvas, new PerspectiveCamera());
  const g = game as any;
  g.sound = nullObject();
  g.replay.recordStep = () => undefined;
  game.autoPlay = true;
  game.startMatch({
    homeTeamId,
    awayTeamId,
    difficulty: opts.difficulty,
    rulesEnabled: true,
    offsidesEnabled: true,
    icingEnabled: true,
    periodDurationSec: 120,
    homeModifierId: opts.arenas ? modifierIds[(m * 2) % modifierIds.length] : 'none',
    awayModifierId: opts.arenas ? modifierIds[(m * 2 + 1) % modifierIds.length] : 'none',
  });

  if (opts.shootout) {
    // Jump straight to the end of a tied overtime
    g.period = 4;
    g.startShootout();
  }

  const tally: Record<string, number> = { seconds: 0, possession: 0, stoppages: 0 };
  const count = (key: string, by = 1) => {
    tally[key] = (tally[key] ?? 0) + by;
  };
  // Follow each shot to its end: saved, goal, blocked, tipped or missed (with where it crossed the goal line)
  let shot: { x: number; z: number; y: number } | null = null;
  let saves = 0;
  let blocks = 0;
  const shotTotals = () => ({
    saves: g.boxscore.home.saves + g.boxscore.away.saves,
    blocks: g.boxscore.home.blocks + g.boxscore.away.blocks,
  });
  const fireShot = g.fireShot.bind(g);
  g.fireShot = (...args: any[]) => {
    fireShot(...args);
    const p = g.puck.pos;
    shot = { x: p.x, y: p.y, z: p.z };
    count('shot distance (sum)', Math.hypot(26 - Math.abs(p.x), p.z));
    if (Math.hypot(26 - Math.abs(p.x), p.z) > 13.5) count('point shots');
  };
  const firePass = g.firePass.bind(g);
  g.firePass = (...args: any[]) => {
    firePass(...args);
    count('passes');
  };
  let elapsed = 0;
  let prevPhase = game.phase;
  while (game.phase !== 'finished' && elapsed < 1500) {
    game.update(STEP, elapsed);
    elapsed += STEP;
    if (game.phase === 'playing') {
      tally.seconds += STEP;
      if (g.puck.owner) tally.possession += STEP;
      for (const side of ['home', 'away']) count(`time ${g.ai.tactics.getPhase(side)}`, STEP);
      for (const s of [...g.homeSkaters, ...g.awaySkaters]) if (s.inPenaltyBox) count('time in box', STEP);
    }
    if (shot) {
      const p = g.puck.pos;
      const now = shotTotals();
      let end = '';
      if (now.saves > saves) end = 'saved';
      else if (now.blocks > blocks) end = 'blocked';
      else if (game.phase === 'goal') end = 'goal';
      else if (g.puck.owner) end = 'picked up';
      else if (Math.abs(p.x) >= 26) end = p.y > 1.36 ? 'over' : 'wide';
      else if (g.puck.shotTimer <= 0) end = 'other touch';
      if (end) {
        count(`shot ${end}`);
        shot = null;
      }
    }
    ({ saves, blocks } = shotTotals());
    if (game.phase === 'faceoff' && prevPhase === 'playing' && !g.shootout) {
      if (/^PENALTY/.test(g.bannerTitle)) count(`penalty ${g.bannerTitle.slice(9, -1).toLowerCase()}`);
      const key = `stop: ${String(g.bannerTitle).replace(/[!:].*/, '').toLowerCase()}`;
      tally[key] = (tally[key] ?? 0) + 1;
      tally.stoppages++;
    }
    prevPhase = game.phase;
    const p = g.puck.pos;
    if (![p.x, p.y, p.z].every(Number.isFinite)) throw new Error('Puck position is not a number');
    if (Math.abs(p.x) > 30.2 || Math.abs(p.z) > 14.2) tally.escapes = (tally.escapes ?? 0) + 1;
  }
  if (game.phase !== 'finished') throw new Error(`Match never finished: ${game.phase}, period ${g.period}`);
  count('dumps', game.dumps);
  count('assists', game.assists);
  count('goalie pulls', game.goaliePulls);
  count('overtimes', g.period > 3 ? 1 : 0);
  if (g.shootout) {
    count('shootouts');
    for (const side of ['home', 'away']) {
      count('shootout attempts', g.shootout.attempts[side].length);
      count('shootout goals', g.shootout.goals(side));
    }
  }
  count('trick shots', g.trickShots);
  count('trick fumbles', g.trickFumbles);
  count('trick goals', g.trickGoals);
  for (const [k, v] of Object.entries(game.bobbles)) count(`bobble ${k}`, v);
  tally.goals = g.homeScore + g.awayScore;
  for (const side of ['home', 'away']) {
    for (const [k, v] of Object.entries(g.boxscore[side])) tally[k] = (tally[k] ?? 0) + (v as number);
  }
  return {
    line: `${homeTeamId} ${g.homeScore}-${g.awayScore} ${awayTeamId}  shots ${tally.shots} saves ${tally.saves}`,
    tally,
  };
}
