import { Express } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { window } from 'vscode';
import { Level, ServerOptions } from '../../../Types/Types';
import Config from '../../../Utils/ConfigVscode';
import Fetch from '../../../Utils/Fetch';
import Log from '../../../Utils/LogVscode';
import Utils from '../../../Utils/ExtensionVscode';
import { getUrlForFramework } from '../../../Utils/Ui5';
import { getFrameworkPath, isFrameworkPath } from './Middlewares';

const CDN = {
  set({ serverApp }: ServerOptions) {
    const framework = Utils.getFramework();
    const ui5Version = Config.general('ui5Version') as string;
    const targetUri = CDN.getTargetUri(framework, ui5Version);

    if (ui5Version) {
      Log.server(`Creating resourcesProxy with ui5Version ${ui5Version} to CDN ${targetUri}`);
      CDN.proxy(serverApp, targetUri, isFrameworkPath);
    }

    // Check for sap-ui-core.js in background, without delaying the server start
    const url = `${targetUri}resources/sap-ui-core.js`;
    Fetch.file(url).catch(() => {
      const sError = `Error: Unable to get sap-ui-core.js, framework ${framework} does not have ${ui5Version} available at CDN.`;

      Log.server(sError, Level.ERROR);
      window.showErrorMessage(sError);
    });
  },

  /**
   * Current CDN domains (ui5.sap.com / sdk.openui5.org). The former *.hana.ondemand.com domains redirect some
   * files (e.g. test-resources/sap/ui/qunit/testrunner.html) to them, which a proxy cannot follow transparently.
   */
  getTargetUri(framework: string, ui5Version: string) {
    return `${getUrlForFramework(framework)}/${ui5Version}/`;
  },

  /** Proxies the framework requests accepted by fnFilter to the CDN */
  proxy(serverApp: Express, targetUri: string, fnFilter: (sPath: string) => boolean) {
    serverApp.use(
      createProxyMiddleware({
        pathRewrite(path) {
          return getFrameworkPath(path) ?? path;
        },
        headers: {
          'cache-control': 'no-cache',
        },
        changeOrigin: true,
        autoRewrite: true,
        xfwd: true,
        logger: Log.newLogProviderProxy(),
        pathFilter: (path) => fnFilter(path),
        target: targetUri,
        secure: !!Config.server('resourcesSecure'),
      })
    );
  },
};
export default CDN;
