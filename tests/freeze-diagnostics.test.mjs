import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync('index.html','utf8');
const version=JSON.parse(fs.readFileSync('version.json','utf8'));
const sw=fs.readFileSync('sw.js','utf8');
test('v105 freeze diagnostics stay local and capture main-thread stalls',()=>{
 const start=html.indexOf('r18-freeze-diagnostics-v105'),end=html.indexOf('</script>',start);
 assert.ok(start>=0&&end>start);
 const diag=html.slice(start,end);
 assert.match(diag,/unhandledrejection/);assert.match(diag,/PerformanceObserver/);assert.match(diag,/main-thread-stall/);assert.match(diag,/r18-freeze-trace-export/);assert.match(diag,/localStorage\.setItem\(KEY/);
 assert.doesNotMatch(diag,/fetch\(|XMLHttpRequest|sendBeacon/);
 assert.equal(version.version,'2026.12.18.105');assert.equal(version.build,'20261218-freeze-diagnostics-v105');assert.match(sw,/v86/);
});
