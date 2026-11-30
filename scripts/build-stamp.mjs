import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: new URL('../', import.meta.url),
  encoding: 'utf8',
}).trim();
const file = new URL('../src/source-sha.generated.ts', import.meta.url);
const source = `export const sourceSha = ${JSON.stringify(sha)};\n`;

// Wrangler watches the module in dev. Write only when the checkout changes.
if (!existsSync(file) || readFileSync(file, 'utf8') !== source) {
  writeFileSync(file, source);
}
