import path from 'path';
import { eachMapping, TraceMap } from '@jridgewell/trace-mapping';

import Finder from '../Project/Finder';
import Fetch from '../Utils/Fetch';
import { urlPathToFile } from './StackMapper';

/**
 * Line coverage of the workspace sources from the precise coverage of the browser (V8 block coverage through the
 * Chrome DevTools Protocol): no instrumentation. TypeScript lines come from the inline source map of the code the
 * server transpiled on the fly.
 */

/** Profiler.takePreciseCoverage script entry */
export interface ScriptCoverage {
  url: string;
  functions: Array<{ ranges: Array<{ startOffset: number; endOffset: number; count: number }> }>;
}

/** line (1-based) -> execution count, by workspace file */
export type CoverageDetails = Map<string, Map<number, number>>;

export interface CoverageSummary {
  lines: number;
  covered: number;
  files: Array<{ file: string; lines: number; covered: number }>;
}

/** Execution count of every character: nested (later) ranges override their parents */
function characterCounts(sSource: string, oScript: ScriptCoverage) {
  const aCounts = new Int32Array(sSource.length);
  const aRanges = oScript.functions
    .flatMap((f) => f.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const { startOffset, endOffset, count } of aRanges) {
    aCounts.fill(count, Math.max(0, startOffset), Math.min(sSource.length, endOffset));
  }
  return aCounts;
}

function lineOffsets(sSource: string) {
  const aOffsets = [0];
  for (let i = 0; i < sSource.length; i++) {
    if (sSource.charCodeAt(i) === 10) {
      aOffsets.push(i + 1);
    }
  }
  return aOffsets;
}

/** Inline source map of a served script (data: URL), if any */
function inlineSourceMap(sSource: string) {
  const aMatch = sSource.match(/\/\/[#@]\s*sourceMappingURL=data:application\/json[^,]*;base64,([A-Za-z0-9+/=]+)\s*$/);
  if (!aMatch) {
    return undefined;
  }
  try {
    return new TraceMap(JSON.parse(Buffer.from(aMatch[1], 'base64').toString()));
  } catch (oError) {
    return undefined;
  }
}

/** Files that are not application code: tests, mock data/metadata */
function isExcluded(fsPath: string) {
  for (const ui5Project of Finder.ui5Projects.values()) {
    const sRelative = path.relative(ui5Project.fsPathWorking, fsPath);
    if (!sRelative.startsWith('..') && !path.isAbsolute(sRelative)) {
      const sFirst = sRelative.split(path.sep)[0];
      return sFirst === 'test' || sFirst === 'localService';
    }
  }
  return false;
}

/**
 * Line coverage of the workspace files executed in the pages (scripts of the development server only)
 */
export async function computeCoverage(
  aScripts: ScriptCoverage[],
  sOrigin: string,
  bProduction = false
): Promise<CoverageDetails> {
  const mDetails: CoverageDetails = new Map();
  const mSources: Map<string, string | undefined> = new Map();
  for (const oScript of aScripts) {
    let oUrl: URL;
    try {
      oUrl = new URL(oScript.url);
    } catch (oError) {
      continue;
    }
    if (oUrl.origin !== sOrigin || !oUrl.pathname.endsWith('.js')) {
      continue;
    }
    const fsJsPath = urlPathToFile(oUrl.pathname, bProduction);
    if (!fsJsPath || isExcluded(fsJsPath)) {
      continue;
    }
    // the code the browser ran: the server answers the same (TypeScript transpiled on the fly, cached)
    if (!mSources.has(oScript.url)) {
      const { status, body } = await Fetch.request(`${oUrl.origin}${oUrl.pathname}`).catch(() => ({
        status: 0,
        body: Buffer.alloc(0),
      }));
      mSources.set(oScript.url, status === 200 ? body.toString() : undefined);
    }
    const sSource = mSources.get(oScript.url);
    if (!sSource) {
      continue;
    }
    const aCounts = characterCounts(sSource, oScript);
    const aOffsets = lineOffsets(sSource);
    const oMap = inlineSourceMap(sSource);
    const sFile = oMap ? fsJsPath.replace(/\.js$/, '.ts') : fsJsPath;
    if (!mDetails.has(sFile)) {
      mDetails.set(sFile, new Map());
    }
    const mLines = mDetails.get(sFile)!;
    const add = (iLine: number, iCount: number) => mLines.set(iLine, Math.max(mLines.get(iLine) ?? 0, iCount));
    if (oMap) {
      eachMapping(oMap, (oMapping) => {
        if (oMapping.originalLine == null) {
          return;
        }
        const iOffset = (aOffsets[oMapping.generatedLine - 1] ?? 0) + oMapping.generatedColumn;
        add(oMapping.originalLine, aCounts[iOffset] ?? 0);
      });
    } else {
      aOffsets.forEach((iStart, iLine) => {
        const iEnd = aOffsets[iLine + 1] ?? sSource.length;
        const sLine = sSource.slice(iStart, iEnd);
        const iCode = sLine.search(/\S/);
        if (iCode < 0 || /^\s*(\/\/|\/\*|\*)/.test(sLine)) {
          return;
        }
        add(iLine + 1, aCounts[iStart + iCode] ?? 0);
      });
    }
  }
  return mDetails;
}

/** Merges the coverage of several pages (max count by line) */
export function mergeCoverage(aDetails: CoverageDetails[]): CoverageDetails {
  const mMerged: CoverageDetails = new Map();
  for (const mDetails of aDetails) {
    for (const [sFile, mLines] of mDetails) {
      if (!mMerged.has(sFile)) {
        mMerged.set(sFile, new Map());
      }
      const mTarget = mMerged.get(sFile)!;
      mLines.forEach((iCount, iLine) => mTarget.set(iLine, Math.max(mTarget.get(iLine) ?? 0, iCount)));
    }
  }
  return mMerged;
}

export function summarize(mDetails: CoverageDetails, sRoot: string): CoverageSummary {
  const files = [...mDetails.entries()]
    .map(([sFile, mLines]) => ({
      file: path.relative(sRoot, sFile).split(path.sep).join('/'),
      lines: mLines.size,
      covered: [...mLines.values()].filter((c) => c > 0).length,
    }))
    .sort((a, b) => a.file.localeCompare(b.file));
  return {
    lines: files.reduce((n, f) => n + f.lines, 0),
    covered: files.reduce((n, f) => n + f.covered, 0),
    files,
  };
}
