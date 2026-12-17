import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const runtime = fs.readFileSync('master-package/runtime/school-file-editor.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('sw.js', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));
test('white background connected to the edges becomes transparent while enclosed white artwork remains', () => {
  const start = runtime.indexOf('function removeConnectedWhiteBackground(imageData)');
  const end = runtime.indexOf('\nfunction say(t)', start);
  assert.ok(start >= 0 && end > start, 'background-removal helper is present');
  const helper = runtime.slice(start, end) + '\nthis.removeConnectedWhiteBackground = removeConnectedWhiteBackground;';
  const sandbox = {};
  vm.runInNewContext(helper, sandbox);
  const width = 5, height = 5, data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([255, 255, 255, 255], i * 4);
  for (const [x, y] of [[1,1],[2,1],[3,1],[1,2],[3,2],[1,3],[2,3],[3,3]]) {
    const i = (y * width + x) * 4; data.set([20, 40, 80, 255], i);
  }
  sandbox.removeConnectedWhiteBackground({data, width, height});
  assert.equal(data[3], 0, 'edge-connected white background is transparent');
  assert.equal(data[(2 * width + 2) * 4 + 3], 255, 'enclosed white logo detail remains opaque');
  assert.equal(data[(1 * width + 1) * 4 + 3], 255, 'colored logo pixels remain opaque');
});
test('only the advanced editor runtime is cache-busted and the shell cache is advanced', () => {
  assert.match(index, /school-file-editor\.js\?v=20261217-transparent-advanced-logo-v92/);
  assert.match(worker, /var CACHE = CACHE_PREFIX \+ 'v[0-9]+';/);
  assert.ok(index.includes(version.version), 'published app shell must contain the release version');
  assert.ok(index.includes(version.build), 'published app shell must contain the release build marker');
});
