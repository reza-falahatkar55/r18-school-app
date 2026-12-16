import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const marker = 'async function r18OfflineAuthDeviceId';
const at = html.indexOf(marker);
if (at < 0) throw new Error('Offline credential helper is missing');
const open = html.lastIndexOf('<script', at);
const tagEnd = html.indexOf('>', open);
const close = html.indexOf('</script>', at);
if (open < 0 || tagEnd < 0 || close < 0) throw new Error('Could not isolate offline-auth script');
const script = html.slice(tagEnd + 1, close);
new vm.Script(script, { filename: 'index-offline-auth.js' });

for (const token of [
  'async function r18SaveOfflineCredential',
  'async function r18VerifyOfflineCredential',
  'PBKDF2',
  'iterations:210000',
  'hash:\'SHA-256\'',
  'verifier:verifier',
  'expiresAt:Date.now()+14*24*60*60*1000',
  'r18_offline_device_id_v1',
  'r18_offline_auth_v1',
  'dastyar_school_snapshot_v1',
  'if(username&&password&&!navigator.onLine)',
  'if(username&&password&&navigator.onLine)',
  'r18SaveOfflineCredential(username,password,metadata,expectedTenantId,expectedTenantKey,loginRole)',
  'r18VerifyOfflineCredential(username,password,expectedTenantId,expectedTenantKey,loginRole)'
]) {
  if (!html.includes(token)) throw new Error('Missing offline-auth contract: ' + token);
}
if (/localStorage\.setItem\([^,]+,\s*JSON\.stringify\([^)]*password\s*[:=]/i.test(script)) {
  throw new Error('Raw password appears to be persisted in browser storage');
}
console.log('Offline password verifier, tenant/role binding, device-profile marker, bounded lease, snapshot requirement, and script syntax verified.');
