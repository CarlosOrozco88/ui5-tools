import path from 'path';
import { Uri, workspace } from 'vscode';
import Utils from '../Utils/ExtensionVscode';
import type { ScreenshotResult } from './Screenshots';

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'todo';

export interface SourceLocation {
  /** file of the workspace (TypeScript source when the code was transpiled) */
  file: string;
  /** 1-based */
  line: number;
  /** 1-based */
  column: number;
}

export interface AssertionFailure {
  message: string;
  actual?: string;
  expected?: string;
  /** stack of the assertion, URLs mapped to workspace files */
  stack?: string;
  location?: SourceLocation;
}

export interface TestCaseResult {
  module: string;
  name: string;
  status: TestStatus;
  duration: number;
  failures: AssertionFailure[];
  /** assert.screenshot results of the test */
  screenshots?: ScreenshotResult[];
}

export interface TestPageResult {
  /** test name of the suite, e.g. unit/unitTests */
  name: string;
  url: string;
  status: 'passed' | 'failed' | 'error' | 'timeout';
  duration: number;
  tests: TestCaseResult[];
  /** page errors that make the page fail (load errors, timeouts, crashes, no tests run) */
  errors: AssertionFailure[];
  /**
   * uncaught errors of a page whose tests finished (e.g. rejected promises of the app): QUnit decides the result,
   * as in the browser test runner; kept for diagnosis
   */
  warnings?: AssertionFailure[];
}

export interface ProjectTestResult {
  project: string;
  namespace: string;
  /** project folder relative to the workspace */
  folder: string;
  finishedAt: string;
  duration: number;
  status: 'passed' | 'failed';
  totals: { tests: number; passed: number; failed: number; skipped: number };
  pages: TestPageResult[];
  /** line coverage of the application code (runs with coverage) */
  coverage?: { lines: number; covered: number; files: Array<{ file: string; lines: number; covered: number }> };
}

/** Latest result of every project (a run of some projects keeps the others) */
export interface TestResultsFile {
  version: 1;
  updatedAt: string;
  projects: Record<string, ProjectTestResult>;
}

export function getResultsFolder() {
  return path.join(Utils.getWorkspaceRootPath(), '.ui5-tools');
}

/** Totals; a page that failed without failed tests (load error, timeout, crash) counts as one failed test */
export function totalsOf(pages: TestPageResult[]) {
  const aTests = pages.flatMap((p) => p.tests);
  const iPageErrors = pages.filter((p) => p.errors.length && !p.tests.some((t) => t.status === 'failed')).length;
  return {
    tests: aTests.length + iPageErrors,
    passed: aTests.filter((t) => t.status === 'passed').length,
    failed: aTests.filter((t) => t.status === 'failed').length + iPageErrors,
    skipped: aTests.filter((t) => t.status === 'skipped' || t.status === 'todo').length,
  };
}

async function writeFile(fsPath: string, sContent: string) {
  await workspace.fs.createDirectory(Uri.file(path.dirname(fsPath)));
  await workspace.fs.writeFile(Uri.file(fsPath), Buffer.from(sContent));
}

export async function readResults(): Promise<TestResultsFile> {
  try {
    const sJson = Buffer.from(
      await workspace.fs.readFile(Uri.file(path.join(getResultsFolder(), 'test-results.json')))
    ).toString();
    const oResults = JSON.parse(sJson);
    if (oResults?.version === 1) {
      return oResults;
    }
  } catch (oError) {
    // first run
  }
  return { version: 1, updatedAt: new Date().toISOString(), projects: {} };
}

function formatLocation(oLocation?: SourceLocation) {
  if (!oLocation) {
    return '';
  }
  const sFile = path.relative(Utils.getWorkspaceRootPath(), oLocation.file).split(path.sep).join('/');
  return `${sFile}:${oLocation.line}:${oLocation.column}`;
}

const SHOT_ICONS: Record<string, string> = { match: '✓', new: '＋', updated: '↻', diff: '✗', error: '✗' };

function hasValue(sValue?: string) {
  return sValue !== undefined && sValue !== 'null' && sValue !== 'undefined';
}

/** Short, readable summary (for people and AI agents) */
export function toMarkdown(oResults: TestResultsFile): string {
  const aProjects = Object.values(oResults.projects).sort((a, b) => a.project.localeCompare(b.project));
  const aLines: string[] = ['# UI5 test results', '', `Updated ${oResults.updatedAt}`, ''];
  for (const oProject of aProjects) {
    const { tests, passed, failed, skipped } = oProject.totals;
    const sCoverage = oProject.coverage?.lines
      ? `, coverage ${Math.round((100 * oProject.coverage.covered) / oProject.coverage.lines)}% (${oProject.coverage.covered}/${oProject.coverage.lines} lines)`
      : '';
    aLines.push(
      `## ${oProject.status === 'passed' ? '✓' : '✗'} ${oProject.project} — ${passed}/${tests} passed${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} skipped` : ''}${sCoverage} (${oProject.finishedAt})`
    );
    for (const oPage of oProject.pages) {
      for (const oError of oPage.errors) {
        aLines.push(
          `- ✗ ${oPage.name}: ${oError.message}${oError.location ? ` (${formatLocation(oError.location)})` : ''}`
        );
      }
      for (const oTest of oPage.tests.filter((t) => t.status === 'failed')) {
        aLines.push(`- ✗ ${oPage.name} › ${oTest.module} › ${oTest.name}`);
        for (const oFailure of oTest.failures) {
          // multi-line messages (e.g. screenshots) stay inside the list item
          const sMessage = oFailure.message.replace(/\n/g, '\n    ');
          aLines.push(`  - ${sMessage}${oFailure.location ? ` (${formatLocation(oFailure.location)})` : ''}`);
          if (hasValue(oFailure.expected) || hasValue(oFailure.actual)) {
            aLines.push(`    expected: ${oFailure.expected} · actual: ${oFailure.actual}`);
          }
        }
      }
    }
    // screenshots that need a look (diffs: open the images)
    const aShots = oProject.pages.flatMap((oPage) =>
      oPage.tests.flatMap((oTest) =>
        (oTest.screenshots ?? [])
          .filter((oShot) => oShot.status !== 'match' || oShot.warnings.length)
          .map((oShot) => ({ oPage, oTest, oShot }))
      )
    );
    if (aShots.length) {
      aLines.push('', '### Screenshots', '');
      for (const { oPage, oTest, oShot } of aShots) {
        const sRatio = oShot.diffRatio !== undefined ? `, ${(oShot.diffRatio * 100).toFixed(4)}% pixels differ` : '';
        aLines.push(
          `- ${SHOT_ICONS[oShot.status]} ${oShot.status} "${oShot.name}" (${oPage.name} › ${oTest.module} › ${oTest.name})${sRatio}`
        );
        aLines.push(
          `  - baseline: ${oShot.baseline}${oShot.actual ? ` · actual: ${oShot.actual}` : ''}${oShot.diff ? ` · diff: ${oShot.diff}` : ''}`
        );
        for (const sLine of (oShot.layoutDiff ?? []).slice(0, 10)) {
          aLines.push(`  - layout: ${sLine}`);
        }
        if ((oShot.layoutDiff?.length ?? 0) > 10) {
          aLines.push(`  - layout: … ${(oShot.layoutDiff?.length ?? 0) - 10} more in test-results.json`);
        }
        if (oShot.status === 'error' && oShot.message) {
          aLines.push(`  - ${oShot.message.split('\n')[0]}`);
        }
        for (const sWarning of oShot.warnings) {
          aLines.push(`  - warning: ${sWarning}`);
        }
      }
    }
    aLines.push('');
  }
  return aLines.join('\n');
}

function xml(sValue: string | number) {
  return String(sValue).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** JUnit XML (CI tools) */
export function toJUnit(oResults: TestResultsFile): string {
  const aOut = ['<?xml version="1.0" encoding="UTF-8"?>', '<testsuites>'];
  for (const oProject of Object.values(oResults.projects)) {
    for (const oPage of oProject.pages) {
      const aTests = oPage.tests;
      const iFailures = aTests.filter((t) => t.status === 'failed').length;
      aOut.push(
        `  <testsuite name="${xml(`${oProject.project}/${oPage.name}`)}" tests="${aTests.length + oPage.errors.length}" failures="${iFailures}" errors="${oPage.errors.length}" skipped="${aTests.filter((t) => t.status !== 'passed' && t.status !== 'failed').length}" time="${(oPage.duration / 1000).toFixed(3)}" timestamp="${xml(oProject.finishedAt)}">`
      );
      for (const oTest of aTests) {
        aOut.push(
          `    <testcase classname="${xml(`${oProject.project}.${oTest.module}`)}" name="${xml(oTest.name)}" time="${(oTest.duration / 1000).toFixed(3)}">`
        );
        if (oTest.status === 'failed') {
          for (const oFailure of oTest.failures) {
            aOut.push(`      <failure message="${xml(oFailure.message)}">${xml(oFailure.stack ?? '')}</failure>`);
          }
        } else if (oTest.status !== 'passed') {
          aOut.push('      <skipped/>');
        }
        aOut.push('    </testcase>');
      }
      for (const oError of oPage.errors) {
        aOut.push(`    <testcase classname="${xml(oProject.project)}" name="${xml(`${oPage.name} (page)`)}" time="0">`);
        aOut.push(`      <error message="${xml(oError.message)}">${xml(oError.stack ?? '')}</error>`);
        aOut.push('    </testcase>');
      }
      aOut.push('  </testsuite>');
    }
  }
  aOut.push('</testsuites>', '');
  return aOut.join('\n');
}

/** Merges the project results into .ui5-tools/test-results.json (+ .md and junit.xml) */
export async function saveResults(aProjects: ProjectTestResult[]): Promise<TestResultsFile> {
  const oResults = await readResults();
  for (const oProject of aProjects) {
    oResults.projects[oProject.project] = oProject;
  }
  oResults.updatedAt = new Date().toISOString();
  const sFolder = getResultsFolder();
  // the folder ignores itself: no need to touch the project .gitignore
  await writeFile(path.join(sFolder, '.gitignore'), '*\n');
  await writeFile(path.join(sFolder, 'test-results.json'), JSON.stringify(oResults, undefined, 2));
  await writeFile(path.join(sFolder, 'test-results.md'), toMarkdown(oResults));
  await writeFile(path.join(sFolder, 'junit.xml'), toJUnit(oResults));
  return oResults;
}
