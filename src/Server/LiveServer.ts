import connectLiveReload, { FileMatcher } from 'connect-livereload';
import http from 'http';
import https from 'https';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
// browser client of the livereload protocol (livereload-js), bundled as a string
import liveReloadClient from 'livereload-js/dist/livereload.min.js?raw';

import Utils from '../Utils/ExtensionVscode';
import Config from '../Utils/ConfigVscode';
import Log from '../Utils/LogVscode';
import { ServerOptions } from '../Types/Types';
import Server from './Server';
import Finder from '../Project/Finder';

let liveServer: http.Server | https.Server | undefined;
let liveServerWS: WebSocketServer | undefined;

export default {
  liveServerWS: undefined,
  liveServer: undefined,

  async start(oConfigParams: ServerOptions): Promise<void> {
    return new Promise(async (resolve, reject) => {
      try {
        Log.server('LiveServer > Starting...');
        this.middleware(oConfigParams);
        await this.createServer(oConfigParams);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  },

  async createServer(oConfigParams: ServerOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const { portLiveReload, listenHost } = oConfigParams;
        const protocol = Config.server('protocol');

        if (protocol === 'http') {
          liveServer = http.createServer(this.serveLiveReloadScript);
        } else {
          const certData = Utils.getHttpsCert();
          if (!certData) {
            throw new Error(
              'HTTPS protocol selected but no certificate files found in cert/server.pem and cert/server.key'
            );
          }
          liveServer = https.createServer(certData, this.serveLiveReloadScript);
        }
        liveServer.listen({ port: portLiveReload, host: listenHost });

        liveServerWS = new WebSocketServer({
          server: liveServer,
        });
        liveServerWS.on('connection', (ws) => this.onConnection(ws));
        liveServerWS.on('close', () => this.onClose());
        liveServerWS.on('error', (error) => this.onError(error.message));

        liveServerWS.once('listening', () => {
          Log.server('LiveServer > Started!');
          resolve();
        });
      } catch (error) {
        reject(error);
      }
    });
  },

  onConnection(ws: WebSocket): WebSocket {
    this.debug('Browser connected');
    ws.on(
      'message',
      ((ws) => {
        return (data: string) => {
          this.debug('Client message: ' + data);
          const request = JSON.parse(data);
          if (request.command === 'hello') {
            this.debug('Client requested handshake...');
            const data = JSON.stringify({
              command: 'hello',
              protocols: [
                'http://livereload.com/protocols/official-7',
                'http://livereload.com/protocols/official-8',
                'http://livereload.com/protocols/official-9',
                'http://livereload.com/protocols/2.x-origin-version-negotiation',
                'http://livereload.com/protocols/2.x-remote-control',
              ],
              serverName: 'node-livereload',
            });
            ws.send(data);
          }
          if (request.command === 'info') {
            return this.debug('Server received client data. Not sending response.');
          }
        };
      })(ws)
    );
    ws.on('error', (error) => {
      return this.debug('Error in client: ' + error);
    });
    return ws.on('close', () => {
      return this.debug('Client closed connection');
    });
  },

  onClose(): void {
    this.debug('WebSocket closed');
  },

  onError(error: string): void {
    this.debug(`Error: + ${error}`);
  },

  /** Request handler of the livereload http(s) server (plain node server, not express): serves the client script */
  serveLiveReloadScript(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.url?.startsWith('/livereload.js')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(liveReloadClient);
      return;
    }
    res.writeHead(404);
    res.end();
  },

  middleware({ serverApp, portLiveReload }: ServerOptions): void {
    // Include only workspace projects
    const aIgnore: FileMatcher[] = [
      /\.js(\?.*)?$/,
      /\.css(\?.*)?$/,
      /\.svg(\?.*)?$/,
      /\.ico(\?.*)?$/,
      /\.woff(\?.*)?$/,
      /\.png(\?.*)?$/,
      /\.jpg(\?.*)?$/,
      /\.jpeg(\?.*)?$/,
      /\.gif(\?.*)?$/,
      /\.pdf(\?.*)?$/,
      /^\/sap\/(.*)/,
      /(.*)\/resources\/(.*)/,
    ];

    const odataMountPath = Config.server('odataMountPath') as string;
    const mpaths = odataMountPath.replace(/\\s/g, '').split(',');
    mpaths.forEach((path) => {
      const re = new RegExp(`^${path}`, 'g');
      aIgnore.push(re);
    });

    const connLiveReload: any = connectLiveReload({
      port: portLiveReload,
      ignore: aIgnore,
    });
    serverApp.use(connLiveReload);
  },

  /**
   * URL path where the server serves a file of a ui5 project (working or dist folder), so the livereload client
   * matches exactly the stylesheet to reload. Other paths are returned unchanged.
   */
  toUrlPath(sFilePath: string): string {
    let sUrlPath = sFilePath;
    let iBestLength = 0;
    for (const ui5Project of Finder.ui5Projects.values()) {
      for (const sFolder of [ui5Project.fsPathWorking, ui5Project.fsPathDist]) {
        const sRelative = path.relative(sFolder, sFilePath);
        const bInside = sRelative === '' || (!sRelative.startsWith('..') && !path.isAbsolute(sRelative));
        if (bInside && sFolder.length > iBestLength) {
          iBestLength = sFolder.length;
          const sBase = ui5Project.serverPath.endsWith('/') ? ui5Project.serverPath : ui5Project.serverPath + '/';
          sUrlPath = sBase + sRelative.split(path.sep).join('/');
        }
      }
    }
    return sUrlPath;
  },

  refresh(sFilePath: string): void {
    if (liveServerWS && Server.isStarted()) {
      const data = JSON.stringify({
        command: 'reload',
        path: this.toUrlPath(sFilePath),
        liveCSS: true,
        liveImg: true,
        originalPath: '',
        overrideURL: '',
      });
      Log.server(`File change detected: ${sFilePath}`);
      this.sendAllClients(data);
    }
  },

  sendAllClients(data: string): void {
    liveServerWS?.clients.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        Log.server('Refreshing browser...');
        this.debug('Sending: ' + data);

        ws.send(data, (error) => {
          if (error) {
            this.debug(error.message);
          }
        });
      }
    });
  },

  async stop(): Promise<void> {
    if (liveServerWS) {
      liveServerWS.clients.forEach((ws) => {
        ws.terminate();
      });
      liveServerWS.close();
      liveServerWS = undefined;
    }
    if (liveServer) {
      Log.server('LiveServer > Stopping...');
      liveServer.close();
      liveServer = undefined;
      Log.server('LiveServer > Stopped!');
    }
  },

  debug(message: string): string {
    console.log(message);
    return message;
  },
};
