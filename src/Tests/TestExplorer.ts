import path from 'path';
import {
  CancellationToken,
  CancellationTokenSource,
  debug,
  DebugSession,
  FileCoverage,
  StatementCoverage,
  TestCoverageCount,
  Location,
  Position,
  Range,
  TestController,
  TestItem,
  TestMessage,
  TestRun,
  TestRunProfileKind,
  TestRunRequest,
  Uri,
  tests,
  workspace,
} from 'vscode';

import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import Log from '../Utils/LogVscode';
import Utils from '../Utils/ExtensionVscode';
import { Level } from '../Types/Types';
import TestRunner, { SuiteTest } from './TestRunner';
import { AssertionFailure, TestPageResult, totalsOf } from './Results';

/**
 * VS Code Testing panel: project > test page of the suite > QUnit module > test, discovered statically (no browser)
 * and completed with the real results. Runs go through TestRunner (headless browser); a module or test runs alone
 * with the QUnit moduleId/testId URL parameters.
 */

type ItemKind = 'project' | 'page' | 'module' | 'test';

interface ItemData {
  kind: ItemKind;
  project: string;
  page?: string;
  module?: string;
  test?: string;
}

interface StaticTest {
  module: string;
  name: string;
  file: string;
  line: number;
}

let controller: TestController | undefined;
const DEBUG_SESSION_NAME = 'UI5 tests (ui5-tools)';
let debugSession: DebugSession | undefined;
/** line details of the coverage shown in the panel */
const coverageDetails: WeakMap<FileCoverage, StatementCoverage[]> = new WeakMap();
const itemData: WeakMap<TestItem, ItemData> = new WeakMap();
/** continuous runs: project folder name -> requests */
const continuous: Map<string, { request: TestRunRequest; token: CancellationToken }[]> = new Map();
const continuousTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
const discoverTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();

/** QUnit 2 hash of a module/test (moduleId: generateHash(module) -> testName "undefined") */
export function qunitHash(sModule: string, sTestName?: string) {
  const sValue = `${sModule}\x1C${sTestName}`;
  let iHash = 0;
  for (let i = 0; i < sValue.length; i++) {
    iHash = (iHash << 5) - iHash + sValue.charCodeAt(i);
    iHash |= 0;
  }
  let sHex = (0x100000000 + iHash).toString(16);
  if (sHex.length < 8) {
    sHex = `0000000${sHex}`;
  }
  return sHex.slice(-8);
}

async function readText(fsPath: string) {
  try {
    return Buffer.from(await workspace.fs.readFile(Uri.file(fsPath))).toString();
  } catch (oError) {
    return undefined;
  }
}

async function existingModuleFile(fsBase: string) {
  for (const sExt of ['.ts', '.js']) {
    if ((await readText(fsBase + sExt)) !== undefined) {
      return fsBase + sExt;
    }
  }
  return undefined;
}

/** Module ids imported by a test module (ESM imports, dynamic imports and sap.ui.define dependencies) */
function importedModules(sCode: string): string[] {
  const aIds = new Set<string>();
  for (const aMatch of sCode.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
    aIds.add(aMatch[1]);
  }
  for (const aMatch of sCode.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    aIds.add(aMatch[1]);
  }
  const aDefine = sCode.match(/sap\.ui\.define\(\s*\[([^\]]*)\]/);
  if (aDefine) {
    for (const aMatch of aDefine[1].matchAll(/['"]([^'"]+)['"]/g)) {
      aIds.add(aMatch[1]);
    }
  }
  return [...aIds];
}

function unquote(sQuote: string, sValue: string) {
  return sQuote === '`' && sValue.includes('${') ? undefined : sValue.replace(/\\(.)/g, '$1');
}

const TestExplorer = {
  init(subscriptions: { dispose(): unknown }[]) {
    controller = tests.createTestController('ui5-tools', 'UI5 tests');
    TestRunner.onExternalRun = (aResults) => TestExplorer.reportExternal(aResults);
    subscriptions.push(controller);
    controller.resolveHandler = async (oItem) => {
      if (!oItem) {
        await TestExplorer.discoverAll();
      }
    };
    controller.refreshHandler = () => TestExplorer.discoverAll();
    const oRunProfile = controller.createRunProfile(
      'Run',
      TestRunProfileKind.Run,
      (request, token) => TestExplorer.runHandler(request, token),
      true,
      undefined,
      true
    );
    subscriptions.push(oRunProfile);

    // assert.screenshot: the baselines that differ are replaced (a person accepts the visual change)
    const oUpdateProfile = controller.createRunProfile(
      'Run and update screenshots',
      TestRunProfileKind.Run,
      (request, token) => TestExplorer.runHandler(request, token, { updateScreenshots: true }),
      false
    );
    subscriptions.push(oUpdateProfile);

    const oCoverageProfile = controller.createRunProfile(
      'Run with coverage',
      TestRunProfileKind.Coverage,
      (request, token) => TestExplorer.runHandler(request, token, { coverage: true }),
      true
    );
    oCoverageProfile.loadDetailedCoverage = async (_run, oFileCoverage) => coverageDetails.get(oFileCoverage) ?? [];
    subscriptions.push(oCoverageProfile);

    const oDebugProfile = controller.createRunProfile(
      'Debug',
      TestRunProfileKind.Debug,
      (request, token) => TestExplorer.runHandler(request, token, { debug: true }),
      true
    );
    subscriptions.push(oDebugProfile);

    // debug runs: VS Code debugger (js-debug) attached to the visible browser of the run
    TestRunner.onDebugBrowser = async (port: number, origin: string) => {
      const sRoot = Utils.getWorkspaceRootPath();
      const pStarted = new Promise<DebugSession | undefined>((resolve) => {
        const oListener = debug.onDidStartDebugSession((oSession) => {
          if (oSession.configuration.name === DEBUG_SESSION_NAME) {
            oListener.dispose();
            resolve(oSession);
          }
        });
        setTimeout(() => {
          oListener.dispose();
          resolve(undefined);
        }, 30000);
      });
      const bStarted = await debug.startDebugging(workspace.workspaceFolders?.[0], {
        type: 'chrome',
        request: 'attach',
        name: DEBUG_SESSION_NAME,
        port,
        webRoot: sRoot,
        // the transpiled TypeScript maps to absolute file URIs: no path mapping needed
        urlFilter: `${origin}/*`,
        targetSelection: 'automatic',
      });
      debugSession = bStarted ? await pStarted : undefined;
      if (!bStarted) {
        Log.general('Tests: the VS Code debugger could not attach to the browser', Level.WARNING);
      }
    };
    TestRunner.onDebugEnd = () => {
      if (debugSession) {
        debug.stopDebugging(debugSession);
        debugSession = undefined;
      }
    };
  },

  getController() {
    return controller;
  },

  /** Results of a run started outside the panel (command, status bar, API): shown in the panel too */
  async reportExternal(aResults: { project: string; pages: TestPageResult[] }[]) {
    if (!controller || !aResults.length) {
      return;
    }
    const oRun = controller.createTestRun(new TestRunRequest(), 'ui5-tools', false);
    try {
      for (const oResult of aResults) {
        const ui5Project = (await Finder.getAllUI5ProjectsArray()).find((p) => p.folderName === oResult.project);
        if (!ui5Project) {
          continue;
        }
        if (!controller.items.get(`project:${oResult.project}`)) {
          await TestExplorer.discoverProject(ui5Project);
        }
        const oProjectItem = controller.items.get(`project:${oResult.project}`);
        if (oProjectItem) {
          oResult.pages.forEach((oPage) => TestExplorer.reportPage(oRun, ui5Project, oProjectItem, oPage, true));
        }
      }
    } finally {
      oRun.end();
    }
  },

  async discoverAll() {
    if (!controller) {
      return;
    }
    const aProjects = await TestRunner.getTestProjects();
    const aIds = new Set(aProjects.map((p) => `project:${p.folderName}`));
    controller.items.forEach((oItem) => !aIds.has(oItem.id) && controller?.items.delete(oItem.id));
    for (const ui5Project of aProjects) {
      await TestExplorer.discoverProject(ui5Project);
    }
    TestRunner.invalidateStatusBar();
  },

  /** Project item with its pages, modules and tests (static discovery) */
  async discoverProject(ui5Project: Ui5Project) {
    if (!controller) {
      return;
    }
    const oController = controller;
    let aSuite: SuiteTest[];
    try {
      aSuite = await TestRunner.readSuite(ui5Project);
    } catch (oError: any) {
      Log.general(`Tests: cannot read the test suite of ${ui5Project.folderName}: ${oError.message}`, Level.ERROR);
      return;
    }
    if (!aSuite.length) {
      oController.items.delete(`project:${ui5Project.folderName}`);
      return;
    }
    const oProjectItem = TestExplorer.getOrCreate(
      oController.items,
      `project:${ui5Project.folderName}`,
      ui5Project.folderName,
      Uri.file(ui5Project.fsPathBase),
      { kind: 'project', project: ui5Project.folderName }
    );
    oProjectItem.description = ui5Project.namespace;
    const sTestFolder = path.join(ui5Project.fsPathWorking, 'test');
    const aPageIds = new Set<string>();
    for (const oSuiteTest of aSuite) {
      // pages of several devices share the test module
      const sPageFile = await existingModuleFile(path.join(sTestFolder, `${oSuiteTest.suiteName}.qunit`));
      const sPageId = `page:${ui5Project.folderName}:${oSuiteTest.name}`;
      aPageIds.add(sPageId);
      const oPageItem = TestExplorer.getOrCreate(
        oProjectItem.children,
        sPageId,
        oSuiteTest.title ?? oSuiteTest.name,
        sPageFile ? Uri.file(sPageFile) : undefined,
        { kind: 'page', project: ui5Project.folderName, page: oSuiteTest.name }
      );
      oPageItem.description = oSuiteTest.title ? oSuiteTest.name : undefined;
      if (sPageFile) {
        oPageItem.range = new Range(0, 0, 0, 0);
        const aStatic = await TestExplorer.collectTests(ui5Project, sPageFile);
        TestExplorer.setTests(oPageItem, ui5Project.folderName, oSuiteTest.name, aStatic, true);
      }
    }
    oProjectItem.children.forEach((oItem) => !aPageIds.has(oItem.id) && oProjectItem.children.delete(oItem.id));
  },

  /** QUnit.module/test and opaTest of a test module and the test modules it imports */
  async collectTests(ui5Project: Ui5Project, sEntryFile: string): Promise<StaticTest[]> {
    const sTestFolder = path.join(ui5Project.fsPathWorking, 'test');
    const nsPath = ui5Project.namespace.split('.').join('/');
    const aVisited = new Set<string>();
    const aTests: StaticTest[] = [];
    const visit = async (sFile: string) => {
      if (aVisited.has(sFile) || aVisited.size > 200) {
        return;
      }
      aVisited.add(sFile);
      const sCode = await readText(sFile);
      if (sCode === undefined) {
        return;
      }
      let sModule = '';
      const oRegex =
        /\b(QUnit\.module|QUnit\.test|QUnit\.skip|QUnit\.todo|QUnit\.only|opaTest|opaSkip|opaTodo)\s*\(\s*(['"`])((?:\\.|(?!\2)[\s\S])*?)\2/g;
      for (const aMatch of sCode.matchAll(oRegex)) {
        const sName = unquote(aMatch[2], aMatch[3]);
        if (sName === undefined) {
          continue;
        }
        if (aMatch[1] === 'QUnit.module') {
          sModule = sName;
        } else {
          const iLine = sCode.slice(0, aMatch.index).split('\n').length - 1;
          aTests.push({ module: sModule, name: sName, file: sFile, line: iLine });
        }
      }
      for (const sId of importedModules(sCode)) {
        let sBase: string | undefined;
        if (sId.startsWith('.')) {
          sBase = path.resolve(path.dirname(sFile), sId);
        } else if (sId.startsWith(`test-resources/${nsPath}/`)) {
          sBase = path.join(sTestFolder, sId.slice(`test-resources/${nsPath}/`.length));
        } else if (sId.startsWith(`${nsPath}/test/`)) {
          sBase = path.join(sTestFolder, sId.slice(`${nsPath}/test/`.length));
        }
        if (sBase && sBase.startsWith(sTestFolder)) {
          const sFound = (await existingModuleFile(sBase.replace(/\.(ts|js)$/, ''))) ?? undefined;
          if (sFound) {
            await visit(sFound);
          }
        }
      }
    };
    await visit(sEntryFile);
    return aTests;
  },

  /** Module and test items of a page; bReplace removes the items not found (static discovery) */
  setTests(oPageItem: TestItem, sProject: string, sPage: string, aTests: StaticTest[], bReplace: boolean) {
    if (!controller) {
      return;
    }
    const aModuleIds = new Set<string>();
    const mTestIds: Map<string, Set<string>> = new Map();
    for (const oTest of aTests) {
      const sModuleId = `module:${sProject}:${sPage}:${oTest.module}`;
      aModuleIds.add(sModuleId);
      const oModuleItem = TestExplorer.getOrCreate(
        oPageItem.children,
        sModuleId,
        oTest.module || '(no module)',
        undefined,
        {
          kind: 'module',
          project: sProject,
          page: sPage,
          module: oTest.module,
        }
      );
      const sTestId = `test:${sProject}:${sPage}:${oTest.module}:${oTest.name}`;
      if (!mTestIds.has(sModuleId)) {
        mTestIds.set(sModuleId, new Set());
      }
      mTestIds.get(sModuleId)?.add(sTestId);
      const oTestItem = TestExplorer.getOrCreate(
        oModuleItem.children,
        sTestId,
        oTest.name,
        oTest.file ? Uri.file(oTest.file) : undefined,
        {
          kind: 'test',
          project: sProject,
          page: sPage,
          module: oTest.module,
          test: oTest.name,
        }
      );
      if (oTest.file) {
        oTestItem.range = new Range(oTest.line, 0, oTest.line, 0);
      }
    }
    if (bReplace) {
      oPageItem.children.forEach((oModuleItem) => {
        if (!aModuleIds.has(oModuleItem.id)) {
          oPageItem.children.delete(oModuleItem.id);
          return;
        }
        const aIds = mTestIds.get(oModuleItem.id);
        oModuleItem.children.forEach(
          (oTestItem) => !aIds?.has(oTestItem.id) && oModuleItem.children.delete(oTestItem.id)
        );
      });
    }
  },

  getOrCreate(oCollection: TestItem['children'], sId: string, sLabel: string, oUri: Uri | undefined, oData: ItemData) {
    let oItem = oCollection.get(sId);
    if (!oItem || (oUri && oItem.uri?.toString() !== oUri.toString())) {
      const oOld = oItem;
      oItem = (controller as TestController).createTestItem(sId, sLabel, oUri);
      oOld?.children.forEach((oChild) => oItem?.children.add(oChild));
      oCollection.add(oItem);
    }
    oItem.label = sLabel;
    itemData.set(oItem, oData);
    return oItem;
  },

  /** Runs the requested items (or everything) through the headless runner and reports to the Testing panel */
  async runHandler(
    request: TestRunRequest,
    token: CancellationToken,
    oMode: { coverage?: boolean; debug?: boolean; updateScreenshots?: boolean } = {}
  ) {
    if (!controller) {
      return;
    }
    if (request.continuous) {
      TestExplorer.registerContinuous(request, token);
      return;
    }
    const oRun = controller.createTestRun(request, undefined, true);
    try {
      await TestExplorer.execute(request, oRun, token, oMode);
    } catch (oError: any) {
      oRun.appendOutput(`${oError.message}\r\n`);
      Log.general(`Tests: ${oError.message}`, Level.ERROR);
    } finally {
      oRun.end();
    }
  },

  /** Requested items grouped as project -> pages -> (whole page | testId/moduleId query) */
  groupRequest(request: TestRunRequest) {
    const aIncluded: TestItem[] = [];
    if (request.include?.length) {
      aIncluded.push(...request.include);
    } else {
      controller?.items.forEach((oItem) => aIncluded.push(oItem));
    }
    const aExcluded = new Set(request.exclude ?? []);
    const mPlan: Map<string, Map<string, { whole: boolean; moduleIds: Set<string>; testIds: Set<string> }>> = new Map();
    const page = (sProject: string, sPage: string) => {
      if (!mPlan.has(sProject)) {
        mPlan.set(sProject, new Map());
      }
      const mPages = mPlan.get(sProject)!;
      if (!mPages.has(sPage)) {
        mPages.set(sPage, { whole: false, moduleIds: new Set(), testIds: new Set() });
      }
      return mPages.get(sPage)!;
    };
    const add = (oItem: TestItem) => {
      if (aExcluded.has(oItem)) {
        return;
      }
      const oData = itemData.get(oItem);
      if (!oData) {
        return;
      }
      if (oData.kind === 'project') {
        oItem.children.forEach((oChild) => add(oChild));
        if (!mPlan.has(oData.project)) {
          mPlan.set(oData.project, new Map());
        }
      } else if (oData.kind === 'page') {
        page(oData.project, oData.page as string).whole = true;
      } else if (oData.kind === 'module') {
        page(oData.project, oData.page as string).moduleIds.add(qunitHash(oData.module ?? ''));
      } else {
        page(oData.project, oData.page as string).testIds.add(qunitHash(oData.module ?? '', oData.test));
      }
    };
    aIncluded.forEach(add);
    return mPlan;
  },

  async execute(
    request: TestRunRequest,
    oRun: TestRun,
    token: CancellationToken,
    oMode: { coverage?: boolean; debug?: boolean; updateScreenshots?: boolean } = {}
  ) {
    const mPlan = TestExplorer.groupRequest(request);
    for (const [sProject, mPages] of mPlan) {
      const ui5Project = (await Finder.getAllUI5ProjectsArray()).find((p) => p.folderName === sProject);
      const oProjectItem = controller?.items.get(`project:${sProject}`);
      if (!ui5Project || !oProjectItem || token.isCancellationRequested) {
        continue;
      }
      const aPages = [...mPages.keys()];
      const query: Record<string, string> = {};
      let bSubset = false;
      for (const [sPage, oPlan] of mPages) {
        if (!oPlan.whole && (oPlan.moduleIds.size || oPlan.testIds.size)) {
          bSubset = true;
          query[sPage] = [
            ...[...oPlan.moduleIds].map((id) => `moduleId=${id}`),
            ...[...oPlan.testIds].map((id) => `testId=${id}`),
          ].join('&');
        }
        const oPageItem = oProjectItem.children.get(`page:${sProject}:${sPage}`);
        if (oPageItem) {
          oRun.enqueued(oPageItem);
          oPageItem.children.forEach((m) => m.children.forEach((t) => oRun.enqueued(t)));
        }
      }
      const bWholeProject = !bSubset && aPages.length === oProjectItem.children.size;
      await TestRunner.runExclusive([ui5Project], {
        token,
        fromPanel: true,
        coverage: oMode.coverage,
        debug: oMode.debug,
        updateScreenshots: oMode.updateScreenshots,
        tests: bWholeProject ? undefined : aPages,
        query: Object.keys(query).length ? query : undefined,
        onPage: (_project, oPage) => TestExplorer.reportPage(oRun, ui5Project, oProjectItem, oPage, !query[oPage.name]),
      });
      if (oMode.coverage) {
        TestExplorer.reportCoverage(oRun, sProject);
      }
    }
  },

  reportPage(
    oRun: TestRun,
    ui5Project: Ui5Project,
    oProjectItem: TestItem,
    oPage: TestPageResult,
    bWholePage: boolean
  ) {
    const sProject = ui5Project.folderName;
    const oPageItem = oProjectItem.children.get(`page:${sProject}:${oPage.name}`);
    if (!oPageItem) {
      return;
    }
    // tests reported by QUnit (dynamic names included) become items too
    TestExplorer.setTests(
      oPageItem,
      sProject,
      oPage.name,
      oPage.tests.map((t) => {
        const oExisting = oPageItem.children
          .get(`module:${sProject}:${oPage.name}:${t.module}`)
          ?.children.get(`test:${sProject}:${oPage.name}:${t.module}:${t.name}`);
        return {
          module: t.module,
          name: t.name,
          file: oExisting?.uri?.fsPath ?? '',
          line: oExisting?.range?.start.line ?? 0,
        };
      }),
      false
    );
    for (const oTest of oPage.tests) {
      const oItem = oPageItem.children
        .get(`module:${sProject}:${oPage.name}:${oTest.module}`)
        ?.children.get(`test:${sProject}:${oPage.name}:${oTest.module}:${oTest.name}`);
      if (!oItem) {
        continue;
      }
      if (oTest.status === 'passed') {
        oRun.passed(oItem, oTest.duration);
      } else if (oTest.status === 'failed') {
        oRun.failed(
          oItem,
          oTest.failures.map((f) => TestExplorer.toMessage(f)),
          oTest.duration
        );
        for (const oFailure of oTest.failures) {
          oRun.appendOutput(
            `✗ ${sProject} › ${oPage.name} › ${oTest.module} › ${oTest.name}: ${oFailure.message}\r\n${(oFailure.stack ?? '').replace(/\n/g, '\r\n')}\r\n`,
            undefined,
            oItem
          );
        }
      } else {
        oRun.skipped(oItem);
      }
    }
    if (oPage.errors.length) {
      oRun.errored(
        oPageItem,
        oPage.errors.map((f) => TestExplorer.toMessage(f)),
        oPage.duration
      );
    } else if (bWholePage && oPage.status === 'passed') {
      oRun.passed(oPageItem, oPage.duration);
    }
    // summary of every page: the output is never empty
    const { tests: iTests, passed: iPassed, failed: iFailed } = totalsOf([oPage]);
    const sIcon = oPage.status === 'passed' ? '✓' : '✗';
    oRun.appendOutput(
      `${sIcon} ${sProject} › ${oPage.name}: ${iPassed}/${iTests} passed${iFailed ? `, ${iFailed} failed` : ''}` +
        `${oPage.status === 'passed' || oPage.status === 'failed' ? '' : ` (${oPage.status})`}` +
        ` in ${(oPage.duration / 1000).toFixed(1)}s\r\n`
    );
    // screenshots that are not a plain match (the failed ones are also in the test messages)
    for (const oTest of oPage.tests) {
      for (const oShot of oTest.screenshots ?? []) {
        if (oShot.status === 'match' && !oShot.warnings.length) {
          continue;
        }
        const sFiles = [
          `baseline: ${oShot.baseline}`,
          ...(oShot.actual ? [`actual: ${oShot.actual}`] : []),
          ...(oShot.diff ? [`diff: ${oShot.diff}`] : []),
        ].join(' · ');
        oRun.appendOutput(`  📷 ${oTest.name} › "${oShot.name}": ${oShot.status} (${sFiles})\r\n`);
        oShot.warnings.forEach((sWarning) => oRun.appendOutput(`     ⚠ ${sWarning}\r\n`));
      }
    }
    for (const oWarning of oPage.warnings ?? []) {
      const oLocation = oWarning.location;
      const sWhere = oLocation
        ? ` (${path.relative(Utils.getWorkspaceRootPath(), oLocation.file).split(path.sep).join('/')}:${oLocation.line})`
        : '';
      // not in a workspace file (framework or library code): the frames it has, if any
      const aFrames = oLocation
        ? []
        : (oWarning.stack ?? '')
            .split('\n')
            .filter((l) => /^\s*at\s/.test(l))
            .slice(0, 6)
            .map((l) => `    ${l.trim().replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/g, '')}\r\n`);
      const sFrames = oLocation
        ? ''
        : aFrames.length
          ? aFrames.join('')
          : '    (no stack: run Debug with "Uncaught Exceptions" checked in Breakpoints to stop where it happens)\r\n';
      oRun.appendOutput(
        `⚠ ${sProject} › ${oPage.name}: ${oWarning.message}${sWhere}\r\n${sFrames}`,
        oLocation ? new Location(Uri.file(oLocation.file), new Position(Math.max(oLocation.line - 1, 0), 0)) : undefined
      );
    }
  },

  /** Line coverage of the last run of a project, in the editor (VS Code coverage API) */
  reportCoverage(oRun: TestRun, sProject: string) {
    const oCoverage = TestRunner.lastCoverage.get(sProject);
    for (const [sFile, mLines] of oCoverage?.details ?? []) {
      const aStatements = [...mLines.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(
          ([iLine, iCount]) =>
            new StatementCoverage(iCount, new Range(iLine - 1, 0, iLine - 1, Number.MAX_SAFE_INTEGER))
        );
      const oFileCoverage = new FileCoverage(
        Uri.file(sFile),
        new TestCoverageCount(aStatements.filter((st) => Number(st.executed) > 0).length, aStatements.length)
      );
      coverageDetails.set(oFileCoverage, aStatements);
      oRun.addCoverage(oFileCoverage);
    }
  },

  toMessage(oFailure: AssertionFailure) {
    const bDiff =
      oFailure.expected !== undefined && oFailure.actual !== undefined && oFailure.expected !== oFailure.actual;
    const oMessage = bDiff
      ? TestMessage.diff(oFailure.message || 'Assertion failed', oFailure.expected as string, oFailure.actual as string)
      : new TestMessage(oFailure.message || 'Error');
    if (oFailure.location) {
      oMessage.location = new Location(
        Uri.file(oFailure.location.file),
        new Position(Math.max(oFailure.location.line - 1, 0), Math.max(oFailure.location.column - 1, 0))
      );
    }
    return oMessage;
  },

  /** Continuous run: the requested items of a project run again when one of its files is saved */
  registerContinuous(request: TestRunRequest, token: CancellationToken) {
    const aProjects = new Set<string>();
    TestExplorer.groupRequest(request).forEach((_pages, sProject) => aProjects.add(sProject));
    for (const sProject of aProjects) {
      if (!continuous.has(sProject)) {
        continuous.set(sProject, []);
      }
      continuous.get(sProject)?.push({ request, token });
    }
    token.onCancellationRequested(() => {
      for (const sProject of aProjects) {
        continuous.set(
          sProject,
          (continuous.get(sProject) ?? []).filter((c) => c.request !== request)
        );
      }
    });
  },

  /**
   * Watcher: a file of a project changed. Test files rediscover the tree; any file triggers its continuous runs.
   */
  onProjectFileChanged(ui5Project: Ui5Project, fsPath: string) {
    if (!controller || /\.d\.ts$/.test(fsPath)) {
      return;
    }
    const sProject = ui5Project.folderName;
    const sTestFolder = path.join(ui5Project.fsPathWorking, 'test') + path.sep;
    if (fsPath.startsWith(sTestFolder)) {
      clearTimeout(discoverTimers.get(sProject));
      discoverTimers.set(
        sProject,
        setTimeout(async () => {
          discoverTimers.delete(sProject);
          await TestExplorer.discoverProject(ui5Project);
          // tests added or removed: the status bar shows (or hides) them
          TestRunner.invalidateStatusBar();
        }, 300)
      );
    }
    const aContinuous = (continuous.get(sProject) ?? []).filter((c) => !c.token.isCancellationRequested);
    if (!aContinuous.length) {
      return;
    }
    clearTimeout(continuousTimers.get(sProject));
    continuousTimers.set(
      sProject,
      setTimeout(async () => {
        continuousTimers.delete(sProject);
        await TestExplorer.discoverProject(ui5Project);
        for (const { request, token } of aContinuous) {
          const oRun = (controller as TestController).createTestRun(
            new TestRunRequest(request.include, request.exclude, request.profile, true),
            undefined,
            true
          );
          // Stop on this run, or turning the continuous run off
          const oSource = new CancellationTokenSource();
          const aCancel = [token, oRun.token].map((t) => t.onCancellationRequested(() => oSource.cancel()));
          try {
            if (!token.isCancellationRequested) {
              await TestExplorer.execute(request, oRun, oSource.token);
            }
          } finally {
            aCancel.forEach((d) => d.dispose());
            oSource.dispose();
            oRun.end();
          }
        }
      }, 500)
    );
  },
};
export default TestExplorer;
