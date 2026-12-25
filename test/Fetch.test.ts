import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import Fetch, { isTrustedRedirect } from '../src/Utils/Fetch';

const AUTH = { user: 'user', pwd: 'secret' };
const HEADER = `Basic ${Buffer.from('user:secret').toString('base64')}`;

describe('Fetch.request', () => {
  let sap: http.Server;
  let other: http.Server;
  let sUrl: string;
  let aSap: Array<string | undefined>;
  let iOther: number;

  const listen = async (fnListener: http.RequestListener) => {
    const server = http.createServer(fnListener);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  };

  before(async () => {
    const oOther = await listen((_req, res) => {
      iOther++;
      res.writeHead(401).end();
    });
    other = oOther.server;
    const oSap = await listen((req, res) => {
      aSap.push(req.headers.authorization);
      const mRedirects: Record<string, string> = {
        '/internal': '/ok',
        '/loop': '/loop',
        '/external': `${oOther.url}/login`,
        '/broken': 'http://[',
      };
      if (mRedirects[req.url ?? '']) {
        res.writeHead(302, { location: mRedirects[req.url ?? ''] }).end();
      } else if (req.url === '/missing') {
        res.writeHead(404).end();
      } else if (req.url !== '/hang') {
        res.end(Buffer.from([0, 255, 1]));
      }
    });
    sap = oSap.server;
    sUrl = oSap.url;
  });
  beforeEach(() => {
    aSap = [];
    iOther = 0;
  });
  after(() => {
    for (const server of [sap, other]) {
      server.close();
      server.closeAllConnections();
    }
  });

  it('sends the credentials and returns binary content', async () => {
    assert.deepEqual(await Fetch.getFile(`${sUrl}/ok`, AUTH), Buffer.from([0, 255, 1]));
    assert.deepEqual(aSap, [HEADER]);
  });

  it('follows the redirects of the same system with the credentials', async () => {
    assert.equal(await Fetch.status(`${sUrl}/internal`, AUTH), 200);
    assert.deepEqual(aSap, [HEADER, HEADER]);
  });

  it('never contacts another server on a redirect, and does not report it as 401', async () => {
    const oResponse = await Fetch.request(`${sUrl}/external`, AUTH);
    assert.equal(oResponse.status, 302);
    assert.equal(oResponse.redirect, `http://127.0.0.1:${(other.address() as AddressInfo).port}`);
    await assert.rejects(Fetch.getFile(`${sUrl}/external`, AUTH), /302: redirected to another server/);
    assert.equal(iOther, 0);
  });

  it('ends redirect loops and accepts invalid redirect targets', async () => {
    assert.equal(await Fetch.status(`${sUrl}/loop`, AUTH), 302);
    assert.equal(aSap.length, 6);
    assert.equal(await Fetch.status(`${sUrl}/broken`, AUTH), 302);
  });

  it('getFile fails with the HTTP status', async () => {
    await assert.rejects(Fetch.getFile(`${sUrl}/missing`, AUTH), /^Error: 404$/);
  });

  it('fails when the server does not answer in time', async () => {
    await assert.rejects(Fetch.request(`${sUrl}/hang`, AUTH, 50), /Timeout \(50ms\)/);
  });
});

describe('isTrustedRedirect', () => {
  const check = (sFrom: string, sTo: string) => isTrustedRedirect(new URL(sFrom), new URL(sTo));

  it('trusts the same origin, and http to https in the same host', () => {
    assert.ok(check('https://sap:44300/a', 'https://sap:44300/b'));
    assert.ok(check('http://sap:8000/a', 'https://sap:44300/a'));
  });

  it('does not trust other hosts, other ports or a downgrade to http', () => {
    assert.ok(!check('https://sap/a', 'https://idp/a'));
    assert.ok(!check('http://sap:8000/a', 'https://sap.evil.com/a'));
    assert.ok(!check('https://sap:44300/a', 'https://sap:44301/a'));
    assert.ok(!check('https://sap:44300/a', 'http://sap:8000/a'));
  });
});
