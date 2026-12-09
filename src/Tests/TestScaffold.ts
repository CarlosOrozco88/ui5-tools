import path from 'path';
import { RelativePattern, Uri, window, workspace } from 'vscode';

import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import ODataServices from '../OData/ODataServices';
import Config from '../Utils/ConfigVscode';
import Log from '../Utils/LogVscode';
import Utils from '../Utils/ExtensionVscode';
import { parseUi5Version } from '../Utils/Ui5';
import { SCREENSHOT_TYPES } from './Screenshots';

/**
 * "Add tests to project": QUnit/OPA5 tests with the UI5 Test Starter, served by ui5-tools at
 * `<project>/test-resources/<namespace path>/` (UI5 CLI convention).
 *
 * Lessons from the UI5 1.71 templates of SAP (@sap-ux/ui5-test-writer) that these files avoid:
 * - QUnit.config.autostart set inside an async module is too late (QUnit runs 0 tests): runTest.js of the Test
 *   Starter loads the test modules before starting QUnit.
 * - `ui5://` page URLs and `data-sap-ui-resource-roots` are not supported by the 1.71 Test Starter: plain
 *   `test-resources/...` pages and loader paths relative to the canonical page location are used instead.
 */

interface MockedService {
  name: string;
  /** service root URI */
  uri: string;
  /** UI5 module path of the folder with metadata.xml (and optional mockdata/) */
  modulePath: string;
}

interface ScaffoldContext {
  ui5Project: Ui5Project;
  typescript: boolean;
  namespace: string;
  nsPath: string;
  /** ../ from the canonical page folder (test-resources/<ns path>/) to the project root */
  up: string;
  loaderPaths: Record<string, string>;
  ui5: { [key: string]: Literal };
  services: MockedService[];
  rootView?: { viewName: string; id?: string; namespace: string; shortName: string };
  /** sap/ui/core/Lib (UI5 1.118+) instead of sap.ui.getCore().loadLibrary */
  libApi: boolean;
}

function log(sText: string) {
  return Log.general(`Tests: ${sText}`);
}

async function readText(fsPath: string) {
  try {
    return Buffer.from(await workspace.fs.readFile(Uri.file(fsPath))).toString();
  } catch (oError) {
    return undefined;
  }
}

async function exists(fsPath: string) {
  try {
    await workspace.fs.stat(Uri.file(fsPath));
    return true;
  } catch (oError) {
    return false;
  }
}

/**
 * URL of a project root in the ui5-tools server, absolute: libraries also build CSS/font URLs from their module
 * path, which relative paths would resolve against other bases
 */
function projectUrl(ui5Project: Ui5Project) {
  return ui5Project.serverPath.endsWith('/') ? ui5Project.serverPath : `${ui5Project.serverPath}/`;
}

/** Bootstrap settings of the project index.html (theme, theme roots, language...) reused by the test pages */
async function readIndexBootstrap(ui5Project: Ui5Project): Promise<Record<string, string>> {
  const sIndex = path.join(ui5Project.fsPathWorking, 'index.html');
  let sHtml: string;
  try {
    sHtml = Buffer.from(await workspace.fs.readFile(Uri.file(sIndex))).toString();
  } catch (oError) {
    return {};
  }
  const sBootstrap = sHtml.match(/<script[^>]*sap-ui-bootstrap[^>]*>/s)?.[0] ?? '';
  const mSettings: Record<string, string> = {};
  const mMap: Record<string, string> = {
    'data-sap-ui-theme': 'theme',
    'data-sap-ui-language': 'language',
    'data-sap-ui-compatversion': 'compatVersion',
    'data-sap-ui-bindingsyntax': 'bindingSyntax',
    'data-sap-ui-theme-roots': 'themeRoots',
  };
  for (const aMatch of sBootstrap.matchAll(/(data-sap-ui-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const sKey = mMap[aMatch[1].toLowerCase()];
    if (sKey) {
      mSettings[sKey] = (aMatch[2] ?? aMatch[3]).replace(/\s+/g, ' ').trim();
    }
  }
  return mSettings;
}

async function usesTypescript(ui5Project: Ui5Project) {
  const aTs = await workspace.findFiles(new RelativePattern(ui5Project.fsPathWorking, '**/*.ts'), '**/*.d.ts', 1);
  return aTs.length > 0;
}

/** OData services configured (phase "OData > Add services") in any project, with their metadata module path */
async function getConfiguredServices(): Promise<Array<MockedService & { owner: Ui5Project }>> {
  const aServices: Array<MockedService & { owner: Ui5Project }> = [];
  for (const oOwner of await Finder.getAllUI5ProjectsArray()) {
    const odata = await ODataServices.getConfiguration(oOwner);
    for (const oService of odata?.services ?? []) {
      const { metadataFsPath } = ODataServices.getServiceFiles(oOwner, odata as NonNullable<typeof odata>, oService);
      const sRelative = path.relative(oOwner.fsPathWorking, path.dirname(metadataFsPath));
      if (sRelative.startsWith('..') || path.isAbsolute(sRelative)) {
        // metadata outside the served folder: not reachable by the mock server
        continue;
      }
      aServices.push({
        name: oService.name,
        uri: oService.uri.endsWith('/') ? oService.uri : `${oService.uri}/`,
        modulePath: `${oOwner.namespace.split('.').join('/')}/${sRelative.split(path.sep).join('/')}`,
        owner: oOwner,
      });
    }
  }
  return aServices;
}

function quote(sValue: string) {
  return `'${sValue.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

type Literal = string | string[] | { [key: string]: Literal };

/** JavaScript literal with single quotes (prettier style of most UI5 projects) */
function toLiteral(vValue: Literal, sIndent: string): string {
  if (typeof vValue === 'string') {
    return quote(vValue);
  }
  if (Array.isArray(vValue)) {
    return `[${vValue.map((v) => quote(v)).join(', ')}]`;
  }
  const aEntries = Object.entries(vValue).map(
    ([sKey, v]) => `${sIndent}  ${quote(sKey)}: ${toLiteral(v, sIndent + '  ')}`
  );
  return aEntries.length ? `{\n${aEntries.join(',\n')}\n${sIndent}}` : '{}';
}

const TestScaffold = {
  async addTests(oResource?: Uri) {
    const ui5Project = await ODataServices.pickProject(oResource);
    if (!ui5Project) {
      return;
    }
    const oContext = await TestScaffold.getContext(ui5Project);
    if (!oContext) {
      return;
    }
    const mFiles = TestScaffold.getFiles(oContext);
    const aCreated: string[] = [];
    const aSkipped: string[] = [];
    for (const [sRelative, sContent] of Object.entries(mFiles)) {
      const sFsPath = path.join(ui5Project.fsPathWorking, 'test', sRelative);
      if (await exists(sFsPath)) {
        // generated types are kept up to date (unless edited: no longer starting with the generated header)
        const sCurrent = sRelative === 'ui5-tools.d.ts' ? await readText(sFsPath) : undefined;
        if (sCurrent !== undefined && sCurrent.startsWith('// Generated by ui5-tools') && sCurrent !== sContent) {
          await workspace.fs.writeFile(Uri.file(sFsPath), Buffer.from(sContent));
          aCreated.push(`${sRelative} (updated)`);
        } else {
          aSkipped.push(sRelative);
        }
        continue;
      }
      await workspace.fs.createDirectory(Uri.file(path.dirname(sFsPath)));
      await workspace.fs.writeFile(Uri.file(sFsPath), Buffer.from(sContent));
      aCreated.push(sRelative);
    }
    log(
      `${ui5Project.folderName}: created ${aCreated.join(', ') || 'nothing'}${aSkipped.length ? `; kept existing ${aSkipped.join(', ')}` : ''}`
    );

    const aWarnings: string[] = [];
    if (oContext.typescript && !(await TestScaffold.hasPackage('@types/qunit'))) {
      aWarnings.push('install the QUnit types for TypeScript: npm install --save-dev @types/qunit');
    }
    const sPathsWarning = oContext.typescript ? await TestScaffold.checkTsconfigPaths(ui5Project) : undefined;
    if (sPathsWarning) {
      aWarnings.push(sPathsWarning);
    }
    const sUrl = await ui5Project.getTestSuiteUrl();
    const sMessage = `ui5-tools: tests added to ${ui5Project.folderName} (${aCreated.length} files${
      aSkipped.length ? `, ${aSkipped.length} existing kept` : ''
    }). Run them with the server started at ${sUrl}${aWarnings.length ? `. Note: ${aWarnings.join('; ')}` : ''}`;
    window.showInformationMessage(sMessage);
    if (aCreated.length) {
      const oFirst = path.join(ui5Project.fsPathWorking, 'test', aCreated.find((f) => /unit\//.test(f)) ?? aCreated[0]);
      await window.showTextDocument(Uri.file(oFirst), { preview: false });
    }
  },

  /**
   * TypeScript tests import the project modules by namespace: the tsconfig.json paths must map it to the working
   * folder. Returns a warning when the mapping is missing or points elsewhere.
   */
  async checkTsconfigPaths(ui5Project: Ui5Project): Promise<string | undefined> {
    const nsPath = ui5Project.namespace.split('.').join('/');
    for (const sFolder of [ui5Project.fsPathBase, Utils.getWorkspaceRootPath()]) {
      const sTsconfig = path.join(sFolder, 'tsconfig.json');
      let oTsconfig: any;
      try {
        const sJsonc = Buffer.from(await workspace.fs.readFile(Uri.file(sTsconfig))).toString();
        oTsconfig = JSON.parse(
          sJsonc
            .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, sString) => sString || '')
            .replace(/,(\s*[}\]])/g, '$1')
        );
      } catch (oError) {
        continue;
      }
      const mPaths: Record<string, string[]> = oTsconfig?.compilerOptions?.paths ?? {};
      const sBaseUrl = path.join(sFolder, oTsconfig?.compilerOptions?.baseUrl ?? '.');
      const aTargets = mPaths[`${nsPath}/*`];
      const sExpected = path.relative(sBaseUrl, ui5Project.fsPathWorking).split(path.sep).join('/');
      const bMapped = aTargets?.some(
        (t) => path.resolve(sBaseUrl, t.replace(/\/\*$/, '')) === path.resolve(ui5Project.fsPathWorking)
      );
      if (bMapped || (!aTargets && !Object.keys(mPaths).length)) {
        return undefined;
      }
      return `${path.relative(Utils.getWorkspaceRootPath(), sTsconfig) || 'tsconfig.json'} should map "${nsPath}/*": ["./${sExpected}/*"]${
        aTargets ? ` (it maps ${JSON.stringify(aTargets)})` : ''
      }`;
    }
    return undefined;
  },

  async hasPackage(sPackage: string) {
    return exists(path.join(Utils.getWorkspaceRootPath(), 'node_modules', ...sPackage.split('/'), 'package.json'));
  },

  async getContext(ui5Project: Ui5Project): Promise<ScaffoldContext | undefined> {
    const namespace = ui5Project.namespace;
    const nsPath = namespace.split('.').join('/');
    const up = '../'.repeat(nsPath.split('/').length + 1);
    const typescript = await usesTypescript(ui5Project);

    // own namespace and the workspace projects it depends on (manifest libs/components)
    const loaderPaths: Record<string, string> = { [nsPath]: projectUrl(ui5Project) };
    const oUi5 = ui5Project.manifest?.['sap.ui5'] ?? {};
    const aDependencies = [
      ...Object.keys(oUi5.dependencies?.libs ?? {}),
      ...Object.keys(oUi5.dependencies?.components ?? {}),
    ];
    const ui5Projects = await Finder.getAllUI5ProjectsArray();
    for (const sDependency of aDependencies) {
      const oDependency = ui5Projects.find((p) => p.namespace === sDependency);
      if (oDependency && oDependency !== ui5Project) {
        loaderPaths[oDependency.namespace.split('.').join('/')] = projectUrl(oDependency);
      }
    }

    // services to simulate
    const aConfigured = await getConfiguredServices();
    let services: MockedService[] = [];
    if (aConfigured.length && !ui5Project.isLibrary) {
      const aPicked = await window.showQuickPick(
        aConfigured.map((s) => ({
          label: s.name,
          description: s.uri,
          detail: `metadata of ${s.owner.folderName}`,
          picked: s.owner === ui5Project,
          service: s,
        })),
        {
          title: 'ui5-tools > Tests > OData services simulated by the mock server',
          placeHolder: 'Select the services used by the project (none: no mock server)',
          canPickMany: true,
          ignoreFocusOut: true,
        }
      );
      if (!aPicked) {
        return undefined;
      }
      services = aPicked.map((p) => p.service);
      for (const oService of aPicked.map((p) => p.service)) {
        const sOwnerPath = oService.owner.namespace.split('.').join('/');
        loaderPaths[sOwnerPath] = loaderPaths[sOwnerPath] ?? projectUrl(oService.owner);
      }
    }

    const { major, minor } = parseUi5Version(String(Config.general('ui5Version') ?? ''));
    const mIndex = await readIndexBootstrap(ui5Project);
    const ui5: ScaffoldContext['ui5'] = {
      theme: mIndex.theme ?? (major > 1 || minor >= 102 ? 'sap_horizon' : 'sap_fiori_3'),
      language: mIndex.language ?? 'EN',
    };
    if (mIndex.themeRoots) {
      try {
        ui5.themeRoots = JSON.parse(mIndex.themeRoots);
      } catch (oError) {
        // not JSON: ignored
      }
    }
    for (const sKey of ['compatVersion', 'bindingSyntax']) {
      if (mIndex[sKey]) {
        ui5[sKey] = mIndex[sKey];
      }
    }
    // libraries loaded before the tests: the manifest ones and the library of the router class (e.g. sap.f), which
    // apps sometimes get from their shell instead of the manifest
    const sRouterClass: string | undefined = oUi5.routing?.config?.routerClass;
    const aLibs = Object.keys(oUi5.dependencies?.libs ?? {});
    const sRouterLib = sRouterClass?.split('.').slice(0, 2).join('.');
    if (sRouterLib && sRouterLib !== 'sap.m' && sRouterClass?.startsWith('sap.') && !aLibs.includes(sRouterLib)) {
      aLibs.push(sRouterLib);
    }
    if (aLibs.length) {
      ui5.libs = aLibs;
    }

    let rootView: ScaffoldContext['rootView'];
    const vRootView = oUi5.rootView;
    const sViewName = typeof vRootView === 'string' ? vRootView : vRootView?.viewName;
    if (sViewName) {
      const iDot = sViewName.lastIndexOf('.');
      rootView = {
        viewName: sViewName,
        id: typeof vRootView === 'object' ? vRootView.id : undefined,
        namespace: sViewName.slice(0, iDot + 1),
        shortName: sViewName.slice(iDot + 1),
      };
    }
    const libApi = major > 1 || minor >= 118;
    return { ui5Project, typescript, namespace, nsPath, up, loaderPaths, ui5, services, rootView, libApi };
  },

  /** Files of the test folder, by path relative to it */
  getFiles(oContext: ScaffoldContext): Record<string, string> {
    const { ui5Project, typescript, namespace, nsPath, up, loaderPaths, ui5, services, rootView, libApi } = oContext;
    const ext = typescript ? 'ts' : 'js';
    const bApp = !ui5Project.isLibrary;
    const mFiles: Record<string, string> = {};

    mFiles['testsuite.qunit.html'] = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>QUnit test suite for ${namespace}</title>
    <!-- open it at ${ui5Project.serverPath.replace(/\/$/, '')}/test-resources/${nsPath}/testsuite.qunit.html (ui5-tools server) -->
    <script
      src="${up}resources/sap/ui/test/starter/createSuite.js"
      data-sap-ui-testsuite="test-resources/${nsPath}/testsuite.qunit"
    ></script>
  </head>
  <body></body>
</html>
`;
    mFiles['Test.qunit.html'] = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>QUnit test page for ${namespace}</title>
    <script src="${up}resources/sap/ui/test/starter/runTest.js"></script>
  </head>
  <body></body>
</html>
`;

    const sTests = bApp
      ? `    'unit/unitTests': {
      title: 'Unit tests for ${namespace}'
    },
    'integration/opaTests': {
      title: 'Integration tests for ${namespace}'
    }`
      : `    'unit/unitTests': {
      title: 'Unit tests for ${namespace}'
    }`;
    const sSuiteConfig = `{
  name: 'QUnit test suite for ${namespace}',
  defaults: {
    page: 'test-resources/${nsPath}/Test.qunit.html?testsuite={suite}&test={name}',
    qunit: {
      version: 2
    },
    sinon: {
      version: 1
    },
    ui5: ${toLiteral(ui5, '    ')},
    loader: {
      paths: ${toLiteral(loaderPaths, '      ')}
    }
  },
  tests: {
${sTests}
  }
}`;
    mFiles[`testsuite.qunit.${ext}`] = typescript
      ? `export default ${sSuiteConfig};\n`
      : `sap.ui.define(function () {\n  'use strict';\n\n  return ${sSuiteConfig.split('\n').join('\n  ')};\n});\n`;

    // mock server
    const sServices = services.length
      ? services.map((s) => `  { rootUri: ${quote(s.uri)}, metadata: ${quote(s.modulePath)} }`).join(',\n')
      : `  // { rootUri: '/sap/opu/odata/sap/ZMY_SRV/', metadata: '<namespace path>/localService/ZMY_SRV' }`;
    const sMockServerDoc = `/**
 * OData services simulated in the tests with the UI5 MockServer, from the metadata.xml downloaded by
 * "UI5 Tools: OData > Update metadata and types". Data is generated from the metadata unless
 * <metadata folder>/mockdata/<EntitySet>.json exists (the MockServer looks for those files first: 404s for the
 * missing ones are expected).
 */`;
    if (bApp) {
      mFiles[`mockServer.${ext}`] = typescript
        ? `import MockServer from 'sap/ui/core/util/MockServer';

${sMockServerDoc}
const services: Array<{ rootUri: string; metadata: string }> = [
${sServices}
];

const mockServers: MockServer[] = [];

/** The MockServer only logs a missing metadata.xml: fail with a clear message instead */
function assertMetadata(url: string) {
  const request = new XMLHttpRequest();
  request.open('HEAD', url, false);
  request.send();
  if (request.status !== 200) {
    throw new Error(\`Mock server: \${url} not found (\${request.status}). Run "UI5 Tools: OData > Update metadata and types"\`);
  }
}

export default {
  /** Starts the mock servers (once) */
  init(): void {
    if (mockServers.length) {
      return;
    }
    MockServer.config({ autoRespond: true, autoRespondAfter: 0 });
    for (const service of services) {
      const folder = sap.ui.require.toUrl(service.metadata);
      assertMetadata(folder + '/metadata.xml');
      const mockServer = new MockServer({ rootUri: service.rootUri });
      mockServer.simulate(folder + '/metadata.xml', {
        sMockdataBaseUrl: folder + '/mockdata',
        bGenerateMissingMockData: true
      });
      mockServer.start();
      mockServers.push(mockServer);
    }
  },

  stop(): void {
    mockServers.splice(0).forEach((mockServer) => mockServer.stop());
  }
};
`
        : `sap.ui.define(['sap/ui/core/util/MockServer'], function (MockServer) {
  'use strict';

  ${sMockServerDoc.split('\n').join('\n  ')}
  var services = [
  ${sServices.split('\n').join('\n  ')}
  ];

  var mockServers = [];

  /** The MockServer only logs a missing metadata.xml: fail with a clear message instead */
  function assertMetadata(url) {
    var request = new XMLHttpRequest();
    request.open('HEAD', url, false);
    request.send();
    if (request.status !== 200) {
      throw new Error('Mock server: ' + url + ' not found (' + request.status + '). Run "UI5 Tools: OData > Update metadata and types"');
    }
  }

  return {
    /** Starts the mock servers (once) */
    init: function () {
      if (mockServers.length) {
        return;
      }
      MockServer.config({ autoRespond: true, autoRespondAfter: 0 });
      services.forEach(function (service) {
        var folder = sap.ui.require.toUrl(service.metadata);
        assertMetadata(folder + '/metadata.xml');
        var mockServer = new MockServer({ rootUri: service.rootUri });
        mockServer.simulate(folder + '/metadata.xml', {
          sMockdataBaseUrl: folder + '/mockdata',
          bGenerateMissingMockData: true
        });
        mockServer.start();
        mockServers.push(mockServer);
      });
    },

    stop: function () {
      mockServers.splice(0).forEach(function (mockServer) {
        mockServer.stop();
      });
    }
  };
});
`;
    }

    // unit tests
    const sUnitModule = bApp ? 'Component' : 'library';
    mFiles[`unit/unitTests.qunit.${ext}`] = typescript
      ? `// every unit test module of the project
import './${sUnitModule}';
`
      : `sap.ui.define(['./${sUnitModule}'], function () {
  'use strict';
  // every unit test module of the project
});
`;
    if (bApp) {
      mFiles[`unit/Component.${ext}`] = typescript
        ? `import Component from '${nsPath}/Component';

QUnit.module('Component');

QUnit.test('The component class can be loaded', function (assert) {
  assert.ok(Component, 'Component of ${namespace}');
});
`
        : `sap.ui.define(['${nsPath}/Component'], function (Component) {
  'use strict';

  QUnit.module('Component');

  QUnit.test('The component class can be loaded', function (assert) {
    assert.ok(Component, 'Component of ${namespace}');
  });
});
`;
    } else {
      const sLoad = libApi
        ? `Lib.load({ name: '${namespace}' })`
        : `sap.ui.getCore().loadLibrary('${namespace}', { async: true })`;
      mFiles[`unit/library.${ext}`] = typescript
        ? `${libApi ? "import Lib from 'sap/ui/core/Lib';\n\n" : ''}QUnit.module('Library');

QUnit.test('The library can be loaded', async function (assert) {
  await ${sLoad};
  assert.ok(sap.ui.getCore().getLoadedLibraries()['${namespace}'], 'library ${namespace}');
});
`
        : `sap.ui.define([${libApi ? "'sap/ui/core/Lib'" : ''}], function (${libApi ? 'Lib' : ''}) {
  'use strict';

  QUnit.module('Library');

  QUnit.test('The library can be loaded', function (assert) {
    return ${sLoad}.then(function () {
      assert.ok(sap.ui.getCore().getLoadedLibraries()['${namespace}'], 'library ${namespace}');
    });
  });
});
`;
    }

    // integration tests (OPA5)
    if (bApp) {
      const sViewNamespace = rootView?.namespace ?? `${namespace}.view.`;
      const sViewName = rootView?.shortName ?? 'App';
      mFiles[`integration/opaTests.qunit.${ext}`] = typescript
        ? `// every journey of the project
import './AppJourney';
`
        : `sap.ui.define(['./AppJourney'], function () {
  'use strict';
  // every journey of the project
});
`;
      mFiles[`integration/AppJourney.${ext}`] = typescript
        ? `import opaTest from 'sap/ui/test/opaQunit';
import Opa5 from 'sap/ui/test/Opa5';
import mockServer from '../mockServer';
import AppPage from './pages/AppPage';

const onTheAppPage = new AppPage();

QUnit.module('App journey');

Opa5.extendConfig({
  viewNamespace: '${sViewNamespace}',
  autoWait: true
});

opaTest('Should start the app', function () {
  // OData services answered by the mock server (see ../mockServer)
  mockServer.init();
  void onTheAppPage.iStartMyUIComponent({ componentConfig: { name: '${namespace}' } });

  onTheAppPage.iShouldSeeTheApp();

  void onTheAppPage.iTeardownMyApp();
});
`
        : `sap.ui.define(['sap/ui/test/opaQunit', 'sap/ui/test/Opa5', '../mockServer', './pages/AppPage'], function (
  opaTest,
  Opa5,
  mockServer,
  AppPage
) {
  'use strict';

  var onTheAppPage = new AppPage();

  QUnit.module('App journey');

  Opa5.extendConfig({
    viewNamespace: '${sViewNamespace}',
    autoWait: true
  });

  opaTest('Should start the app', function () {
    // OData services answered by the mock server (see ../mockServer)
    mockServer.init();
    onTheAppPage.iStartMyUIComponent({ componentConfig: { name: '${namespace}' } });

    onTheAppPage.iShouldSeeTheApp();

    onTheAppPage.iTeardownMyApp();
  });
});
`;
      mFiles[`integration/pages/AppPage.${ext}`] = typescript
        ? `import Opa5 from 'sap/ui/test/Opa5';

/** Page object of the root view */
export default class AppPage extends Opa5 {
  iShouldSeeTheApp() {
    return this.waitFor({
      viewName: '${sViewName}',
      success: () => Opa5.assert.ok(true, 'The ${sViewName} view is displayed'),
      errorMessage: 'Did not find the ${sViewName} view'
    });
  }
}
`
        : `sap.ui.define(['sap/ui/test/Opa5'], function (Opa5) {
  'use strict';

  /** Page object of the root view */
  return Opa5.extend('${namespace}.test.integration.pages.AppPage', {
    iShouldSeeTheApp: function () {
      return this.waitFor({
        viewName: '${sViewName}',
        success: function () {
          Opa5.assert.ok(true, 'The ${sViewName} view is displayed');
        },
        errorMessage: 'Did not find the ${sViewName} view'
      });
    }
  });
});
`;
    }
    if (typescript) {
      // assert.screenshot (visual regression)
      mFiles['ui5-tools.d.ts'] = SCREENSHOT_TYPES;
    }
    return mFiles;
  },
};
export default TestScaffold;
