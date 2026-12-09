import { ServerOptions } from '../Types/Types';
import Server from './Server';
import { cacheBusterIndex, cacheBusterMiddleware } from './Middlewares/Cachebuster';
import { liveTranspileTypescript } from './Middlewares/LiveTranspileTypescript';
import Ui5Project from '../Project/Ui5Project';
import { createExcludedFoldersMiddleware, createStaticMiddleware } from './Middlewares/Static';
import { createTestResourcesMiddleware, findTestResourcesProject } from './Middlewares/TestResources';
import { setProjectTestResourcesResolver } from './Proxy/Resources/Middlewares';

const Projects = {
  async serve(oConfigParams: ServerOptions): Promise<void> {
    const { ui5Projects = [] } = oConfigParams;
    // tests of every project at .../test-resources/<namespace path>/ (UI5 Test Starter), excluded from the proxies
    setProjectTestResourcesResolver((sFrameworkPath) => !!findTestResourcesProject(sFrameworkPath));
    oConfigParams.serverApp.use(createTestResourcesMiddleware(oConfigParams.bServeProduction));
    // Static serve all apps
    for (const ui5Project of ui5Projects) {
      await this.serveProject(ui5Project, oConfigParams);
    }
  },

  async serveProject(ui5Project: Ui5Project, oConfigParams = Server.getServerOptions()) {
    const staticPath = ui5Project.getServedPath(oConfigParams?.bServeProduction);

    const ui5ProjectCacheBusterMiddleware = cacheBusterMiddleware();
    const ui5TypeScriptMiddleware = liveTranspileTypescript(ui5Project);
    const ui5StaticMiddleware = createStaticMiddleware(staticPath);
    const aMiddlewares = [ui5ProjectCacheBusterMiddleware, ui5StaticMiddleware];
    if (oConfigParams?.bServeProduction) {
      // tests and mock data are not built: served from the working folder
      aMiddlewares.push(createExcludedFoldersMiddleware(ui5Project));
    }
    aMiddlewares.push(ui5TypeScriptMiddleware);

    oConfigParams?.serverApp?.use(ui5Project.serverPath, ...aMiddlewares);
    const bCacheBuster = Server.isCachebusterOn();
    if (bCacheBuster) {
      const ui5ProjectCacheBusterIndex = cacheBusterIndex(ui5Project);
      oConfigParams?.serverApp?.get(
        `${ui5Project.serverPath}/sap-ui-cachebuster-info.json`,
        ui5ProjectCacheBusterIndex
      );
    }
  },

  unserveProject(ui5Project: Ui5Project, oConfigParams = Server.getServerOptions()) {
    // Express 5: app.router (app._router no longer exists)
    const routes: Array<any> = oConfigParams?.serverApp?.router?.stack ?? [];
    const sCacheBusterPath = `${ui5Project.serverPath}/sap-ui-cachebuster-info.json`;
    for (let i = routes.length - 1; i >= 0; i--) {
      const layer = routes[i];
      // app.use(serverPath, ...middlewares) adds a layer per middleware; app.get(...) adds a route layer
      const bProjectMiddleware = layer.rawPath === ui5Project.serverPath && !!layer.name?.startsWith('ui5Project');
      const bProjectRoute =
        layer.route?.path === sCacheBusterPath &&
        layer.route.stack.some((oHandler: any) => oHandler.name?.startsWith('ui5Project'));
      if (bProjectMiddleware || bProjectRoute) {
        routes.splice(i, 1);
      }
    }
  },
};
export default Projects;
