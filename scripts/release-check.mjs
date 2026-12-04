// Local release checklist. Run before every release build:  node scripts/release-check.mjs
// No CI service is used; this is the single place that says "safe to build".
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const mobile = resolve(root, 'mobile');
const results = [];

function step(name, fn) {
  process.stdout.write(`- ${name} ... `);
  try {
    const note = fn();
    results.push({ name, ok: true });
    console.log(`ok${note ? ` (${note})` : ''}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`FAILED\n    ${String(error.message).split('\n').slice(0, 6).join('\n    ')}`);
  }
}

function run(cmd, args, cwd) {
  const r = spawnSync(process.execPath, [cmd, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
  if (r.status !== 0) throw new Error(`${r.stdout}\n${r.stderr}`.trim().slice(-1500) || `exit ${r.status}`);
  return r.stdout;
}

step('unit tests', () => { run(resolve(root, 'node_modules/jest/bin/jest.js'), ['--testTimeout=180000'], root); });
step('type check (engine)', () => { run(resolve(root, 'node_modules/typescript/bin/tsc'), ['--noEmit'], root); });
step('type check (mobile)', () => { run(resolve(root, 'node_modules/typescript/bin/tsc'), ['--noEmit'], mobile); });
step('Nomad completion gate', () => { run(resolve(mobile, 'scripts/verify-nomad.mjs'), [], mobile); });

step('production profile has no test-only flags', () => {
  const eas = JSON.parse(readFileSync(resolve(mobile, 'eas.json'), 'utf8'));
  const prod = eas.build?.production;
  if (!prod) throw new Error('eas.json has no production profile.');
  const bad = Object.keys(prod.env ?? {}).filter((k) => /TESTNET|ALLOW_WEB_WALLET|DEMO/.test(k));
  if (bad.length) throw new Error(`Production profile sets test-only variables: ${bad.join(', ')}`);
});

step('real funds are still disabled in the engine config', () => {
  const src = readFileSync(resolve(mobile, 'services/engineService.ts'), 'utf8');
  if (/mainnet/i.test(src) && !/testnet/i.test(src)) throw new Error('engineService mentions mainnet without testnet guards. Review before release.');
});

step('no GitHub Actions workflows', () => {
  if (existsSync(resolve(root, '.github/workflows'))) throw new Error('.github/workflows exists. This project does not use GitHub Actions.');
});

step('dependency vulnerabilities (production, high+)', () => {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  for (const dir of [root, mobile]) {
    const r = spawnSync(npm, ['audit', '--omit=dev', '--audit-level=high'], { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
    if (r.status !== 0) throw new Error(`npm audit reported high/critical issues in ${dir}:\n${r.stdout.slice(-1200)}`);
  }
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? `NOT READY: ${failed.length} check(s) failed.` : 'All checks passed. This is a build gate, not a security audit.'}`);
process.exit(failed.length ? 1 : 0);
