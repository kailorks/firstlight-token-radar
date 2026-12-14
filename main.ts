// Firstlight — a token launch radar for make.fun's token-radar-01 (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), runs the value model in
// dashboard/model.js (the same file the page runs), and writes to /output (or MAKEFUN_OUTPUT_DIR):
//   board.json    every watchlist protocol plus every early pre-token protocol, ranked by implied value
//   data.js       the snapshot itself, which the page reads and re-scores in the browser
//   dashboard/    the static page, copied
//   screenshots/  the board, a detail view and a filtered view, copied
//   dossier.json  written last by vendor/makefun-board.ts, the file the judge reads
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const Firstlight = require('./dashboard/model.js');

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`firstlight: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const model = Firstlight.run(snapshot);

type Row = { slug: string; name: string; rank: number; implied: number; plan: { steps: string[]; verdict: string; ev: number; cost: number; apr: number }; [k: string]: unknown };
const board = (model.rows as Row[]).map((r) => ({
  slug: r.slug,
  name: r.name,
  rank: r.rank,
  implied_value_usd: r.implied,
  launch_value_usd: Math.round(r.launchValue as number),
  launch_odds: Number((r.odds as number).toFixed(4)),
  carry: Number((r.carry as number).toFixed(4)),
  tvl_usd: r.tvl,
  change_7d: r.change7d,
  years_tracked: r.ageYears === null ? null : Number((r.ageYears as number).toFixed(2)),
  watchlist: r.watchlist,
  category: r.category,
  verdict: r.plan.verdict,
  expected_airdrop_usd_per_10k: Math.round(r.plan.ev),
  farm_steps: r.plan.steps,
}));

/** The gate's own board rules, checked before anything is written. */
function boardIssue(): string | null {
  const known = new Set(snapshot.protocols.map((p: { slug: string }) => p.slug));
  if (board.length < 100 || board.length > 4000) return `${board.length} rows`;
  const seen = new Set<string>();
  for (const [i, r] of board.entries()) {
    if (!known.has(r.slug) || seen.has(r.slug)) return `slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank ${r.rank} at ${i}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `value ${r.slug}`;
    if (i && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `order at ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `step length ${r.slug}: ${s.length}`;
  }
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist ${w} missing`;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'all values equal';
  return null;
}
const issue = boardIssue();
if (issue !== null) {
  process.stderr.write(`firstlight: the board breaks a gate rule: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: 'firstlight-2: launch value (Huber size curve on TVL) x 12-month launch odds (ridge logit launch curve) x 2-week carry', as_of: snapshot.as_of, checksum: model.sum, rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.SNAPSHOT = ${JSON.stringify(snapshot)};\nwindow.BOARD_SUM = ${JSON.stringify(model.sum)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`firstlight: screenshots/ holds ${shots.length} images; the gate needs 3\n`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const t = model.curveTest, o = model.odds;
process.stdout.write(
  `firstlight: ${model.total} protocols ${JSON.stringify(model.counts)}; board ${board.length} rows\n` +
    `firstlight: size curve slope ${model.curve.b.toFixed(3)} on ${t.n} peers, LOO miss x${t.missCurve.toFixed(2)} (flat multiple x${t.missFlat.toFixed(2)}); odds AUC ${o.cvAuc.toFixed(3)} Brier ${o.brier.toFixed(3)} (base ${o.brierBase.toFixed(3)})\n`,
);
