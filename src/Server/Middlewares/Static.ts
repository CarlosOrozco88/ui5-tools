import { NextFunction, Request, Response } from 'express';
import express from 'express';
import Ui5Project from '../../Project/Ui5Project';

export function createStaticMiddleware(staticPath: string) {
  return function ui5ProjectStatic(req: Request, res: Response, next: NextFunction) {
    express.static(staticPath, {
      maxAge: '0',
    })(req, res, next);
  };
}

/** Production mode: the folders left out of the build (ui5-tools.builder.excludeFolders) from the working folder */
export function createExcludedFoldersMiddleware(ui5Project: Ui5Project) {
  return function ui5ProjectExcludedFolders(req: Request, res: Response, next: NextFunction) {
    if (!ui5Project.isInExcludedFolder(decodeURIComponent(req.path))) {
      next();
      return;
    }
    express.static(ui5Project.fsPathWorking, {
      maxAge: '0',
    })(req, res, next);
  };
}
