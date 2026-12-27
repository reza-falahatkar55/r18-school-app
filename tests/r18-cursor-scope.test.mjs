import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync('index.html', 'utf8');
const start = app.indexOf('function cursorScopeValue(){');
const end = app.indexOf('\nfunction cursorScopeMatches()', start);
assert.ok(start >= 0 && end > start, 'cursor scope helper must exist');
const helper = app.slice(start, end);

test('global sync cursor scope is tenant and canonical account scoped', () => {
  assert.match(helper, /var u=user\|\|window\.user\|\|\{\}/);
  assert.match(helper, /currentSchoolTenantId\(\)/);
  assert.match(helper, /u\.account_id\|\|u\.id\|\|u\.username/);
  assert.match(helper, /u\.role/);
  assert.match(helper, /u\.class_ids/);
  assert.match(helper, /JSON\.stringify\(\[tenant,account,role,classes\]\)/);
});
