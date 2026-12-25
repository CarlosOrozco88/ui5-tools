import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import Finder from '../src/Project/Finder';
import { mock } from './support/vscode';
import { manifest, openWorkspace } from './support/workspace';

const COMPONENT = `sap.ui.define(["sap/ui/core/UIComponent"], function (UIComponent) {
  "use strict";
  var longVariableName = "my.app.Component";
  return UIComponent.extend(longVariableName, {});
});
`;
let ws: ReturnType<typeof openWorkspace>;

describe('Projects', () => {
  afterEach(() => ws.close());

  it('finds apps and libraries, not their dist folder, node_modules or other manifests', async () => {
    ws = openWorkspace({
      'app/webapp/manifest.json': manifest('my.app'),
      'app/dist/manifest.json': manifest('my.app'),
      'group/lib/src/manifest.json': manifest('my.lib', 'library'),
      'node_modules/x/webapp/manifest.json': manifest('x'),
      'pwa/webapp/manifest.json': '{"name":"not ui5"}',
      'broken/webapp/manifest.json': '{',
    });
    const aProjects = await Finder.getAllUI5ProjectsArray(true);
    assert.deepEqual(aProjects.map((p) => [p.serverPath, p.namespace, p.isLibrary]).sort(), [
      ['/app', 'my.app', false],
      ['/group/lib', 'my.lib', true],
    ]);
  });

  it('builds an app: minified and debug files, css and preload, without tests or mock data', async () => {
    ws = openWorkspace({
      'app/webapp/manifest.json': manifest('my.app'),
      'app/webapp/Component.js': COMPONENT,
      'app/webapp/controller/Main.controller.js': COMPONENT,
      'app/webapp/test/unit/a.js': COMPONENT,
      'app/webapp/localService/metadata.xml': '<a/>',
      'app/dist/old.js': '',
    });
    mock.settings['ui5-tools.ui5Version'] = '1.71.82';
    const [oProject] = await Finder.getAllUI5ProjectsArray(true);
    await oProject.build();
    for (const sFile of ['manifest.json', 'Component-dbg.js', 'controller/Main-dbg.controller.js']) {
      assert.ok(ws.exists(`app/dist/${sFile}`), sFile);
    }
    for (const sFile of ['old.js', 'test', 'localService']) {
      assert.ok(!ws.exists(`app/dist/${sFile}`), sFile);
    }
    assert.equal(ws.read('app/dist/Component-dbg.js'), COMPONENT);
    assert.ok(ws.read('app/dist/Component.js').length < COMPONENT.length);
    assert.match(
      ws.read('app/dist/Component-preload.js'),
      /sap\.ui\.predefine\("my\/app\/controller\/Main\.controller"/
    );
    assert.equal(ws.read('app/webapp/Component.js'), COMPONENT);
  });

  it('builds a TypeScript app: transpiled UI5 modules, without the sources in dist', async () => {
    ws = openWorkspace({
      'app/webapp/manifest.json': manifest('my.app'),
      'app/webapp/Component.ts': `import UIComponent from "sap/ui/core/UIComponent";
/** @namespace my.app */
export default class Component extends UIComponent {
  public init(): void {
    super.init();
  }
}
`,
      'app/webapp/types.d.ts': 'declare const x: number;',
    });
    mock.settings['ui5-tools.ui5Version'] = '1.71.82';
    const [oProject] = await Finder.getAllUI5ProjectsArray(true);
    await oProject.build();
    assert.match(ws.read('app/dist/Component-dbg.js'), /sap\.ui\.define\(\["sap\/ui\/core\/UIComponent"\]/);
    assert.match(ws.read('app/dist/Component-dbg.js'), /UIComponent\.extend\("my\.app\.Component"/);
    assert.match(ws.read('app/dist/Component-preload.js'), /sap\.ui\.predefine\("my\/app\/Component"/);
    assert.ok(!ws.exists('app/dist/Component.ts') && !ws.exists('app/dist/types.d.ts'));
  });
});
