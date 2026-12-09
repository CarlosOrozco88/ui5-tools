import path from 'path';
import vm from 'vm';
import { CancellationToken, ProgressLocation, StatusBarAlignment, StatusBarItem, Uri, window, workspace } from 'vscode';

import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import Typescript from '../Project/BuildSteps/Typescript';
import Server from '../Server/Server';
import Config from '../Utils/ConfigVscode';
import Log from '../Utils/LogVscode';
import Utils from '../Utils/ExtensionVscode';
import { Level } from '../Types/Types';
import { HeadlessBrowser } from './Browser';
import { REPORT_BINDING, REPORTER_SCRIPT } from './Reporter';
import { handleScreenshot, SCREENSHOT_SCRIPT, ScreenshotContext } from './Screenshots';
import { emulate, handleViewport, MOBILE_VIEWPORT_SCRIPT, RUNNER_PAGE_SCRIPT } from './Viewports';
import { DEBUG_START_PATH } from '../Server/Middlewares/TestResources';
import { mapStack } from './StackMapper';
import { computeCoverage, CoverageDetails, mergeCoverage, ScriptCoverage, summarize } from './Coverage';
import {
  AssertionFailure,
  ProjectTestResult,
  readResults,
  saveResults,
  TestCaseResult,
  TestPageResult,
  TestResultsFile,
  totalsOf,
} from './Results';

/** A test of the UI5 Test Starter suite (testsuite.qunit) of a project */
export interface SuiteTest {
  /** name of the page in the results: the test name of the suite, with its device when it has several */
  name: string;
  /** test name of the suite (page URL and test module) */
  suiteName: string;
  /** device the page runs as (ui5tools.devices of the test in the suite) */
  device?: string;
  title?: string;
  /** page URL relative to the project root (as the Test Starter resolves it) */
  page: string;
}

export interface RunOptions {
  /** only these tests of the suite (names) */
  tests?: string[];
  /** QUnit filter (module and/or test name), e.g. "Component: The component class can be loaded" */
  filter?: string;
  /** extra query of the test pages by test name, e.g. QUnit testId/moduleId parameters (a subset of a page) */
  query?: Record<string, string>;
  token?: CancellationToken;
  /** called with every finished page (Testing panel) */
  onPage?: (project: Ui5Project, page: TestPageResult) => void;
  /** started from the Testing panel (which reports the pages itself) */
  fromPanel?: boolean;
  /** collect the line coverage of the application code */
  coverage?: boolean;
  /** visible browser, pages one by one without timeout, a debugger attached (Testing panel) */
  debug?: boolean;
  /** assert.screenshot replaces the baselines that differ (never from the AI agents hook) */
  updateScreenshots?: boolean;
}

/** Coverage of a project run: summary (saved) and line details (Testing panel, not saved) */
export interface ProjectCoverage {
  summary: NonNullable<ProjectTestResult['coverage']>;
  details: CoverageDetails;
}

/** ms to collect the errors reported after QUnit finished (unhandled promise rejections) */
const UNCAUGHT_GRACE = 300;
const DEFAULT_PAGE = 'resources/sap/ui/test/starter/Test.qunit.html?testsuite={suite}&test={name}';

function log(sText: string, sLevel?: Level) {
  return Log.general(`Tests: ${sText}`, sLevel);
}

async function exists(fsPath: string) {
  try {
    await workspace.fs.stat(Uri.file(fsPath));
    return true;
  } catch (oError) {
    return false;
  }
}

/** raw browser coverage of the pages of a run (not saved) */
const pageCoverage: WeakMap<TestPageResult, ScriptCoverage[]> = new WeakMap();

let statusBarItem: StatusBarItem | undefined;
let lastResults: TestResultsFile | undefined;
let statusBarProjects: { time: number; projects: Ui5Project[] } | undefined;
/** latest run of every project in this session, complete or partial (status bar) */
const lastRuns: Map<string, ProjectTestResult> = new Map();
const partialRuns: WeakSet<ProjectTestResult> = new WeakSet();
/** runs in progress, by project (never two runs of the same project at once) */
const running: Map<Ui5Project, Promise<ProjectTestResult | undefined>> = new Map();

/**
 * Message and stack of an uncaught exception or promise rejection of a page. A rejection with a value that is not an
 * Error (undefined, a string, an OData error object...) has no description: its value and the place where it was
 * thrown are shown instead.
 */
async function describeException(
  oBrowser: HeadlessBrowser,
  oDetails: {
    text?: string;
    exception?: { type?: string; subtype?: string; description?: string; value?: unknown; objectId?: string };
    stackTrace?: { callFrames: Array<{ functionName: string; url: string; lineNumber: number; columnNumber: number }> };
    url?: string;
    lineNumber?: number;
    columnNumber?: number;
  },
  sessionId: string
): Promise<{ message: string; source: string }> {
  const sText = (oDetails.text ?? 'Uncaught error').replace(/:\s*$/, '');
  const oException = oDetails.exception;
  let sStack = '';
  const aFrames = oDetails.stackTrace?.callFrames ?? [];
  if (aFrames.length) {
    sStack = aFrames
      .map((f) => `    at ${f.functionName || '<anonymous>'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`)
      .join('\n');
  } else if (oDetails.url) {
    sStack = `    at ${oDetails.url}:${(oDetails.lineNumber ?? 0) + 1}:${(oDetails.columnNumber ?? 0) + 1}`;
  }
  if (oException?.subtype === 'error' && oException.description) {
    // an Error: its own message and stack
    const sFirst = oException.description.split('\n')[0];
    const sMessage = sText.endsWith(sFirst) ? sText : `${sText}: ${sFirst}`;
    return { message: sMessage, source: oException.description.includes('\n') ? oException.description : sStack };
  }
  let sValue: string;
  if (!oException || oException.type === 'undefined') {
    sValue = 'undefined (rejected without a reason)';
  } else if (oException.objectId) {
    const { result } = await oBrowser
      .send(
        'Runtime.callFunctionOn',
        {
          objectId: oException.objectId,
          functionDeclaration:
            'function () { try { return JSON.stringify(this).slice(0, 300); } catch (e) { return String(this); } }',
          returnByValue: true,
        },
        sessionId,
        5000
      )
      .catch(() => ({ result: { value: oException.description } }));
    sValue = String(result?.value ?? oException.description ?? oException.type);
  } else {
    sValue = JSON.stringify(oException.value) ?? String(oException.description ?? oException.type);
  }
  return { message: `${sText}: ${sValue}`, source: sStack };
}

const TestRunner = {
  /** set by the Testing panel: runs started elsewhere (command, status bar, API) are shown there too */
  onExternalRun: undefined as undefined | ((aResults: ProjectTestResult[]) => unknown),
  /** set by the Testing panel: attaches the VS Code debugger to the browser of a debug run */
  onDebugBrowser: undefined as undefined | ((port: number, origin: string) => Promise<unknown>),
  /** set by the Testing panel: the debug run finished */
  onDebugEnd: undefined as undefined | (() => unknown),
  /** coverage of the last run with coverage, by project folder name (Testing panel) */
  lastCoverage: new Map<string, ProjectCoverage>(),

  /** testsuite.qunit file of a project (TypeScript or JavaScript), if it has tests */
  async getSuiteFile(ui5Project: Ui5Project): Promise<string | undefined> {
    for (const sExt of ['ts', 'js']) {
      const fsPath = path.join(ui5Project.fsPathWorking, 'test', `testsuite.qunit.${sExt}`);
      if (await exists(fsPath)) {
        return fsPath;
      }
    }
    return undefined;
  },

  async getTestProjects(): Promise<Ui5Project[]> {
    const aProjects: Ui5Project[] = [];
    for (const ui5Project of await Finder.getAllUI5ProjectsArray()) {
      if (await TestRunner.getSuiteFile(ui5Project)) {
        aProjects.push(ui5Project);
      }
    }
    return aProjects;
  },

  /**
   * Tests of the suite: the testsuite.qunit module is evaluated with a stub of sap.ui.define (the configuration is
   * a plain object), as the Test Starter would
   */
  async readSuite(ui5Project: Ui5Project): Promise<SuiteTest[]> {
    const fsSuite = await TestRunner.getSuiteFile(ui5Project);
    if (!fsSuite) {
      return [];
    }
    let sCode: string;
    if (fsSuite.endsWith('.ts')) {
      sCode = (await Typescript.transpileUri(Uri.file(fsSuite)))?.code ?? '';
    } else {
      sCode = Buffer.from(await workspace.fs.readFile(Uri.file(fsSuite))).toString();
    }
    let oConfig: any;
    const define = (vDeps: unknown, vFactory?: unknown) => {
      const fnFactory = typeof vDeps === 'function' ? vDeps : vFactory;
      oConfig = typeof fnFactory === 'function' ? fnFactory() : fnFactory;
    };
    vm.runInNewContext(sCode, { sap: { ui: { define } } }, { timeout: 2000 });
    oConfig = oConfig?.default ?? oConfig;
    const sSuite = `test-resources/${ui5Project.namespace.split('.').join('/')}/testsuite.qunit`;
    const sDefaultPage = oConfig?.defaults?.page ?? DEFAULT_PAGE;
    return Object.entries<any>(oConfig?.tests ?? {})
      .filter(([, oTest]) => !oTest?.skip)
      .flatMap(([sName, oTest]) => {
        const oBase = {
          suiteName: sName,
          page: String(oTest?.page ?? sDefaultPage)
            .replace(/^ui5:\/\//, '')
            .replace('{suite}', sSuite)
            .replace('{name}', sName),
        };
        // ui5tools: { devices: ['desktop', 'phone'] }: the page runs once per device, "unit/unitTests [phone]"
        const aDevices: string[] = Array.isArray(oTest?.ui5tools?.devices)
          ? oTest.ui5tools.devices.filter((d: unknown) => typeof d === 'string' && d)
          : [];
        if (!aDevices.length) {
          return [{ ...oBase, name: sName, title: oTest?.title }];
        }
        return aDevices.map((sDevice) => ({
          ...oBase,
          name: `${sName} [${sDevice}]`,
          title: oTest?.title ? `${oTest.title} [${sDevice}]` : undefined,
          device: sDevice,
        }));
      });
  },

  /** Development server origin, starting the server when it is stopped */
  async ensureServer(): Promise<{ origin: string; production: boolean }> {
    if (!Server.isStarted()) {
      log('starting the development server');
      await Server.startDevelopment();
      for (let i = 0; i < 300 && !Server.isStarted(); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!Server.isStarted()) {
        throw new Error('The development server did not start');
      }
    }
    const oOptions = Server.getServerOptions();
    return {
      origin: `${oOptions?.protocol ?? 'http'}://localhost:${oOptions?.port}`,
      production: Server.isStartedProduction(),
    };
  },

  /**
   * Runs the tests of the projects in one headless browser and saves the results (.ui5-tools/test-results.*)
   */
  async run(aProjects: Ui5Project[], oOptions: RunOptions = {}): Promise<ProjectTestResult[]> {
    const { origin, production } = await TestRunner.ensureServer();
    const oBrowser = await new HeadlessBrowser().launch(
      !!oOptions.debug,
      !oOptions.debug || origin.startsWith('https')
    );
    if (oOptions.token?.isCancellationRequested) {
      await oBrowser.close();
      return [];
    }
    const iParallel = oOptions.debug ? 1 : Math.max(1, Number(Config.property('parallel', 'test') ?? 4));
    // debugging: no timeout (the code may be paused at a breakpoint)
    const iTimeout = oOptions.debug
      ? 24 * 3600 * 1000
      : Math.max(10, Number(Config.property('timeout', 'test') ?? 120)) * 1000;
    // debugging: every page runs in the tab of the window, where the debugger is attached before the tests load (the
    // debugger attaches to a tab of the server origin and follows its navigations; new tabs would not be debugged)
    let oDebugPage: { targetId: string; sessionId: string } | undefined;
    if (oOptions.debug) {
      oDebugPage = await oBrowser.firstPage();
      await oBrowser.send('Page.navigate', { url: `${origin}${DEBUG_START_PATH}` }, oDebugPage.sessionId);
      await TestRunner.onDebugBrowser?.(oBrowser.port, origin);
    }
    const aResults: ProjectTestResult[] = [];
    const cancel = oOptions.token?.onCancellationRequested(() => oBrowser.close());
    try {
      for (const ui5Project of aProjects) {
        const tStart = Date.now();
        let aTests = await TestRunner.readSuite(ui5Project);
        if (oOptions.tests) {
          aTests = aTests.filter((t) => oOptions.tests?.includes(t.name));
        }
        const sBase = ui5Project.serverPath.endsWith('/') ? ui5Project.serverPath : `${ui5Project.serverPath}/`;
        const aPages: TestPageResult[] = new Array(aTests.length);
        let iNext = 0;
        const worker = async () => {
          while (iNext < aTests.length && !oOptions.token?.isCancellationRequested) {
            const iIndex = iNext++;
            const oTest = aTests[iIndex];
            let sUrl = `${origin}${sBase}${oTest.page}`;
            if (oOptions.filter) {
              sUrl += `${sUrl.includes('?') ? '&' : '?'}filter=${encodeURIComponent(oOptions.filter)}`;
            }
            if (oOptions.query?.[oTest.name]) {
              sUrl += `${sUrl.includes('?') ? '&' : '?'}${oOptions.query[oTest.name]}`;
            }
            const oPage = await TestRunner.runPage(oBrowser, oTest.name, sUrl, iTimeout, origin, production, {
              coverage: oOptions.coverage,
              debug: oOptions.debug,
              page: oDebugPage,
              project: ui5Project,
              updateScreenshots: oOptions.updateScreenshots,
              device: oTest.device,
            });
            aPages[iIndex] = oPage;
            oOptions.onPage?.(ui5Project, oPage);
          }
        };
        await Promise.all(Array.from({ length: Math.min(iParallel, aTests.length) }, worker));
        const pages = aPages.filter(Boolean);
        const totals = totalsOf(pages);
        const oResult: ProjectTestResult = {
          project: ui5Project.folderName,
          namespace: ui5Project.namespace,
          folder: path.relative(Utils.getWorkspaceRootPath(), ui5Project.fsPathBase).split(path.sep).join('/'),
          finishedAt: new Date().toISOString(),
          duration: Date.now() - tStart,
          status: totals.failed || pages.some((p) => p.status !== 'passed') ? 'failed' : 'passed',
          totals,
          pages,
        };
        if (oOptions.coverage) {
          const aDetails = await Promise.all(
            pages.map((p) => computeCoverage(pageCoverage.get(p) ?? [], origin, production))
          );
          const details = mergeCoverage(aDetails);
          const summary = summarize(details, Utils.getWorkspaceRootPath());
          oResult.coverage = summary;
          TestRunner.lastCoverage.set(ui5Project.folderName, { summary, details });
        }
        aResults.push(oResult);
        lastRuns.set(oResult.project, oResult);
        if (oOptions.tests || oOptions.filter || oOptions.query) {
          partialRuns.add(oResult);
        }
        TestRunner.logResult(oResult);
      }
    } finally {
      cancel?.dispose();
      if (oOptions.debug) {
        TestRunner.onDebugEnd?.();
      }
      await oBrowser.close();
    }
    if (!oOptions.fromPanel) {
      TestRunner.onExternalRun?.(aResults);
    }
    if (
      !oOptions.token?.isCancellationRequested &&
      !oOptions.filter &&
      !oOptions.tests &&
      !oOptions.query &&
      aResults.length
    ) {
      // only complete runs are the project status (a single test or page does not replace it)
      lastResults = await saveResults(aResults);
    }
    statusBarProjects = undefined;
    TestRunner.updateStatusBar();
    return aResults;
  },

  /** Opens a test page in a new tab, collects the QUnit events until done, a timeout or a crash */
  async runPage(
    oBrowser: HeadlessBrowser,
    sName: string,
    sUrl: string,
    iTimeout: number,
    sOrigin: string,
    bProduction: boolean,
    oPageOptions: {
      coverage?: boolean;
      debug?: boolean;
      page?: { targetId: string; sessionId: string };
      project?: Ui5Project;
      updateScreenshots?: boolean;
      device?: string;
    } = {}
  ): Promise<TestPageResult> {
    const tStart = Date.now();
    const tests: TestCaseResult[] = [];
    const errors: AssertionFailure[] = [];
    // uncaught errors/rejections: failures only when QUnit did not finish or ran no tests
    const uncaught: AssertionFailure[] = [];
    const warnings: AssertionFailure[] = [];
    const aCoverage: ScriptCoverage[] = [];
    const aMappings: Promise<void>[] = [];
    let bDone = false;
    const { targetId, sessionId } = oPageOptions.page ?? (await oBrowser.newPage());
    let sReporterScript: string | undefined;
    // assert.screenshot of the page
    const oShots: ScreenshotContext | undefined = oPageOptions.project
      ? {
          ui5Project: oPageOptions.project,
          update: !!oPageOptions.updateScreenshots,
          browserVersion: oBrowser.version,
          names: new Set(),
          results: new Map(),
          device: oPageOptions.device,
          // set with the emulation of the page
          page: { label: 'default', width: 0, height: 0, mobile: false },
          viewport: { label: 'default', width: 0, height: 0 },
        }
      : undefined;
    let fnFinish: () => void = () => undefined;
    const pFinished = new Promise<void>((resolve) => (fnFinish = resolve));

    const toFailure = async (oFailure: { message: string; actual?: string; expected?: string; source?: string }) => {
      let sMessage = oFailure.message ?? '';
      let sSource = oFailure.source ?? '';
      // QUnit "Died on test #1 <stack>: <message>": the message alone, the stack as source
      const aDied = sMessage.match(/^(Died on test #\d+)\s+([\s\S]*):\s([^\n]*)$/);
      if (aDied) {
        sMessage = `${aDied[1]}: ${aDied[3]}`;
        sSource = sSource || aDied[2];
      }
      const { stack, location } = await mapStack(sSource, sOrigin, bProduction);
      return { message: sMessage, actual: oFailure.actual, expected: oFailure.expected, stack, location };
    };

    // documents of the page: a navigation during the run (livereload, the app) starts the results again
    let sDocument: string | undefined;
    let iLoads = 0;
    const switchDocument = (sDoc: string) => {
      iLoads++;
      if (sDocument !== undefined) {
        tests.length = 0;
        uncaught.length = 0;
        bDone = false;
        oShots?.names.clear();
        oShots?.results.clear();
        // the emulation survives the navigation: the new document starts with the page viewport
        if (oShots && (oShots.viewport.width !== oShots.page.width || oShots.viewport.height !== oShots.page.height)) {
          const { width, height, mobile, label } = oShots.page;
          oShots.viewport = { label, width, height };
          oBrowser
            .send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId)
            .catch(() => undefined);
        }
      }
      sDocument = sDoc;
    };
    const offBinding = oBrowser.on('Runtime.bindingCalled', (oParams, sEventSession) => {
      if (sEventSession !== sessionId || oParams.name !== REPORT_BINDING) {
        return;
      }
      const { type, data, doc } = JSON.parse(oParams.payload);
      if (doc && doc !== sDocument) {
        switchDocument(doc);
      }
      // results of this document only (a reload discards the previous ones)
      const sDoc = sDocument;
      const isCurrent = () => sDoc === sDocument;
      if (type === 'viewport') {
        if (oShots) {
          aMappings.push(handleViewport(oBrowser, sessionId, data, oShots));
        }
        return;
      }
      if (type === 'screenshot') {
        if (oShots) {
          aMappings.push(handleScreenshot(oBrowser, sessionId, data, oShots, isCurrent));
        }
        return;
      }
      if (type === 'testDone') {
        const aShots = oShots?.results.get(`${data.module ?? ''}\x1C${data.name ?? ''}`);
        aMappings.push(
          Promise.all((data.assertions ?? []).map(toFailure)).then((failures) => {
            if (!isCurrent()) {
              return;
            }
            tests.push({
              module: data.module ?? '',
              name: data.name,
              status: data.skipped ? 'skipped' : data.todo ? 'todo' : data.failed ? 'failed' : 'passed',
              duration: data.runtime ?? 0,
              failures,
              ...(aShots?.length ? { screenshots: aShots } : {}),
            });
          })
        );
      } else if (type === 'error') {
        aMappings.push(
          toFailure({ message: data.message, source: data.stack || data.source }).then((oFailure) => {
            if (isCurrent()) {
              uncaught.push(oFailure);
            }
          })
        );
      } else if (type === 'done') {
        bDone = true;
        fnFinish();
      }
    });
    const offException = oBrowser.on('Runtime.exceptionThrown', (oParams, sEventSession) => {
      if (sEventSession !== sessionId) {
        return;
      }
      aMappings.push(
        describeException(oBrowser, oParams.exceptionDetails ?? {}, sessionId)
          .then(toFailure)
          .then((oFailure) => {
            uncaught.push(oFailure);
          })
      );
    });
    const offClosed = oBrowser.on('closed', (oParams) => {
      errors.push({ message: oParams.reason });
      fnFinish();
    });
    const offCrash = oBrowser.on('Inspector.targetCrashed', (_oParams, sEventSession) => {
      if (sEventSession === sessionId) {
        errors.push({ message: 'The page crashed' });
        fnFinish();
      }
    });

    let sStatus: TestPageResult['status'];
    try {
      // device (user agent, mobile, touch, viewport) or the default viewport, before the page loads
      const oEmulated = await emulate(oBrowser, sessionId, oPageOptions.device);
      if (oShots) {
        const sLabel = oPageOptions.device ?? 'default';
        oShots.page = { label: sLabel, ...oEmulated };
        oShots.viewport = { label: sLabel, width: oEmulated.width, height: oEmulated.height };
      }
      // no livereload in the pages of the runner: saving a file (or a screenshot baseline) would reload them
      await oBrowser.send('Network.enable', {}, sessionId);
      await oBrowser.send('Network.setBlockedURLs', { urls: ['*/livereload.js*'] }, sessionId);
      await oBrowser.send('Runtime.enable', {}, sessionId);
      await oBrowser.send('Page.enable', {}, sessionId);
      await oBrowser.send('Runtime.addBinding', { name: REPORT_BINDING }, sessionId);
      ({ identifier: sReporterScript } = await oBrowser.send(
        'Page.addScriptToEvaluateOnNewDocument',
        {
          source: `${oEmulated.mobile ? `${MOBILE_VIEWPORT_SCRIPT}\n` : ''}${RUNNER_PAGE_SCRIPT}\n${SCREENSHOT_SCRIPT}\n${REPORTER_SCRIPT}`,
        },
        sessionId
      ));
      if (oPageOptions.coverage) {
        await oBrowser.send('Profiler.enable', {}, sessionId);
        await oBrowser.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true }, sessionId);
      }
      await oBrowser.send('Page.navigate', { url: sUrl }, sessionId, iTimeout);
      let oTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([pFinished, new Promise((r) => (oTimer = setTimeout(r, iTimeout)))]);
      clearTimeout(oTimer);
      if (bDone) {
        // unhandled promise rejections are reported after the task that caused them: a moment for the last ones
        await new Promise((r) => setTimeout(r, UNCAUGHT_GRACE));
      }
      if (!bDone && !errors.length) {
        errors.push({
          message: `Timeout: the tests did not finish in ${iTimeout / 1000}s (${tests.length} tests finished)`,
        });
      }
      if (oPageOptions.coverage) {
        const { result } = await oBrowser.send('Profiler.takePreciseCoverage', {}, sessionId, 120000);
        aCoverage.push(...(result as ScriptCoverage[]));
      }
      await Promise.all(aMappings);
      if (iLoads > 1) {
        warnings.push({
          message: `The page loaded ${iLoads} times during the run (reloaded by the app or a tool): only the results of the last load are reported`,
        });
      }
      if (bDone && tests.length) {
        warnings.push(...uncaught);
      } else {
        errors.push(...uncaught);
      }
      sStatus = !bDone ? (errors.some((e) => e.message.startsWith('Timeout')) ? 'timeout' : 'error') : 'passed';
      if (bDone && (tests.some((t) => t.status === 'failed') || errors.length)) {
        sStatus = 'failed';
      }
      if (bDone && !tests.length && !errors.length) {
        // QUnit finished without tests: usually the test modules failed to load
        errors.push({ message: 'No tests were run (check that the test modules load)' });
        sStatus = 'error';
      }
    } catch (oError: any) {
      errors.push({ message: oError.message });
      sStatus = 'error';
    } finally {
      offBinding();
      offException();
      offCrash();
      offClosed();
      if (oPageOptions.page) {
        // reused tab (debugging): the next page gets its own reporter
        if (sReporterScript) {
          await oBrowser
            .send('Page.removeScriptToEvaluateOnNewDocument', { identifier: sReporterScript }, sessionId, 5000)
            .catch(() => undefined);
        }
      } else {
        await oBrowser.closePage(targetId);
      }
    }
    const oPage: TestPageResult = {
      name: sName,
      url: sUrl,
      status: sStatus,
      duration: Date.now() - tStart,
      tests,
      errors,
      warnings,
    };
    if (aCoverage.length) {
      pageCoverage.set(oPage, aCoverage);
    }
    return oPage;
  },

  logResult(oResult: ProjectTestResult) {
    const { tests, passed, failed } = oResult.totals;
    log(
      `${oResult.project}: ${passed}/${tests} passed${failed ? `, ${failed} failed` : ''} (${(oResult.duration / 1000).toFixed(1)}s)`,
      failed ? Level.ERROR : Level.LOG
    );
    for (const oPage of oResult.pages) {
      oPage.errors.forEach((e) =>
        log(
          `  ✗ ${oPage.name}: ${e.message}${e.location ? ` (${path.relative(Utils.getWorkspaceRootPath(), e.location.file)}:${e.location.line})` : ''}`,
          Level.ERROR
        )
      );
      for (const oTest of oPage.tests.filter((t) => t.status === 'failed')) {
        for (const oFailure of oTest.failures) {
          log(
            `  ✗ ${oPage.name} › ${oTest.module} › ${oTest.name}: ${oFailure.message}${oFailure.location ? ` (${path.relative(Utils.getWorkspaceRootPath(), oFailure.location.file)}:${oFailure.location.line})` : ''}`,
            Level.ERROR
          );
        }
      }
    }
  },

  /** Command: run the tests of a project (clicked folder or picked), or of every project with tests */
  async runCommand(oResource?: Uri, oExtra: { updateScreenshots?: boolean } = {}) {
    const sTitle = oExtra.updateScreenshots ? 'Update screenshots' : 'Run';
    const aProjects = await TestRunner.getTestProjects();
    if (!aProjects.length) {
      window.showInformationMessage('ui5-tools: no project has tests. Use "Tests > Add tests to project" first.');
      return;
    }
    let aSelected = aProjects;
    if (oResource) {
      aSelected = aProjects.filter((p) => p.fsPathBase === oResource.fsPath);
    } else if (aProjects.length > 1) {
      const oPicked = await window.showQuickPick(
        [
          { label: 'All projects', projects: aProjects },
          ...aProjects.map((p) => ({ label: p.folderName, description: p.namespace, projects: [p] })),
        ],
        { title: `ui5-tools > Tests > ${sTitle}`, ignoreFocusOut: true }
      );
      if (!oPicked) {
        return;
      }
      aSelected = oPicked.projects;
    }
    try {
      const aResults = await window.withProgress(
        {
          location: ProgressLocation.Notification,
          title: oExtra.updateScreenshots
            ? 'ui5-tools > Running tests, updating screenshots'
            : 'ui5-tools > Running tests',
          cancellable: true,
        },
        (progress, token) =>
          TestRunner.runExclusive(aSelected, {
            token,
            updateScreenshots: oExtra.updateScreenshots,
            onPage: (ui5Project, oPage) => progress.report({ message: `${ui5Project.folderName} › ${oPage.name}` }),
          })
      );
      const iFailed = aResults.reduce((n, r) => n + r.totals.failed, 0);
      const iTests = aResults.reduce((n, r) => n + r.totals.tests, 0);
      const aShots = aResults.flatMap((r) => r.pages.flatMap((p) => p.tests.flatMap((t) => t.screenshots ?? [])));
      const iUpdated = aShots.filter((s) => s.status === 'updated' || s.status === 'new').length;
      const sShots = oExtra.updateScreenshots
        ? `; ${iUpdated} screenshot baselines created or updated (review them in git)`
        : '';
      const sMessage = `ui5-tools: ${iTests - iFailed}/${iTests} tests passed${iFailed ? `, ${iFailed} failed` : ''}${sShots}`;
      if (iFailed) {
        const sShow = 'Show output';
        if ((await window.showErrorMessage(sMessage, sShow)) === sShow) {
          Log.showOutput();
        }
      } else {
        window.showInformationMessage(sMessage);
      }
    } catch (oError: any) {
      log(oError.message, Level.ERROR);
      window.showErrorMessage(`ui5-tools: ${oError.message}`);
    }
  },

  /** Runs the projects, waiting for a run of the same project in progress instead of overlapping it */
  async runExclusive(aProjects: Ui5Project[], oOptions: RunOptions = {}) {
    // waiting for the previous run can be cancelled too (Stop)
    let fnCancelled: () => void = () => undefined;
    const pCancelled = new Promise<void>((resolve) => (fnCancelled = resolve));
    const oCancel = oOptions.token?.onCancellationRequested(fnCancelled);
    if (oOptions.token?.isCancellationRequested) {
      fnCancelled();
    }
    await Promise.race([Promise.all(aProjects.map((p) => running.get(p)).filter(Boolean)), pCancelled]);
    oCancel?.dispose();
    if (oOptions.token?.isCancellationRequested) {
      return [];
    }
    const pRun = TestRunner.run(aProjects, oOptions);
    aProjects.forEach((p) =>
      running.set(
        p,
        pRun.then((r) => r.find((x) => x.project === p.folderName)).catch(() => undefined)
      )
    );
    try {
      return await pRun;
    } finally {
      aProjects.forEach((p) => running.delete(p));
    }
  },

  /** Status bar: results of the project of the active editor, otherwise of every project */
  async initStatusBar(subscriptions: { dispose(): unknown }[]) {
    statusBarItem = window.createStatusBarItem(StatusBarAlignment.Left, 99);
    subscriptions.push(
      statusBarItem,
      window.onDidChangeActiveTextEditor(() => TestRunner.updateStatusBar())
    );
    lastResults = await readResults();
    TestRunner.updateStatusBar();
  },

  /**
   * Status bar: always visible when the workspace has tests. Shows the latest run of the project of the active
   * editor (partial runs too, the results files keep only complete runs), otherwise the saved results of every
   * project; without results it offers to run them.
   */
  /** forget the cached projects with tests (tests added or removed) */
  invalidateStatusBar() {
    statusBarProjects = undefined;
    TestRunner.updateStatusBar();
  },

  async updateStatusBar() {
    if (!statusBarItem) {
      return;
    }
    const oItem = statusBarItem;
    // projects with tests, cached a few seconds (the status bar updates on every editor change)
    if (!statusBarProjects || Date.now() - statusBarProjects.time > 5000) {
      statusBarProjects = { time: Date.now(), projects: await TestRunner.getTestProjects() };
    }
    const aWithTests = statusBarProjects.projects;
    if (!aWithTests.length) {
      oItem.hide();
      return;
    }
    const sActive = window.activeTextEditor?.document.uri.fsPath;
    const oFound = sActive ? Finder.findUi5ProjectForFsPathSync(sActive) : undefined;
    const oActiveProject = oFound && aWithTests.includes(oFound) ? oFound : undefined;
    const aSaved = Object.values(lastResults?.projects ?? {});
    const oActive = oActiveProject
      ? (lastRuns.get(oActiveProject.folderName) ?? lastResults?.projects[oActiveProject.folderName])
      : undefined;
    const aShown = oActiveProject ? (oActive ? [oActive] : []) : aSaved;

    oItem.command = oActiveProject
      ? { title: 'Run tests', command: 'ui5-tools.menu.tests.run', arguments: [Uri.file(oActiveProject.fsPathBase)] }
      : 'ui5-tools.tests.run';
    if (!aShown.length) {
      oItem.text = '$(beaker) UI5 tests';
      oItem.tooltip = oActiveProject
        ? `No results of ${oActiveProject.folderName} yet: click to run its tests`
        : 'No results yet: click to run the UI5 tests';
      oItem.show();
      return;
    }
    const iTests = aShown.reduce((n, r) => n + r.totals.tests, 0);
    const iFailed = aShown.reduce((n, r) => n + r.totals.failed, 0);
    const bPartial = !!oActive && partialRuns.has(oActive);
    oItem.text = `$(beaker) ${iTests - iFailed}${iFailed ? ` $(error) ${iFailed}` : ' $(pass)'}`;
    oItem.tooltip = `UI5 tests${oActive ? ` of ${oActive.project}` : ' (every project)'}${bPartial ? ', last run (some tests only)' : ''}: ${
      iTests - iFailed
    }/${iTests} passed${iFailed ? `, ${iFailed} failed` : ''} (${new Date(
      (oActive ?? aShown[0]).finishedAt
    ).toLocaleTimeString()}). Click to run ${oActiveProject ? `the tests of ${oActiveProject.folderName}` : 'them'}.`;
    oItem.show();
  },
};
export default TestRunner;
