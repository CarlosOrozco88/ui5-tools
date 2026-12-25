import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import AiIntegration, { addStopHook, claudeSection, SCRIPT_PATH, upsertSection } from '../src/Tests/AiIntegration';
import { mock } from './support/vscode';
import { openWorkspace } from './support/workspace';

const SETTINGS = '.claude/settings.json';
let ws: ReturnType<typeof openWorkspace>;

function open(mFiles: Record<string, string>, ...aKeys: string[]) {
  ws = openWorkspace(mFiles);
  mock.pick = (aItems) => aItems.filter((oItem) => aKeys.includes(oItem.key));
}

describe('Configure AI agents', () => {
  afterEach(() => ws.close());

  it('creates the script, the hook and the instructions', async () => {
    open({}, 'script', 'hook', 'docs');
    await AiIntegration.configure();
    assert.ok(ws.exists(SCRIPT_PATH));
    assert.match(JSON.parse(ws.read(SETTINGS)).hooks.Stop[0].hooks[0].command, /ui5-tests\.mjs/);
    assert.match(ws.read('CLAUDE.md'), /Stop hook/);
    assert.ok(!ws.exists('AGENTS.md'));
  });

  it('keeps the other settings and does not add the hook twice', async () => {
    open({ [SETTINGS]: '{"model":"opus","hooks":{"Stop":[{"hooks":[{"command":"mine"}]}]}}' }, 'hook');
    await AiIntegration.configure();
    await AiIntegration.configure();
    const oSettings = JSON.parse(ws.read(SETTINGS));
    assert.equal(oSettings.model, 'opus');
    assert.equal(oSettings.hooks.Stop.length, 2);
    assert.equal(oSettings.hooks.Stop[0].hooks[0].command, 'mine');
  });

  for (const [sCase, sContent] of [
    ['with comments', '{\n  // my settings\n  "model": "opus"\n}\n'],
    ['truncated', '{"model": "opus"'],
    ['that is not an object', 'null'],
    ['that is an array', '[]'],
  ]) {
    it(`does not touch a settings.json ${sCase}, and goes on with the rest`, async () => {
      open({ [SETTINGS]: sContent }, 'script', 'hook', 'docs');
      await AiIntegration.configure();
      assert.equal(ws.read(SETTINGS), sContent);
      assert.equal(mock.errors.length, 1);
      assert.ok(ws.exists(SCRIPT_PATH));
      assert.doesNotMatch(ws.read('CLAUDE.md'), /A Claude Code Stop hook runs/);
      assert.equal(mock.infos.length, 1);
      assert.doesNotMatch(mock.infos[0], /settings\.json/);
    });
  }

  it('does not say that everything is configured when the hook could not be added', async () => {
    open({ [SETTINGS]: '{' }, 'hook');
    await AiIntegration.configure();
    mock.infos = [];
    await AiIntegration.configure();
    assert.deepEqual(mock.infos, []);
  });
});

describe('AI agents files', () => {
  it('replaces only its own section', () => {
    const sFirst = upsertSection('# Mine\n', claudeSection(false));
    const sSecond = upsertSection(`${sFirst}\nAfter\n`, claudeSection(true));
    assert.ok(sSecond.startsWith('# Mine\n'));
    assert.ok(sSecond.endsWith('\nAfter\n'));
    assert.equal(sSecond.split('## UI5 tests').length, 2);
  });

  it('addStopHook tells whether it changed the settings', () => {
    const oSettings = {};
    assert.equal(addStopHook(oSettings), true);
    assert.equal(addStopHook(oSettings), false);
  });
});
