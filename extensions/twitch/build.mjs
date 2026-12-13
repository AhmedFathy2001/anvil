// Builds the Anvil Twitch panel extension into two uploadable folders (and zips, when `zip` is on PATH):
//
//   dist/with-link  the panel with "Watch in 3D on Anvil" (needs Twitch review to accept the link)
//   dist/no-link    the same panel without it, for if Twitch refuses off-site links to the 3D view
//
//   node extensions/twitch/build.mjs [--origin https://anvilosrs.com]
//
// No bundler and no dependencies: Twitch hosts the files as given, and every script must be in the zip
// (only Twitch's own extension helper loads from outside it).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const at = process.argv.indexOf('--origin');
const origin = (at > 0 ? process.argv[at + 1] : 'https://anvilosrs.com').replace(/\/$/, '');
if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) throw new Error(`--origin must be an https origin, got ${origin}`);

const LINK = `<a id="go" class="go" href="${origin}" target="_blank" rel="noopener noreferrer" hidden>Watch in 3D on Anvil</a>
  <p class="hint">Opens Anvil in a new tab.</p>`;

for (const variant of ['with-link', 'no-link']) {
  const out = join(here, 'dist', variant);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const fill = (s) => s.replaceAll('__ANVIL_ORIGIN__', origin);
  const panel = readFileSync(join(here, 'src', 'panel.html'), 'utf8').replace('<!--LINK-->', variant === 'with-link' ? LINK : '');
  writeFileSync(join(out, 'panel.html'), panel);
  writeFileSync(join(out, 'config.html'), fill(readFileSync(join(here, 'src', 'config.html'), 'utf8')));
  writeFileSync(join(out, 'panel.js'), fill(readFileSync(join(here, 'src', 'panel.js'), 'utf8')));
  cpSync(join(here, 'src', 'panel.css'), join(out, 'panel.css'));
  try {
    execFileSync('zip', ['-qr', `../anvil-panel-${variant}.zip`, '.'], { cwd: out });
    console.log(`built dist/${variant} and dist/anvil-panel-${variant}.zip`);
  } catch {
    console.log(`built dist/${variant} (no zip on PATH: zip the folder's contents to upload)`);
  }
}
