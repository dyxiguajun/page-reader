import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
assert.equal(manifest.version, JSON.parse(readFileSync('package.json', 'utf8')).version);
assert.ok(readFileSync('src/popup.html', 'utf8').includes(`v${manifest.version}`));
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'clipboardWrite', 'storage']);
for (const field of ['host_permissions', 'optional_host_permissions', 'content_scripts', 'background', 'externally_connectable', 'web_accessible_resources']) assert.equal(manifest[field], undefined, `Unexpected manifest field: ${field}`);
assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
assert.ok(readFileSync(manifest.action.default_popup, 'utf8').includes('type="module"'));

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(item => item.isDirectory() ? walk(join(directory, item.name)) : [join(directory, item.name)]);
}
for (const file of walk('src')) {
  const source = readFileSync(file, 'utf8');
  if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', file]);
  // A deliberately narrow source guard for this small project, not a security
  // proof: prevent accidentally adding network, persistence or HTML execution.
  assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|WebSocket|eval)\s*\(|\bnew\s+Function\s*\(|document\.cookie|\b(?:localStorage|sessionStorage)\b|chrome\.(?:cookies|webRequest|debugger)|\.innerHTML\s*=/, `Unsafe API in ${file}`);
  if (file.replaceAll('\\', '/') !== 'src/settings.js') assert.doesNotMatch(source, /chrome(?:\.|\?\.)storage/, `Storage must stay in preferences module: ${file}`);
}
console.log('Manifest, JavaScript syntax and local-only source guards passed.');
