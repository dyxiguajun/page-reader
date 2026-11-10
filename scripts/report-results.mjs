import { readFileSync, writeFileSync } from 'node:fs';
const report = JSON.parse(readFileSync('test-results/playwright.json', 'utf8'));
const tests = [];
function visit(suites) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) for (const test of spec.tests) {
      const result = test.results.at(-1);
      tests.push({ title: spec.title, status: result.status, durationMs: result.duration, annotations: test.annotations });
    }
    visit(suite.suites);
  }
}
visit(report.suites);
const version = JSON.parse(readFileSync('manifest.json', 'utf8')).version;
writeFileSync('test-results/browser-summary.json', JSON.stringify({ version, runAt: report.stats.startTime, total: tests.length, passed: tests.filter(test => test.status === 'passed').length, tests }, null, 2) + '\n');
console.log(`Saved compact browser results: ${tests.length} tests (no page bodies or original hrefs).`);
