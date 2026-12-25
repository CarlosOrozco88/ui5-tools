import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { XMLParser } from 'fast-xml-parser';
import {
  ProjectTestResult,
  readResults,
  saveResults,
  TestPageResult,
  toMarkdown,
  totalsOf,
} from '../src/Tests/Results';
import { diffLayout } from '../src/Tests/Screenshots';
import { resolveViewport } from '../src/Tests/Viewports';
import { mock } from './support/vscode';
import { openWorkspace } from './support/workspace';

let ws: ReturnType<typeof openWorkspace>;

function page(oPage: Partial<TestPageResult>): TestPageResult {
  return { name: 'unit/unitTests', url: '', status: 'passed', duration: 10, tests: [], errors: [], ...oPage };
}
function project(sName: string, pages: TestPageResult[]): ProjectTestResult {
  const totals = totalsOf(pages);
  const status = totals.failed ? 'failed' : 'passed';
  return { project: sName, namespace: sName, folder: sName, finishedAt: 'now', duration: 1, status, totals, pages };
}
const PASSED = { module: 'm', name: 'ok', status: 'passed' as const, duration: 1, failures: [] };

describe('Test results', () => {
  beforeEach(() => {
    ws = openWorkspace();
  });
  afterEach(() => ws.close());

  it('a page that could not run counts as a failed test', () => {
    const aPages = [
      page({ tests: [PASSED, { ...PASSED, status: 'skipped' }] }),
      page({ errors: [{ message: 'timeout' }] }),
    ];
    assert.deepEqual(totalsOf(aPages), { tests: 3, passed: 1, failed: 1, skipped: 1 });
  });

  it('a run of some projects keeps the results of the others', async () => {
    await saveResults([project('a', [page({ tests: [PASSED] })])]);
    await saveResults([project('b', [])]);
    assert.deepEqual(Object.keys((await readResults()).projects), ['a', 'b']);
  });

  it('the summary has the failing assertions with their location, and the JUnit file is valid XML', async () => {
    const oFailure = {
      message: 'a < b & "c"',
      expected: '1',
      actual: '2',
      location: { file: `${ws.root}/app/a.ts`, line: 3, column: 7 },
    };
    const oResults = await saveResults([
      project('app', [page({ tests: [{ ...PASSED, name: 'fails', status: 'failed', failures: [oFailure] }] })]),
    ]);
    const sMarkdown = toMarkdown(oResults);
    assert.match(sMarkdown, /✗ app — 0\/1 passed, 1 failed/);
    assert.match(sMarkdown, /a < b & "c" \(app\/a\.ts:3:7\)/);
    assert.match(sMarkdown, /expected: 1 · actual: 2/);
    const oXml = new XMLParser({ ignoreAttributes: false, processEntities: true }).parse(
      ws.read('.ui5-tools/junit.xml')
    );
    assert.equal(oXml.testsuites.testsuite['@_failures'], '1');
    assert.equal(oXml.testsuites.testsuite.testcase.failure['@_message'], 'a < b & "c"');
  });

  it('viewports: presets, configured presets and sizes', () => {
    mock.settings['ui5-tools.test.viewports'] = { wide: { width: 1920, height: 1080 } };
    assert.equal(resolveViewport('wide').width, 1920);
    assert.equal(resolveViewport('phone').label, 'phone');
    assert.equal(resolveViewport({ width: 800, height: 600 }).label, '800x600');
    assert.throws(() => resolveViewport('watch'), /unknown viewport "watch"/);
    assert.throws(() => resolveViewport({ width: 0, height: 600 }), /invalid viewport/);
  });

  it('layout differences: removed, moved beyond the tolerance, style and added', () => {
    const node = (key: string, x: number, color = 'red') => ({
      key,
      path: key,
      box: [x, 0, 10, 10] as [number, number, number, number],
      style: { color },
    });
    const aDiff = diffLayout(
      [node('gone', 0), node('near', 0), node('far', 0), node('style', 0)],
      [node('near', 1), node('far', 5), node('style', 0, 'blue'), node('new', 0)],
      1
    );
    assert.deepEqual(aDiff, ['gone: removed', 'far: x 0 → 5', 'style: color red → blue', 'new: added (color: red)']);
  });
});
