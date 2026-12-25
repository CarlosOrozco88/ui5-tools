import { randomBytes, timingSafeEqual } from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';

import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import Log from '../Utils/LogVscode';
import Utils from '../Utils/ExtensionVscode';
import { Level } from '../Types/Types';
import { getResultsFolder, readResults, toMarkdown, TestResultsFile } from './Results';
import TestRunner from './TestRunner';

/**
 * Local API for tools outside VS Code (e.g. AI agents in a terminal, git hooks): run the UI5 tests of the projects
 * through the extension (headless browser, Testing panel, results files) and read the results.
 *
 * Listens on 127.0.0.1 only, on a random port, and requires the random token written with the port in
 * .ui5-tools/api.json (readable only by the user). Requests with an Origin header (browsers) are rejected.
 */

let server: http.Server | undefined;
let token = '';
let pStart: Promise<void> | undefined;

function apiFile() {
  return path.join(getResultsFolder(), 'api.json');
}

function send(res: http.ServerResponse, iStatus: number, oBody: unknown) {
  const sBody = JSON.stringify(oBody, undefined, 2);
  res.writeHead(iStatus, { 'content-type': 'application/json; charset=utf-8' });
  res.end(sBody);
}

function authorized(req: http.IncomingMessage) {
  const sHeader = String(req.headers.authorization ?? '');
  const sGiven = sHeader.startsWith('Bearer ') ? sHeader.slice(7) : '';
  const bufGiven = Buffer.from(sGiven);
  const bufToken = Buffer.from(token);
  return bufGiven.length === bufToken.length && timingSafeEqual(bufGiven, bufToken);
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const aChunks: Buffer[] = [];
  for await (const chunk of req) {
    aChunks.push(chunk as Buffer);
    if (aChunks.reduce((n, c) => n + c.length, 0) > 1_000_000) {
      throw new Error('Body too large');
    }
  }
  const sBody = Buffer.concat(aChunks).toString();
  return sBody ? JSON.parse(sBody) : {};
}

/** Projects with tests matching names/namespaces, or containing the files (absolute or relative to the root) */
async function resolveProjects(oRequest: {
  projects?: string[];
  files?: string[];
  all?: boolean;
  updateScreenshots?: boolean;
}) {
  const aWithTests = await TestRunner.getTestProjects();
  if (oRequest.all) {
    return aWithTests;
  }
  const aSelected = new Set<Ui5Project>();
  for (const sName of oRequest.projects ?? []) {
    aWithTests.filter((p) => p.folderName === sName || p.namespace === sName).forEach((p) => aSelected.add(p));
  }
  const sRoot = Utils.getWorkspaceRootPath();
  for (const sFile of oRequest.files ?? []) {
    const oProject = Finder.findUi5ProjectForFsPathSync(path.resolve(sRoot, sFile));
    if (oProject && aWithTests.includes(oProject)) {
      aSelected.add(oProject);
    }
  }
  return [...aSelected];
}

function subset(oResults: TestResultsFile, aNames: string[]): TestResultsFile {
  return {
    ...oResults,
    projects: Object.fromEntries(Object.entries(oResults.projects).filter(([sName]) => aNames.includes(sName))),
  };
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.headers.origin) {
    send(res, 403, { error: 'Browser requests are not allowed' });
    return;
  }
  if (!authorized(req)) {
    send(res, 401, { error: 'Missing or wrong token (see .ui5-tools/api.json)' });
    return;
  }
  const oUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'GET' && oUrl.pathname === '/api/health') {
    const aProjects = await TestRunner.getTestProjects();
    send(res, 200, {
      ok: true,
      workspace: Utils.getWorkspaceRootPath(),
      projectsWithTests: aProjects.map((p) => ({ name: p.folderName, namespace: p.namespace })),
    });
    return;
  }
  if (req.method === 'GET' && oUrl.pathname === '/api/tests/results') {
    const oResults = await readResults();
    const aNames = oUrl.searchParams.getAll('project');
    const oShown = aNames.length ? subset(oResults, aNames) : oResults;
    send(res, 200, { ...oShown, markdown: toMarkdown(oShown) });
    return;
  }
  if (req.method === 'POST' && oUrl.pathname === '/api/tests/run') {
    const oRequest = await readBody(req);
    const aProjects = await resolveProjects(oRequest);
    if (!aProjects.length) {
      send(res, 200, { projects: [], failed: 0, markdown: 'No UI5 project with tests matches the request.' });
      return;
    }
    Log.general(`Tests: run requested through the local API: ${aProjects.map((p) => p.folderName).join(', ')}`);
    // runs can take longer than the clients wait for an answer (Node fetch: 5 minutes): the headers go now and a
    // space (valid before the JSON) every 30 seconds while the tests run
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    const oKeepAlive = setInterval(() => res.write(' '), 30_000);
    let oBody: object;
    try {
      // a person accepts visual changes: the AI agents hook never sends it
      const aResults = await TestRunner.runExclusive(aProjects, {
        updateScreenshots: oRequest.updateScreenshots === true,
      });
      const oResults: TestResultsFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        projects: Object.fromEntries(aResults.map((r) => [r.project, r])),
      };
      oBody = {
        projects: aResults,
        failed: aResults.reduce((n, r) => n + r.totals.failed, 0),
        markdown: toMarkdown(oResults),
      };
    } catch (oError: any) {
      Log.general(`Tests: local API: ${oError.message}`, Level.ERROR);
      oBody = {
        projects: [],
        failed: 1,
        error: oError.message,
        markdown: `UI5 tests could not run: ${oError.message}`,
      };
    } finally {
      clearInterval(oKeepAlive);
    }
    res.end(JSON.stringify(oBody, undefined, 2));
    return;
  }
  send(res, 404, { error: 'Not found' });
}

const LocalApi = {
  /** Starts the API once, only in workspaces with ui5 projects (.ui5-tools is not created anywhere else) */
  async startIfNeeded() {
    if (server || pStart || !Finder.ui5Projects.size) {
      return pStart;
    }
    pStart = LocalApi.start()
      .catch((oError) => {
        Log.general(`Tests: local API not started: ${oError.message}`, Level.ERROR);
      })
      .finally(() => {
        pStart = undefined;
      });
    return pStart;
  },

  async start() {
    await LocalApi.stop();
    const sRoot = Utils.getWorkspaceRootPath();
    if (!sRoot) {
      return;
    }
    token = randomBytes(24).toString('hex');
    server = http.createServer((req, res) => {
      handle(req, res).catch((oError) => {
        Log.general(`Tests: local API: ${oError.message}`, Level.ERROR);
        if (!res.headersSent) {
          send(res, 500, { error: oError.message });
        }
      });
    });
    // test runs can take minutes
    server.requestTimeout = 0;
    server.headersTimeout = 60_000;
    const oServer = server;
    await new Promise<void>((resolve, reject) => {
      oServer.once('error', reject);
      oServer.listen(0, '127.0.0.1', () => resolve());
    });
    const oAddress = oServer.address();
    const port = typeof oAddress === 'object' && oAddress ? oAddress.port : 0;
    fs.mkdirSync(getResultsFolder(), { recursive: true });
    fs.writeFileSync(path.join(getResultsFolder(), '.gitignore'), '*\n');
    fs.writeFileSync(
      apiFile(),
      JSON.stringify(
        { url: `http://127.0.0.1:${port}`, port, token, pid: process.pid, workspace: sRoot },
        undefined,
        2
      ),
      { mode: 0o600 }
    );
  },

  async stop() {
    if (server) {
      const oServer = server;
      server = undefined;
      await new Promise((resolve) => oServer.close(() => resolve(undefined)));
      try {
        const oFile = JSON.parse(fs.readFileSync(apiFile(), 'utf8'));
        if (oFile.token === token) {
          fs.rmSync(apiFile(), { force: true });
        }
      } catch (oError) {
        // already removed
      }
    }
  },
};
export default LocalApi;
