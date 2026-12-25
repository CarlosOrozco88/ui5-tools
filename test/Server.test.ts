import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import { afterEach, describe, it } from 'node:test';
import Finder from '../src/Project/Finder';
import Server from '../src/Server/Server';
import { mock } from './support/vscode';
import { manifest, openWorkspace } from './support/workspace';

const sLanAddress = Object.values(os.networkInterfaces())
  .flat()
  .find((oAddress) => oAddress?.family === 'IPv4' && !oAddress.internal)?.address;

let ws: ReturnType<typeof openWorkspace>;

function get(sHost: string, iPort: number, sPath: string) {
  return new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = http.get({ host: sHost, port: iPort, path: sPath, agent: false, timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function start(mSettings: Record<string, unknown> = {}) {
  ws = openWorkspace({
    'my-app/webapp/manifest.json': manifest('my.app'),
    'my-app/webapp/hello.txt': 'hello',
  });
  Object.assign(mock.settings, { 'ui5-tools.server.resourcesProxy': 'None' }, mSettings);
  await Finder.getAllUI5Projects(true);
  await Server.startDevelopment();
  for (let i = 0; i < 100 && !Server.isStarted(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const { port, portLiveReload } = Server.getServerOptions() ?? {};
  assert.ok(port && portLiveReload);
  return { port, portLiveReload };
}

describe('Development server', () => {
  afterEach(async () => {
    await Server.stopAll();
    ws.close();
  });

  it('serves the projects in localhost', async () => {
    const { port } = await start();
    assert.deepEqual(await get('localhost', port, '/my-app/hello.txt'), { status: 200, body: 'hello' });
  });

  it('is not reachable from the network by default, nor the live reload', { skip: !sLanAddress }, async () => {
    const { port, portLiveReload } = await start();
    await assert.rejects(get(sLanAddress as string, port, '/my-app/hello.txt'));
    await assert.rejects(get(sLanAddress as string, portLiveReload, '/'));
  });

  it('is reachable from the network with allowRemoteAccess', { skip: !sLanAddress }, async () => {
    const { port } = await start({ 'ui5-tools.server.allowRemoteAccess': true });
    assert.equal((await get(sLanAddress as string, port, '/my-app/hello.txt')).body, 'hello');
  });
});
