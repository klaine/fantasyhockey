#!/usr/bin/env node
// Plays AI-vs-AI matches without a browser and prints hockey statistics, for tuning gameplay from data.
// Usage: npm run simulate -- [matches=6] [difficulty=pro] [seed=1] [homeTeam] [awayTeam] [--arenas] [--shootout]
// --shootout skips the match and only plays its shootout.
// --arenas plays on the custom rink shapes, kickers and obstacles instead of the standard rink.
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = await mkdtemp(path.join(tmpdir(), 'kc-sim-'));
const outfile = path.join(outDir, 'sim.mjs');
try {
  await build({
    entryPoints: [path.join(root, 'scripts/simulate-entry.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'error',
  });
  const args = process.argv.slice(2);
  const arenas = args.includes('--arenas');
  const shootout = args.includes('--shootout');
  const [matchArg = '6', difficulty = 'pro', seed = '1', home, away] = args.filter((a) => !a.startsWith('--'));
  const matches = Number(matchArg);
  const started = performance.now();
  const totals = {};
  let next = 0;

  // Matches are independent and seeded by index, so results don't depend on how many run at once.
  const runWorker = () =>
    new Promise((resolve, reject) => {
      const code = `
        const { parentPort, workerData } = require('node:worker_threads');
        import(workerData.url).then(async ({ prepare, playMatch }) => {
          await prepare(workerData.root);
          parentPort.on('message', (m) => parentPort.postMessage({ result: playMatch({ ...workerData, index: m }) }));
          parentPort.postMessage({});
        }).catch((err) => { throw err; });`;
      const worker = new Worker(code, {
        eval: true,
        workerData: { url: pathToFileURL(outfile).href, root, difficulty, seed: Number(seed), home, away, arenas, shootout },
      });
      worker.on('error', reject);
      worker.on('message', ({ result }) => {
        if (result) {
          console.log(result.line);
          for (const [k, v] of Object.entries(result.tally)) totals[k] = (totals[k] ?? 0) + v;
        }
        if (next < matches) worker.postMessage(next++);
        else worker.terminate().then(resolve, reject);
      });
    });
  const workers = Math.max(1, Math.min(matches, 6, Math.floor(availableParallelism() / 2)));
  await Promise.all(Array.from({ length: workers }, runWorker));

  console.log(`\nPer match (both teams, ${matches} matches, ${difficulty}):`);
  for (const [k, v] of Object.entries(totals).sort()) console.log(`  ${k.padEnd(28)} ${(v / matches).toFixed(1)}`);
  const onNet = totals.saves + totals.goals;
  console.log(`  ${'save percentage'.padEnd(28)} ${((100 * totals.saves) / Math.max(1, onNet)).toFixed(1)}%`);
  console.log(`(${((performance.now() - started) / 1000).toFixed(0)} s)`);
} finally {
  await rm(outDir, { recursive: true, force: true });
}
