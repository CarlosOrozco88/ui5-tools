import express, { Express } from 'express';
import path from 'path';
import { Uri, workspace } from 'vscode';
import Ui5Provider from '../../../Configurator/Ui5Provider';
import { Level, ServerOptions } from '../../../Types/Types';
import Config from '../../../Utils/ConfigVscode';
import Log from '../../../Utils/LogVscode';
import Utils from '../../../Utils/ExtensionVscode';
import { getFrameworkPath, isFrameworkPath, removeCacheBusterString } from './Middlewares';
import CDN from './CDN';

const Runtime = {
  async set({ serverApp }: ServerOptions) {
    const ui5Version = Config.general('ui5Version') as string;
    Log.server(`Loading SAPUI5 ${ui5Version} Runtime`);

    const runtimeFsPath = Utils.getRuntimeFsPath(true);

    try {
      const uri = Uri.file(runtimeFsPath);
      await workspace.fs.stat(uri);
    } catch (oError) {
      Log.server(`SAPUI5 ${ui5Version} Runtime not found. Starting download...`, Level.WARNING);
      await Runtime.downloadRuntime(ui5Version);
    }

    const staticExpress = express.static(runtimeFsPath, {
      maxAge: '0',
      cacheControl: false,
    });
    serverApp.use(['/resources', '/*path/resources'], (req, res, next) => {
      removeCacheBusterString(req, res, next);

      if (req.originalUrl.split('/resources').length > 2) {
        req.url = req.originalUrl.slice(req.originalUrl.indexOf('/resources/') + 10, req.originalUrl.length);
      }

      staticExpress(req, res, next);
    });

    await Runtime.setTestResources(serverApp, ui5Version);
  },

  /**
   * test-resources (e.g. the QUnit test runner used by qunit-redirect.js): from the downloaded runtime when it
   * contains them, otherwise from the SAPUI5 CDN of the same version
   */
  async setTestResources(serverApp: Express, ui5Version: string) {
    const testResourcesFsPath = path.join(Utils.getRuntimeFsPath(false), 'test-resources');
    try {
      await workspace.fs.stat(Uri.file(testResourcesFsPath));
    } catch (oError) {
      Log.server(`SAPUI5 ${ui5Version} Runtime has no test-resources, using the CDN for them`);
      CDN.proxy(serverApp, CDN.getTargetUri('sapui5', ui5Version), (sPath) => {
        return isFrameworkPath(sPath) && getFrameworkPath(sPath.split('?')[0])?.startsWith('/test-resources/') === true;
      });
      return;
    }
    const staticTestResources = express.static(testResourcesFsPath, { maxAge: '0', cacheControl: false });
    serverApp.use(['/test-resources', '/*path/test-resources'], (req, res, next) => {
      if (!isFrameworkPath(req.originalUrl)) {
        next();
        return;
      }
      req.url = (getFrameworkPath(req.originalUrl) ?? req.url).slice('/test-resources'.length);
      staticTestResources(req, res, next);
    });
  },

  async downloadRuntime(ui5Version: string) {
    const versions = await Ui5Provider.getRuntimeVersions();
    const major = versions.find((v) => ui5Version.indexOf(v.version) === 0);
    if (!major) {
      const sMessage = Log.server(`Selected SAPUI5 version ${ui5Version} is not available`, Level.ERROR);
      throw new Error(sMessage);
    }
    const minor = major.patches.find((v) => ui5Version === v.version);
    if (!minor) {
      const sMessage = Log.server(`Selected SAPUI5 version ${ui5Version} is not available`, Level.ERROR);
      throw new Error(sMessage);
    }
    await Ui5Provider.downloadRuntime(minor);
  },
};
export default Runtime;
