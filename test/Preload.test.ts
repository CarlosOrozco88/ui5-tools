import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, it } from 'node:test';
import Preload, { selectPreloadFiles } from '../src/Project/BuildSteps/Preload';
import { getDebugFilePath, isDebugFilePath } from '../src/Project/BuildSteps/Minify';
import type Ui5Project from '../src/Project/Ui5Project';
import { mock } from './support/vscode';
import { openWorkspace } from './support/workspace';

const MODULE = `sap.ui.define(["sap/ui/core/UIComponent"], function (UIComponent) { return UIComponent.extend("my.app.X"); });`;
const FILES = {
  'Component.js': MODULE,
  'Component-dbg.js': MODULE,
  'controller/Main.controller.js': MODULE,
  'controller/Main-dbg.controller.js': MODULE,
  'view/Main.view.xml': '<mvc:View xmlns:mvc="sap.ui.core.mvc">\n  <Text/>\n</mvc:View>',
  'manifest.json': '{ "sap.app": { "id": "my.app" } }',
  'i18n/i18n.properties': 'title=App',
  'test/unit/a.js': MODULE,
};

let ws: ReturnType<typeof openWorkspace>;

async function build(sVersion: string, mFiles: Record<string, string> = FILES, isLibrary = false) {
  ws = openWorkspace(mFiles);
  mock.settings['ui5-tools.ui5Version'] = sVersion;
  const oProject = { isLibrary, namespace: 'my.app', isInExcludedFolder: (s: string) => s.startsWith('test/') };
  await Preload.build(oProject as unknown as Ui5Project, ws.root, ws.root);
}

/** Runs a preload as UI5 would, returning the modules it registers */
function run(sCode: string) {
  const oLoaded = { predefine: [] as string[], preload: {} as Record<string, string>, legacy: undefined as any };
  vm.runInNewContext(sCode, {
    sap: {
      ui: {
        predefine: (sName: string) => oLoaded.predefine.push(sName),
        require: { preload: (mModules: Record<string, string>) => Object.assign(oLoaded.preload, mModules) },
      },
    },
    jQuery: { sap: { registerPreloadedModules: (oData: any) => (oLoaded.legacy = oData) } },
  });
  return oLoaded;
}

describe('Preload', () => {
  afterEach(() => ws.close());

  it('UI5 1.54 or newer: modules as code, the rest as strings, without debug files or tests', async () => {
    await build('1.71.82');
    const { predefine, preload } = run(ws.read('Component-preload.js'));
    assert.deepEqual(predefine.sort(), ['my/app/Component', 'my/app/controller/Main.controller']);
    assert.deepEqual(Object.keys(preload).sort(), ['my/app/i18n/i18n.properties', 'my/app/view/Main.view.xml']);
  });

  it('UI5 older than 1.54: registerPreloadedModules', async () => {
    await build('1.52.10');
    const { legacy } = run(ws.read('Component-preload.js'));
    assert.equal(legacy.name, 'my/app/Component-preload');
    assert.deepEqual(Object.keys(legacy.modules).sort(), [
      'my/app/Component.js',
      'my/app/controller/Main.controller.js',
      'my/app/i18n/i18n.properties',
      'my/app/view/Main.view.xml',
    ]);
  });

  it('libraries older than 1.40: library-preload.json', async () => {
    await build('1.38.0', { 'library.js': MODULE }, true);
    const oPreload = JSON.parse(ws.read('library-preload.json'));
    assert.equal(oPreload.name, 'my.app.library-preload');
    assert.deepEqual(Object.keys(oPreload.modules), ['my/app/library.js']);
  });

  it('includes an invalid XML as text instead of failing', async () => {
    await build('1.71.82', { ...FILES, 'view/Empty.fragment.xml': '' });
    const { preload } = run(ws.read('Component-preload.js'));
    assert.equal(preload['my/app/view/Empty.fragment.xml'], '');
    assert.ok(preload['my/app/view/Main.view.xml']);
  });

  it('does nothing without a Component.js', async () => {
    await build('1.71.82', { 'manifest.json': '{}' });
    assert.ok(!ws.exists('Component-preload.js'));
  });

  it('is deleted by clean', async () => {
    await build('1.71.82');
    await Preload.clean({ isLibrary: false } as Ui5Project, ws.root);
    assert.ok(!ws.exists('Component-preload.js'));
    assert.ok(ws.exists(path.join('controller', 'Main.controller.js')));
  });
});

describe('Preload file names', () => {
  it('negated patterns win whatever their order', () => {
    const aFiles = ['a.js', 'test/b.js', 'c.css'];
    assert.deepEqual(selectPreloadFiles(aFiles, ['!test/**', '**/*.js']), ['a.js']);
  });

  it('-dbg goes before the UI5 file type', () => {
    for (const [sFile, sDebug] of [
      ['a/Main.controller.js', 'a/Main-dbg.controller.js'],
      ['Main.view.js', 'Main-dbg.view.js'],
      ['Component.js', 'Component-dbg.js'],
    ]) {
      assert.equal(getDebugFilePath(sFile), sDebug);
      assert.ok(isDebugFilePath(sDebug) && !isDebugFilePath(sFile));
    }
  });
});
