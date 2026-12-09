import { createProxyMiddleware } from 'http-proxy-middleware';
import Ui5Provider from '../../../Configurator/Ui5Provider';
import Config from '../../../Utils/ConfigVscode';
import Log from '../../../Utils/LogVscode';
import { ServerOptions } from '../../../Types/Types';
import { getFrameworkPath, isFrameworkPath } from './Middlewares';

const Gateway = {
  async set({ serverApp }: ServerOptions) {
    const targetUri = Config.server('resourcesUri') as string;

    if (targetUri) {
      try {
        await Ui5Provider.configureGWVersion(targetUri);
      } catch (oError) {
        // if it is not possible to update, continue as normal
      }
      const ui5Version = Config.general('ui5Version') as string;

      Log.server(`Creating resourcesProxy with ui5Version ${ui5Version} to Gateway ${targetUri}`);

      serverApp.use(
        createProxyMiddleware({
          pathRewrite(path) {
            // resources and test-resources of the UI5 version installed in the system
            const basePath = '/sap/public/bc/ui5_ui5/1';
            return `${basePath}${getFrameworkPath(path) ?? path}`;
          },
          pathFilter: (path) => isFrameworkPath(path),
          headers: {
            'cache-control': 'no-cache',
          },
          changeOrigin: true,
          autoRewrite: true,
          xfwd: true,
          logger: Log.newLogProviderProxy(),
          target: targetUri,
          secure: !!Config.server('resourcesSecure'),
        })
      );
    }
  },
};
export default Gateway;
