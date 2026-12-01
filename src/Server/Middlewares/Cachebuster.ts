import path from 'path';
import { FileStat, RelativePattern, workspace } from 'vscode';
import { NextFunction, Request, Response } from 'express';
import Ui5Project from '../../Project/Ui5Project';
import Finder from '../../Project/Finder';
import Server from '../Server';

function formatDateToString(date: Date) {
  return (
    date.getFullYear().toString() +
    (date.getMonth() + 1).toString().padStart(2, '0') +
    date.getDate().toString().padStart(2, '0') +
    date.getHours().toString().padStart(2, '0') +
    date.getMinutes().toString().padStart(2, '0') +
    date.getSeconds().toString().padStart(2, '0')
  );
}

/**
 * Cachebuster info (served path relative to the project -> modification date) by served folder (working or dist).
 * Computed on the first request and dropped by the workspace watcher when something changes in that folder.
 */
const cacheBusterInfo: Map<string, Promise<Record<string, string>>> = new Map();

/** true if sPath is sFolder or is inside it */
function isInside(sPath: string, sFolder: string) {
  const sRelative = path.relative(sFolder, sPath);
  return sRelative === '' || (!sRelative.startsWith('..') && !path.isAbsolute(sRelative));
}

/**
 * Drops the cached cachebuster info of the served folders affected by a change in fsPath (a file or folder inside
 * them, or a parent folder that was deleted). Called by the workspace watcher for every event.
 */
export function invalidateCacheBuster(fsPath: string) {
  const sPath = path.resolve(fsPath);
  for (const sServedPath of cacheBusterInfo.keys()) {
    if (isInside(sPath, sServedPath) || isInside(sServedPath, sPath)) {
      cacheBusterInfo.delete(sServedPath);
    }
  }
}

async function computeCacheBusterInfo(ui5Project: Ui5Project, fsServedPath: string) {
  const oInfo: Record<string, string> = {};
  const aUris = await workspace.findFiles(new RelativePattern(fsServedPath, `**/*`));
  const aTimes: Array<Thenable<FileStat>> = [];
  const aPaths = aUris.map((oUri) => {
    aTimes.push(workspace.fs.stat(oUri));
    return Finder.fsPathToServerPath(oUri.fsPath).replace('.ts', '.js').replace('.less', '.css');
  });
  const aTimesRes = await Promise.all(aTimes);
  aTimesRes.forEach((oTime, i) => {
    const sPath = aPaths[i].replace(`${ui5Project.serverPath}/`, '');
    // x.less and x.css (or x.ts and x.js) share the served path: keep the latest date
    const sDate = formatDateToString(new Date(oTime.mtime));
    if (!oInfo[sPath] || sDate > oInfo[sPath]) {
      oInfo[sPath] = sDate;
    }
  });
  return oInfo;
}

function getCacheBusterInfo(ui5Project: Ui5Project, fsServedPath: string) {
  const sKey = path.resolve(fsServedPath);
  let pInfo = cacheBusterInfo.get(sKey);
  if (!pInfo) {
    // the promise is cached, so simultaneous requests share a single scan
    pInfo = computeCacheBusterInfo(ui5Project, fsServedPath);
    cacheBusterInfo.set(sKey, pInfo);
    pInfo.catch(() => {
      if (cacheBusterInfo.get(sKey) === pInfo) {
        cacheBusterInfo.delete(sKey);
      }
    });
  }
  return pInfo;
}

export function cacheBusterIndex(ui5Project: Ui5Project) {
  // (re)served project: start from a fresh scan
  invalidateCacheBuster(ui5Project.fsPathWorking);
  invalidateCacheBuster(ui5Project.fsPathDist);

  return async function ui5ProjectCacheBusterIndex(req: Request, res: Response) {
    const bServeProduction = Server.isStartedProduction();
    const fsServedPath = ui5Project.getServedPath(bServeProduction);
    const oCacheBuster: Record<string, string> = {
      tokenUi5RepositoryScope: String(new Date().getTime()),
      ...(await getCacheBusterInfo(ui5Project, fsServedPath)),
    };
    res.set('Cache-control', 'no-cache');

    const sCacheBuster = JSON.stringify(oCacheBuster, null, 2);
    res.send(sCacheBuster);
  };
}

export function cacheBusterMiddleware() {
  return async function ui5ProjectCacheBusterMiddleware(req: Request, res: Response, next: NextFunction) {
    const bCacheBuster = Server.isCachebusterOn();
    if (bCacheBuster) {
      const oRegex = new RegExp('(/~).*(~)', 'g');
      if (oRegex.test(req.originalUrl)) {
        req.originalUrl = req.originalUrl.replace(oRegex, '');
        req.url = req.url.replace(oRegex, '');
        // Will save cache for local sources with same timestamp 8h
        res.set('Cache-control', 'public, max-age=28800');
      }
    }
    next();
  };
}
