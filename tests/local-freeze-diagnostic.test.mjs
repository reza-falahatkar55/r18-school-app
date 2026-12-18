import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
const metadata = JSON.parse(fs.readFileSync('version.json', 'utf8'));

test('local diagnostic recorder is installed and records runtime failures', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /addEventListener\('error'/);
  assert.match(source, /addEventListener\('unhandledrejection'/);
  assert.match(source, /PerformanceObserver/);
  assert.match(source, /long_task/);
  assert.match(source, /main_thread_gap/);
  assert.match(source, /navigation_guard_stuck/);
  assert.match(source, /__r18AttendanceLoadSequence/);
  assert.match(source, /document.querySelector\('.page\.on/);
  assert.match(source, /getElementById\('at-class'\)/);
  assert.match(source, /r18-local-diagnostic-download/);
});

test('diagnostic report is local-only, bounded, and redacts credentials', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  const source = html.slice(start, end);
  assert.match(source, /localStorage\.setItem\(STORAGE_KEY/);
  assert.match(source, /MAX_EVENTS=250/);
  assert.match(source, /redacted-jwt/);
  assert.match(source, /password\|passwd\|authorization/);
  assert.match(source, /Blob\(\[JSON\.stringify\(report/);
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
});

test('diagnostic release metadata and service-worker shell cache are synchronized', () => {
  assert.equal(metadata.version, '2026.12.18.104.17');
  assert.equal(metadata.build, '20261218-ui-freeze-weekly-context-fix-v1');
  assert.match(html, /release-version: 2026\.12\.18\.104\.16/);
  assert.match(html, /release-build: 20261218-ui-freeze-weekly-context-fix-v1/);
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v102';/);
});

test('dashboard bulk expansion is frame-batched and diagnostic download clicks do not bubble', () => {
  assert.match(html, /requestAnimationFrame\(applyQuickGroupBatch\)/);
  assert.match(html, /cursor\+3/);
  assert.match(html, /button\.addEventListener\('click',function\(event\)\{if\(event\)\{event\.preventDefault\(\);event\.stopPropagation\(\);\}download\(\);\}\)/);
});
