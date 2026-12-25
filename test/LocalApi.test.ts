import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import Finder from '../src/Project/Finder';
import LocalApi from '../src/Tests/LocalApi';
import { manifest, openWorkspace } from './support/workspace';

const API = '.ui5-tools/api.json';
let ws: ReturnType<typeof openWorkspace>;

describe('Local API', () => {
  afterEach(async () => {
    await LocalApi.stop();
    ws.close();
  });

  it('does not start nor write anything in a workspace without ui5 projects', async () => {
    ws = openWorkspace({ 'readme.txt': '' });
    await Finder.getAllUI5Projects(true);
    await LocalApi.startIfNeeded();
    assert.ok(!ws.exists('.ui5-tools'));
  });

  it('starts once with ui5 projects, and removes its file when it stops', async () => {
    ws = openWorkspace({ 'app/webapp/manifest.json': manifest('my.app') });
    await Finder.getAllUI5Projects(true);
    await Promise.all([LocalApi.startIfNeeded(), LocalApi.startIfNeeded()]);
    const sFirst = ws.read(API);
    await LocalApi.startIfNeeded();
    assert.equal(ws.read(API), sFirst);
    await LocalApi.stop();
    assert.ok(!ws.exists(API));
  });

  it('requires the token and rejects browsers', async () => {
    ws = openWorkspace({ 'app/webapp/manifest.json': manifest('my.app') });
    await Finder.getAllUI5Projects(true);
    await LocalApi.startIfNeeded();
    const { url, token } = JSON.parse(ws.read(API));
    const status = async (headers: Record<string, string>) => {
      const oResponse = await fetch(`${url}/api/health`, { headers: { connection: 'close', ...headers } });
      await oResponse.text();
      return oResponse.status;
    };
    assert.equal(await status({}), 401);
    assert.equal(await status({ authorization: 'Bearer wrong' }), 401);
    assert.equal(await status({ authorization: `Bearer ${token}`, origin: 'http://localhost' }), 403);
    assert.equal(await status({ authorization: `Bearer ${token}` }), 200);
  });
});
