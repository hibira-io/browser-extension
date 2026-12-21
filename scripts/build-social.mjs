// A local-demo build for e2e/social: like HIBIRA_DEMO, but turned on for the
// four made-up social sites instead of the demo shop.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

execFileSync('node', ['scripts/build.mjs'], { stdio: 'inherit', env: { ...process.env, HIBIRA_DEMO: '1', HIBIRA_BASE: process.env.HIBIRA_BASE ?? 'http://localhost:5174' } });
const path = 'dist/manifest.json';
const m = JSON.parse(readFileSync(path, 'utf8'));
m.host_permissions = ['x', 'linkedin', 'facebook', 'bsky'].map((h) => `http://${h}.example/*`);
writeFileSync(path, JSON.stringify(m, null, 2));
