import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const runtime = fs.readFileSync('master-package/runtime/school-file-editor.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('sw.js', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));
test('advanced editor removes only edge-connected near-white logo background', () => {
  assert.match(runtime, /function removeConnectedWhiteBackground\(imageData\)/);
  assert.match(runtime, /Math\.min\(r,g,b\)>=220/);
  assert.match(runtime, /Math\.max\(r,g,b\)-Math\.min\(r,g,b\)\)<=30/);
  assert.match(runtime, /removeConnectedWhiteBackground\(sourcePixels\)/);
  assert.match(runtime, /x\.putImageData\(sourcePixels,0,0\)/);
  assert.ok(runtime.indexOf('removeConnectedWhiteBackground(sourcePixels)') < runtime.indexOf('var schoolTitle='));
});
test('only the advanced editor runtime is cache-busted and the shell cache is advanced', () => {
  assert.match(index, /school-file-editor\.js\?v=20261217-transparent-advanced-logo-v92/);
  assert.match(worker, /var CACHE = CACHE_PREFIX \+ 'v75';/);
  assert.equal(version.version, '2026.12.17.92');
  assert.equal(version.build, '20261217-transparent-advanced-logo-v92');
});
