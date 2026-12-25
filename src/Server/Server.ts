import { env, Uri, window } from 'vscode';

import express from 'express';

import http from 'http';
import https from 'https';

import Projects from './Projects';
import LiveServer from './LiveServer';
import StatusBar from '../StatusBar/StatusBar';
import Utils from '../Utils/ExtensionVscode';
import Log from '../Utils/LogVscode';
import Config from '../Utils/ConfigVscode';
import OdataProxy from './Proxy/Odata';
import ResourcesProxy from './Proxy/Resources';
import IndexUI5Tools from './Index/UI5Tools';
import IndexLaunchpad from './Index/Launchpad';
import ejs from 'ejs';
import { findFreePort, terminateServer } from '../Utils/Net';
import { ServerParameter, ServerOptions, ServerMode, ServerStatus, Protocols, Level } from '../Types/Types';
import { timeoutMiddleware } from './Middlewares/Timeout';
import Finder from '../Project/Finder';
import type Ui5Project from '../Project/Ui5Project';
import TsInterfaceGenerator from './TsInterfaceGenerator';

let serverApp: express.Express;
let server: https.Server | http.Server;
let status: ServerStatus = ServerStatus.STOPPED;
let serverMode: ServerMode = ServerMode.DEV;
let oConfigParams: ServerOptions | undefined;

const Server = {
  async startDevelopment(oParameters?: ServerParameter): Promise<void> {
    await this.stopAll();

    serverMode = ServerMode.DEV;
    try {
      await this.start(oParameters);
    } catch (e) {
      this.stopAll();
    }
    return;
  },

  /**
   * Starts server in production mode (serving distFolder)
   * @param {object} object params
   */
  async startProduction(oParameters?: ServerParameter): Promise<void> {
    await this.stopAll();

    serverMode = ServerMode.PROD;
    try {
      await this.start(oParameters);
    } catch (e) {
      this.stopAll();
    }
    return;
  },

  /**
   * Start server
   * @param {object} object params
   */
  async start(oParameters?: ServerParameter): Promise<void> {
    if (status === ServerStatus.STOPPED) {
      Log.server('Starting...');
      try {
        serverApp = express();
        serverApp.set('view engine', 'ejs');
        serverApp.disable('x-powered-by');

        serverApp.engine('ejs', ejs.renderFile);

        status = ServerStatus.STARTING;
        StatusBar.startingText();

        const bServeProduction = serverMode === ServerMode.PROD;
        const sServerMode = bServeProduction ? ServerMode.PROD : ServerMode.DEV;

        const ui5Projects = await Finder.getAllUI5ProjectsArray();

        const protocol = Config.server('protocol') as keyof typeof Protocols;
        const newConfigParams = {
          serverApp: serverApp,
          ui5Projects: ui5Projects,
          bServeProduction: bServeProduction,
          sServerMode: sServerMode,
          watch: !!Config.server('watch'),
          protocol: Protocols[protocol],
          port: await findFreePort(Number(Config.server('port'))),
          portLiveReload: await findFreePort(35729),
          // the proxies add the SAP credentials of the .env file: only this machine can connect by default
          listenHost: Config.server('allowRemoteAccess') ? undefined : '127.0.0.1',
          timeout: Number(Config.server('timeout')),
          baseDir: Utils.getWorkspaceRootPath(),
          ui5ToolsPath: Utils.getExtensionFsPath(),
          ui5ToolsIndex: Utils.getUi5ToolsIndexFolder(),
          host: Config.server('host') as string,
          isLaunchpadMounted: Utils.isLaunchpadMounted(),
          bCacheBuster: [sServerMode, 'Allways'].includes(Config.server('cacheBuster') as string),
          restarting: !!oParameters?.restarting,
        };
        oConfigParams = newConfigParams;

        if (oConfigParams.timeout) {
          serverApp.use(timeoutMiddleware(oConfigParams));
        }

        await OdataProxy.set(oConfigParams);
        await ResourcesProxy.set(oConfigParams);

        if (oConfigParams.watch) {
          await LiveServer.start(oConfigParams);
        }
        await IndexLaunchpad.set(oConfigParams);

        await Projects.serve(oConfigParams);

        await IndexUI5Tools.set(oConfigParams);

        if (oConfigParams.protocol === 'https') {
          const certData = Utils.getHttpsCert();
          if (!certData) {
            throw new Error(
              'HTTPS protocol selected but no certificate files found in cert/server.pem and cert/server.key'
            );
          }
          server = https.createServer(certData, serverApp);
        } else {
          server = http.createServer(serverApp);
        }

        server.listen({ port: oConfigParams.port, host: oConfigParams.listenHost }, () => {
          status = ServerStatus.STARTED;
          StatusBar.stopText(newConfigParams.port);

          Log.server('Started!');
          if (!newConfigParams.listenHost) {
            Log.server(
              'ui5-tools.server.allowRemoteAccess is enabled: any device of the network can use this server, including the OData proxy with your SAP credentials',
              Level.WARNING
            );
          }
          if (!newConfigParams.bServeProduction) {
            TsInterfaceGenerator.start();
            Server.compileLess(newConfigParams.ui5Projects);
          }
          const openBrowser = Config.server('openBrowser');

          if (openBrowser && !newConfigParams.restarting) {
            const ui5ToolsIndex = Utils.getUi5ToolsIndexFolder();
            // openExternal also works in remote sessions (SSH/WSL/Codespaces), forwarding localhost ports
            env.openExternal(
              Uri.parse(
                `${newConfigParams.protocol}://${newConfigParams.host}:${newConfigParams.port}/${ui5ToolsIndex}/`
              )
            );
          }
        });
      } catch (e: any) {
        Log.server(e.message, Level.ERROR);
        window.showErrorMessage(e.message);
        throw e;
      }
    } else {
      const sMessage = Log.server('Error during server startup', Level.ERROR);
      window.showErrorMessage(sMessage);
      throw new Error(sMessage);
    }
  },

  /**
   * Compiles the less files of every project when the server starts (in the background), so the css served is
   * never older than its less (e.g. edited while the server was stopped). It also records which less files each
   * project imports, to recompile them when a shared less file changes.
   */
  async compileLess(ui5Projects: Ui5Project[]) {
    if (!Config.builder('buildLess')) {
      return;
    }
    const tStart = performance.now();
    const aChanged = await Promise.all(ui5Projects.map((ui5Project) => ui5Project.liveLess(false)));
    const iFiles = aChanged.flat().length;
    Log.builder(`Less compiled in ${Math.round(performance.now() - tStart)}ms, ${iFiles} files updated`);
  },

  getServerOptions() {
    return oConfigParams;
  },

  async stopServer(): Promise<void> {
    if (server && server.listening) {
      Log.server('Stopping...');

      TsInterfaceGenerator.stop();
      terminateServer(server);
      oConfigParams = undefined;
      Log.server('Stopped!');
    }
    return;
  },

  async stop() {
    if (status === ServerStatus.STARTED || status === ServerStatus.STARTING) {
      status = ServerStatus.STOPPING;
      StatusBar.stoppingText();

      await this.stopServer();

      status = ServerStatus.STOPPED;
      StatusBar.startText();
    }
  },

  async stopAll() {
    if (status === ServerStatus.STARTED || status === ServerStatus.STARTING) {
      status = ServerStatus.STOPPING;
      StatusBar.stoppingText();

      await Promise.all([this.stopServer(), LiveServer.stop()]);

      status = ServerStatus.STOPPED;
      StatusBar.startText();
    }
  },

  async restart() {
    if (status === ServerStatus.STARTED || status === ServerStatus.STARTING) {
      Log.server('Restarting...');
      await this.stop();
      try {
        await this.start({
          restarting: true,
        });
      } catch (e) {
        this.stopAll();
      }
    }
  },

  async toggle() {
    switch (status) {
      case ServerStatus.STOPPED:
        try {
          await this.start();
        } catch (oError) {
          await this.stopAll();
        }
        break;
      case ServerStatus.STARTED:
      case ServerStatus.STARTING:
        await this.stopAll();
        break;
    }
  },

  isStarted() {
    return status === ServerStatus.STARTED;
  },

  isStartedDevelopment() {
    return this.isStarted() && serverMode === ServerMode.DEV;
  },

  isStartedProduction() {
    return this.isStarted() && serverMode === ServerMode.PROD;
  },

  isCachebusterOn() {
    const oServerMode = this.getServerOptions();
    const sServerMode = oServerMode?.sServerMode ?? ServerMode.DEV;
    return [sServerMode, 'Allways'].includes(Config.server('cacheBuster') as string);
  },

  getServerMode() {
    return serverMode;
  },
};
export default Server;
