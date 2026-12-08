// Capture the dossier's three screenshots from a built out/ with headless Chrome: the board, one
// protocol's detail page and a filtered view. Every view is a URL hash, so each capture is reproducible.
//   node tools/shoot.mjs [outDir]        (CHROME=<path to chrome> overrides the browser)
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = resolve(process.argv[2] ?? 'out');
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const page = pathToFileURL(join(out, 'dashboard', 'index.html')).href;
const views = [
  ['1-board.png', ''],
  ['2-detail.png', '#p=steakhouse-financial'],
  ['3-filtered.png', '#tier=early&grow=1&sort=growth'],
];

mkdirSync('screenshots', { recursive: true });
for (const [name, hash] of views) {
  const file = resolve('screenshots', name);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--window-size=1440,1440', '--virtual-time-budget=3000', `--screenshot=${file}`, page + hash], { stdio: 'ignore' });
  process.stdout.write(`${name}: ${statSync(file).size} bytes\n`);
}
