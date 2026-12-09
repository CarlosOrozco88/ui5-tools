import fs from 'fs';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import Finder from '../../Project/Finder';
import Ui5Project from '../../Project/Ui5Project';
import { getFrameworkPath } from '../Proxy/Resources/Middlewares';
import { liveTranspileTypescript } from './LiveTranspileTypescript';

/** `/test-resources/<namespace path>/` of a project */
export function getTestResourcesPrefix(ui5Project: Ui5Project) {
  return `/test-resources/${ui5Project.namespace.split('.').join('/')}/`;
}

/** Project whose test-resources contain this framework path (the deepest namespace wins) */
export function findTestResourcesProject(sFrameworkPath: string): Ui5Project | undefined {
  let oFound: Ui5Project | undefined;
  for (const ui5Project of Finder.ui5Projects.values()) {
    const sPrefix = getTestResourcesPrefix(ui5Project);
    if (sFrameworkPath.startsWith(sPrefix) && (!oFound || sPrefix.length > getTestResourcesPrefix(oFound).length)) {
      oFound = ui5Project;
    }
  }
  return oFound;
}

/**
 * Serves the test folder of every project at `.../test-resources/<namespace path>/` (UI5 CLI convention), relative
 * to any resources base: the UI5 Test Starter resolves the test modules as `<resources>/../test-resources/...`.
 * The project is looked up on every request, so projects added or removed later are served too.
 * TypeScript tests are transpiled on the fly.
 */
/** First page of a debug run of the tests: an empty page of the server origin for the debugger to attach to */
export const DEBUG_START_PATH = '/ui5-tools-debug-start';

/** Test folder served for a project: the built one in production mode, unless the build leaves it out */
export function getTestFolder(ui5Project: Ui5Project, bServeProduction = false): string {
  const sServed = path.join(ui5Project.getServedPath(bServeProduction), 'test');
  return bServeProduction && !fs.existsSync(sServed) ? path.join(ui5Project.fsPathWorking, 'test') : sServed;
}

export function createTestResourcesMiddleware(bServeProduction = false) {
  const mTypescript: Map<Ui5Project, ReturnType<typeof liveTranspileTypescript>> = new Map();

  return function ui5ToolsTestResources(req: Request, res: Response, next: NextFunction) {
    if (req.path === DEBUG_START_PATH) {
      res
        .type('html')
        .send('<!DOCTYPE html><title>UI5 tests</title><p style="font-family:sans-serif">Starting the debugger…</p>');
      return;
    }
    const sFrameworkPath = getFrameworkPath(req.path);
    const ui5Project = sFrameworkPath ? findTestResourcesProject(sFrameworkPath) : undefined;
    if (!sFrameworkPath || !ui5Project) {
      next();
      return;
    }
    const sTestFolder = getTestFolder(ui5Project, bServeProduction);
    let typescriptTest = mTypescript.get(ui5Project);
    if (!typescriptTest) {
      typescriptTest = liveTranspileTypescript(ui5Project, () => sTestFolder);
      mTypescript.set(ui5Project, typescriptTest);
    }
    const sOriginalUrl = req.url;
    const sQuery = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    req.url = `/${sFrameworkPath.slice(getTestResourcesPrefix(ui5Project).length)}${sQuery}`;
    const restore = () => {
      req.url = sOriginalUrl;
    };
    express.static(sTestFolder, { maxAge: '0' })(req, res, (oError?: unknown) => {
      if (oError) {
        restore();
        next(oError);
        return;
      }
      typescriptTest(req, res, () => {
        restore();
        next();
      });
    });
  };
}
