import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = fs.readFileSync('index.html', 'utf8');
const start = app.indexOf('function parseR18TableScopeTuple(payload)');
const end = app.indexOf('function readR18TableSyncState()', start);
assert.ok(start >= 0 && end > start, 'table scope normalization helpers must exist');
const helpers = app.slice(start, end);

function run(stored, expected) {
  const values = new Map([['table-scope', stored]]);
  const canonical = 'school-a|' + JSON.stringify(expected);
  const context = {
    R18_TABLE_STATE_SCOPE_KEY: 'table-scope',
    window: {},
    localStorage: {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value))
    },
    r18TableSyncScope: () => canonical
  };
  vm.runInNewContext(helpers + '\nresult = normalizeEquivalentR18TableSyncScope();', context);
  return { result: context.result, stored: values.get('table-scope'), canonical };
}

test('table cursor scope normalizes a legacy double-encoded tuple only when all identity fields match', () => {
  const expected = ['school-a', 'account-7', 'admin', 'c1,c2'];
  const legacy = 'school-a|' + JSON.stringify(JSON.stringify(expected));
  const result = run(legacy, expected);
  assert.equal(result.result, true);
  assert.equal(result.stored, result.canonical);
});

test('table cursor scope never adopts a different account, role, or class scope', () => {
  const expected = ['school-a', 'account-7', 'admin', 'c1,c2'];
  const mismatch = ['school-a', 'account-other', 'admin', 'c1,c2'];
  const legacy = 'school-a|' + JSON.stringify(JSON.stringify(mismatch));
  const result = run(legacy, expected);
  assert.equal(result.result, false);
  assert.equal(result.stored, legacy);
});

test('table scope parser accepts up to fifteen JSON string wrappers but still requires a four-part tuple', () => {
  const expected = ['school-a', 'account-7', 'admin', 'c1,c2'];
  for (let depth = 1; depth <= 15; depth++) {
    let encoded = JSON.stringify(expected);
    for (let i = 0; i < depth; i++) encoded = JSON.stringify(encoded);
    const result = run('school-a|' + encoded, expected);
    assert.equal(result.result, true, 'depth ' + depth + ' should normalize');
    assert.equal(result.stored, result.canonical);
  }
  let tooDeep = JSON.stringify(expected);
  for (let i = 0; i < 16; i++) tooDeep = JSON.stringify(tooDeep);
  assert.equal(run('school-a|' + tooDeep, expected).result, false, 'depth beyond the fixed safety bound must fail closed');
  const malformed = run('school-a|' + JSON.stringify(JSON.stringify({tenant:'school-a'})), expected);
  assert.equal(malformed.result, false);
});

test('read-only report independently exposes safe table-scope forensic metadata', () => {
  assert.match(app, /function inspectManagerTableScope\(raw,expectedTenant,expectedTuple\)/);
  assert.match(app, /tableScopeInspection=inspectManagerTableScope\(storedTableScope,expectedTenant,expectedTableCursorScope\)/);
  assert.match(app, /json_wrapper_depth_exceeded/);
  assert.match(app, /separatorCount:raw\.split\('\|'\)\.length-1/);
  assert.match(app, /componentLengths/);
  assert.match(app, /جزئیات فنی قالب محدوده/);
  assert.doesNotMatch(app, /storedTableCursorScope=typeof parseR18TableScopeTuple/);
});
