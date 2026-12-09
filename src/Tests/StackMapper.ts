import path from 'path';
import { Uri, workspace } from 'vscode';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';

import Finder from '../Project/Finder';
import Typescript from '../Project/BuildSteps/Typescript';
import { getTestResourcesPrefix, findTestResourcesProject, getTestFolder } from '../Server/Middlewares/TestResources';
import { getFrameworkPath } from '../Server/Proxy/Resources/Middlewares';
import Utils from '../Utils/ExtensionVscode';
import { SourceLocation } from './Results';

/** Source maps of the TypeScript files transpiled on the fly, by file and modification time */
const traceMaps: Map<string, { mtime: number; map: TraceMap }> = new Map();

async function stat(fsPath: string) {
  try {
    return await workspace.fs.stat(Uri.file(fsPath));
  } catch (oError) {
    return undefined;
  }
}

/** Workspace file served at a URL path of the development server, undefined for framework files */
export function urlPathToFile(sPathname: string, bServeProduction = false): string | undefined {
  const sDecoded = decodeURIComponent(sPathname);
  const sFrameworkPath = getFrameworkPath(sDecoded);
  if (sFrameworkPath?.startsWith('/test-resources/')) {
    const oProject = findTestResourcesProject(sFrameworkPath);
    if (!oProject) {
      return undefined;
    }
    const sRest = sFrameworkPath.slice(getTestResourcesPrefix(oProject).length);
    return path.join(getTestFolder(oProject, bServeProduction), ...sRest.split('/'));
  }
  if (sFrameworkPath) {
    return undefined;
  }
  let oFound: { project: ReturnType<typeof Finder.ui5Projects.get>; length: number } | undefined;
  for (const oProject of Finder.ui5Projects.values()) {
    const sBase = oProject.serverPath.endsWith('/') ? oProject.serverPath : `${oProject.serverPath}/`;
    if (sDecoded.startsWith(sBase) && (!oFound || sBase.length > oFound.length)) {
      oFound = { project: oProject, length: sBase.length };
    }
  }
  if (!oFound?.project) {
    return undefined;
  }
  const sRelative = sDecoded.slice(oFound.length);
  const bWorking = !bServeProduction || oFound.project.isInExcludedFolder(sRelative);
  return path.join(oFound.project.getServedPath(!bWorking), ...sRelative.split('/'));
}

/**
 * Source position of a served file position: the .js itself, or its .ts source through the source map of the
 * same on-the-fly transpilation the server does
 */
async function toSource(fsJsPath: string, line: number, column: number): Promise<SourceLocation | undefined> {
  if (await stat(fsJsPath)) {
    return { file: fsJsPath, line, column };
  }
  const fsTsPath = fsJsPath.replace(/\.js$/, '.ts');
  const oStat = fsTsPath !== fsJsPath ? await stat(fsTsPath) : undefined;
  if (!oStat) {
    return undefined;
  }
  let oCached = traceMaps.get(fsTsPath);
  if (!oCached || oCached.mtime !== oStat.mtime) {
    const babelified = await Typescript.transpileUri(Uri.file(fsTsPath), { sourceMaps: true });
    if (!babelified?.map) {
      return { file: fsTsPath, line, column };
    }
    oCached = { mtime: oStat.mtime, map: new TraceMap(babelified.map as any) };
    traceMaps.set(fsTsPath, oCached);
  }
  const oOriginal = originalPositionFor(oCached.map, { line, column: Math.max(column - 1, 0) });
  if (oOriginal.line === null) {
    return { file: fsTsPath, line, column };
  }
  return { file: fsTsPath, line: oOriginal.line, column: (oOriginal.column ?? 0) + 1 };
}

/**
 * Maps the URLs of a browser stack to workspace files (TypeScript sources when transpiled).
 * Returns the rewritten stack and the first location in a workspace file (the assertion or error line).
 */
export async function mapStack(
  sStack: string,
  sOrigin: string,
  bServeProduction = false
): Promise<{ stack: string; location?: SourceLocation }> {
  const sRoot = Utils.getWorkspaceRootPath();
  let oLocation: SourceLocation | undefined;
  const aParts: string[] = [];
  let iLast = 0;
  const oRegex = /(https?:\/\/[^\s()]+?):(\d+):(\d+)/g;
  for (const aMatch of sStack.matchAll(oRegex)) {
    const [sAll, sUrl, sLine, sColumn] = aMatch;
    let sReplacement = sAll;
    try {
      const oUrl = new URL(sUrl);
      if (oUrl.origin === sOrigin) {
        const fsPath = urlPathToFile(oUrl.pathname, bServeProduction);
        const oSource = fsPath ? await toSource(fsPath, Number(sLine), Number(sColumn)) : undefined;
        if (oSource) {
          oLocation = oLocation ?? oSource;
          sReplacement = `${path.relative(sRoot, oSource.file)}:${oSource.line}:${oSource.column}`;
        }
      }
    } catch (oError) {
      // not a URL: kept as is
    }
    aParts.push(sStack.slice(iLast, aMatch.index), sReplacement);
    iLast = (aMatch.index ?? 0) + sAll.length;
  }
  aParts.push(sStack.slice(iLast));
  return { stack: aParts.join(''), location: oLocation };
}
