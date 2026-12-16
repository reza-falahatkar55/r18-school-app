import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

test('all classic inline application scripts parse without syntax errors', () => {
  const pattern = /<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi;
  let match;
  let checked = 0;
  const failures = [];
  while ((match = pattern.exec(html))) {
    const attrs = match[1] || '';
    const source = match[2] || '';
    if (/\\bsrc\\s*=/.test(attrs) || !source.trim()) continue;
    const typeMatch = attrs.match(/\\btype\\s*=\\s*["']([^"']+)["']/i);
    const type = typeMatch ? typeMatch[1].toLowerCase() : '';
    if (type && type !== 'text/javascript' && type !== 'application/javascript') continue;
    const idMatch = attrs.match(/\\bid\\s*=\\s*["']([^"']+)["']/i);
    const label = idMatch ? idMatch[1] : 'inline-script-' + (checked + 1);
    try {
      new vm.Script(source, { filename: label });
      checked++;
    } catch (error) {
      failures.push(label + ': ' + error.message);
    }
  }
  assert.ok(checked >= 20, 'expected to validate the app inline script blocks');
  assert.deepEqual(failures, [], failures.join('\\n'));
});
