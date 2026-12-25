import assert from 'node:assert/strict';
import net, { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { findFreePort } from '../src/Utils/Net';
import { parseUi5Version } from '../src/Utils/Ui5';
import Watcher from '../src/Builder/Watcher';

describe('Utils', () => {
  it('parseUi5Version', () => {
    assert.deepEqual(parseUi5Version('1.71.82'), { major: 1, minor: 71, patch: 82 });
    assert.deepEqual(parseUi5Version('1.120.0-SNAPSHOT'), { major: 1, minor: 120, patch: 0 });
    assert.deepEqual(parseUi5Version('edge'), { major: 0, minor: 0, patch: 0 });
  });

  it('findFreePort skips a port used only in 127.0.0.1', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    assert.ok((await findFreePort(port)) > port);
    await assert.rejects(findFreePort(port, port), /No open ports/);
    server.close();
  });

  it('the watcher ignores excluded folders and the files written by the test runner', () => {
    Watcher.excludedFiles = ['**/node_modules'];
    assert.ok(Watcher.isExcluded('/ws/app/node_modules/x/a.js'));
    assert.ok(!Watcher.isExcluded('/ws/app/webapp/a.js'));
    assert.ok(Watcher.isGeneratedByTests('/ws/.ui5-tools/test-results.json'));
    assert.ok(Watcher.isGeneratedByTests('/ws/app/webapp/test/screenshots/a.png'));
    assert.ok(!Watcher.isGeneratedByTests('/ws/app/webapp/test/unit/a.js'));
  });
});
