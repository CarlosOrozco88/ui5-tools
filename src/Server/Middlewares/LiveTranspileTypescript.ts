import { NextFunction, Request, Response } from 'express';
import path from 'path';
import { Uri, workspace } from 'vscode';

import Typescript from '../../Project/BuildSteps/Typescript';
import { Level } from '../../Types/Types';
import Log from '../../Utils/LogVscode';
import Ui5Project from '../../Project/Ui5Project';
import Server from '../Server';

/**
 * @param ui5Project project of the sources
 * @param fnServedPath folder the request path is relative to (default: the served folder of the project)
 */
export function liveTranspileTypescript(ui5Project: Ui5Project, fnServedPath = () => ui5Project.getServedPath()) {
  const TranspileTypescriptCache: Map<string, { mtime: number; code: string }> = new Map();

  return async function ui5ProjectLiveTranspileTypescript(req: Request, res: Response, next: NextFunction) {
    // without the query string (e.g. Component.js?v=1)
    const sInnerPath = req.path;

    const bServeProduction = Server.isStartedProduction();
    const bTranspile = sInnerPath.endsWith('.js') && !sInnerPath.endsWith('-preload.js');

    if (bServeProduction || !bTranspile) {
      next();
      return;
    }
    const fsServedPath = fnServedPath();
    const fsPathJs = path.join(fsServedPath, req.path);
    const fsPathTs = fsPathJs.replace(/\.js$/, '.ts');
    const uriTs = Uri.file(fsPathTs);

    let stat;
    try {
      stat = await workspace.fs.stat(uriTs);
    } catch (error) {
      // no .ts source for this .js: plain javascript, served by the static middleware
      next();
      return;
    }

    try {
      const cachedResource = TranspileTypescriptCache.get(fsPathTs);
      let response = cachedResource?.code ?? '';
      if (!cachedResource || stat.mtime > cachedResource.mtime) {
        // absolute file URI as source: debuggers (VS Code js-debug) map it to the workspace file directly
        const babelified = await Typescript.transpileUri(uriTs, {
          sourceMaps: 'inline',
          sourceFileName: uriTs.toString(),
        });
        response = babelified?.code ?? '';
        TranspileTypescriptCache.set(fsPathTs, { mtime: stat.mtime, code: response });
        Log.server(`LiveTranspileTypescript: ${fsPathTs} transpiled successfully`, Level.INFO);
      }

      res.type('application/javascript').send(response);
    } catch (error: any) {
      Log.server(`LiveTranspileTypescript: ${error.message}`, Level.ERROR);
      next();
    }
  };
}
