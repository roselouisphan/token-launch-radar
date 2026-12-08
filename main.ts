// Token Launch Radar, a token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, runs the value model and farm planner in dashboard/model.js (the
// same file the page runs, so the board and the screenshots cannot drift apart), checks the board against
// the gate's rules, and writes:
//   /output/board.json     every pre-token protocol the radar ranks, with implied value and farm steps,
//                          plus the calibration (market, sector and category multiples, and each comp)
//   /output/data.js        the raw snapshot plus board.json's ranks and values, for the page to re-derive
//   /output/dashboard/     the page;  /output/screenshots/  its three captures
//   /output/dossier.json   written last by the vendored make.fun library
//
// Locally: mkdir out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const RadarModel = require('./dashboard/model.js');

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] }

function fail(message: string, code = 1): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

/** The snapshot, normalised to its ten fields and refused unless it is the shape the model reads. */
function readSnapshot(file: string): Snapshot {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (typeof raw.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.as_of)) fail('snapshot has no as_of date');
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) fail('snapshot lacks protocols or watchlist');
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' && v !== '-' ? v : null);
  const protocols = (raw.protocols as Record<string, unknown>[]).map((p, i) => {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || num(p.tvl_usd) === null) fail(`protocol ${i} lacks a slug, name or TVL`);
    return {
      slug: p.slug as string, name: p.name as string, category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: num(p.tvl_usd)!, change_7d: num(p.change_7d), mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at), gecko_id: str(p.gecko_id), symbol: str(p.symbol),
    };
  });
  return { as_of: raw.as_of as string, source: String(raw.source ?? ''), floor_usd: num(raw.floor_usd) ?? 50_000_000, protocols, watchlist: (raw.watchlist as unknown[]).map(String) };
}

/** Why the gate would refuse this board, or null: size, coverage, ranks, order, one shared value, steps. */
function gateIssue(rows: { slug: string; rank: number; implied_value_usd: number; farm_steps: string[] }[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows (the gate takes 100 to 4,000)`;
  const known = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of rows) {
    if (!known.has(r.slug)) return `${r.slug} is not a snapshot protocol`;
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a ${s.trim().length}-character step`;
  }
  const missing = snap.watchlist.filter((s) => !seen.has(s));
  if (missing.length) return `watchlist slugs missing: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.rank !== i + 1) return `row ${i} has rank ${rows[i]!.rank}`;
    if (i > 0 && rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return `rank ${i + 1} is worth more than rank ${i}`;
  }
  if (rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) return 'every row has the same implied value';
  return null;
}

/** Copy a directory's plain files (no dot-names, no subfolders) into `to`. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|dir>`, 2);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = readSnapshot(inputFile);
const radar = RadarModel.build(snap);

const rows = radar.board.map((r: any) => ({
  rank: r.rank,
  slug: r.p.slug,
  name: r.p.name,
  token_status: 'pre-token',
  tier: r.tier,
  category: r.p.category,
  sector: r.sector,
  chains: r.p.chains,
  tvl_usd: r.p.tvl_usd,
  change_7d: r.p.change_7d,
  listed_at: r.p.listed_at,
  days_without_token: r.age,
  implied_value_usd: r.implied,
  model: { version: radar.model.version, comps_multiple: r.multiple, comps_n: r.comps_n, comps_basis: r.basis, growth_factor: r.growth, runway_factor: r.runway },
  kin_token: r.kin,
  farm_plan: { chain: r.plan.chain, budget_usd: r.plan.budget, cost_usd: r.plan.cost, active_minutes: r.plan.mins, calendar_days: r.plan.days },
  farm_steps: r.plan.steps.map(RadarModel.stepText),
}));

const issue = gateIssue(rows, snap);
if (issue !== null) fail(`the board would fail the gate: ${issue}`);

mkdirSync(out, { recursive: true });
// The calibration rides along, so every comps multiple on the board traces back to the tokens behind it.
type Fit = { multiple: number; raw: number | null; n: number };
const fits = (o: Record<string, Fit>) =>
  Object.fromEntries(Object.keys(o).sort().map((k) => [k, { multiple: o[k].multiple, raw: o[k].raw, comps: o[k].n }]));
const calibration = {
  market: radar.cal.market,
  sectors: fits(radar.cal.sectors),
  categories: fits(radar.cal.categories),
  comps: radar.cal.comps.map((c: { slug: string; category: string; tvl_usd: number; mcap_usd: number; records: number }) => ({
    slug: c.slug, category: c.category, tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, records: c.records,
  })),
};
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: radar.model, as_of: snap.as_of, source: snap.source, calibration, rows })}\n`);
// The page gets the raw snapshot, not the answers: it re-runs the model and checks it lands on board.json.
const check = rows.map((r: { slug: string; rank: number; implied_value_usd: number }) => [r.slug, r.rank, r.implied_value_usd]);
writeFileSync(join(out, 'data.js'), `window.RADAR_SNAPSHOT=${JSON.stringify(snap)};\nwindow.RADAR_BOARD=${JSON.stringify(check)};\n`);

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images: hand in 3 (board, detail, filtered)`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const tiers = rows.reduce((a: Record<string, number>, r: { tier: string }) => ((a[r.tier] = (a[r.tier] ?? 0) + 1), a), {});
process.stdout.write(
  `token radar: ${snap.protocols.length} protocols, watchlist ${snap.watchlist.length}/${snap.watchlist.length} covered, ${rows.length} pre-token rows ranked ` +
    `(${Object.entries(tiers).map(([k, v]) => `${v} ${k}`).join(', ')}), ${radar.live.length} with a token, ${radar.aside.length} set aside; ` +
    `calibrated on ${radar.cal.market.n} live tokens (market ${radar.cal.market.multiple}x TVL)\n`,
);
