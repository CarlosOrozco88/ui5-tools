import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';
import Config from '../Utils/ConfigVscode';
import { RENDERING_FLAGS } from './Screenshots';

/**
 * Installed Chrome/Edge driven through the Chrome DevTools Protocol (CDP) over a WebSocket: no Puppeteer/Playwright
 * and no browser downloads.
 */

const CANDIDATES: Record<string, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  ],
  win32: [
    path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['LOCALAPPDATA'] ?? '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
  ],
};

/** Browser executable: ui5-tools.test.browserPath, otherwise the first installed Chrome/Chromium/Edge */
export function findBrowser(): string {
  const sConfigured = String(Config.property('browserPath', 'test') ?? '').trim();
  if (sConfigured) {
    if (!fs.existsSync(sConfigured)) {
      throw new Error(`ui5-tools.test.browserPath not found: ${sConfigured}`);
    }
    return sConfigured;
  }
  const sFound = (CANDIDATES[process.platform] ?? CANDIDATES.linux).find((p) => p && fs.existsSync(p));
  if (!sFound) {
    throw new Error(
      'Chrome, Chromium or Edge not found. Install one or set its executable in ui5-tools.test.browserPath'
    );
  }
  return sFound;
}

type EventListener = (params: any, sessionId?: string) => void;

/** Headless browser with a minimal CDP client */
export class HeadlessBrowser {
  private process?: ChildProcess;
  private socket?: WebSocket;
  private userDataDir = '';
  private nextId = 1;
  private pending: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }> = new Map();
  private listeners: Map<string, Set<EventListener>> = new Map();
  private closed = false;

  /** remote debugging port (for a debugger attached to the same browser) */
  port = 0;
  /** product and version, e.g. Chrome/158.0.8127.38 */
  version = '';
  /** default user agent */
  userAgent = '';

  /**
   * @param bVisible a normal window instead of headless (debugging)
   * @param bIgnoreCertificates accept the self-signed certificate of an https development server
   */
  async launch(bVisible = false, bIgnoreCertificates = true) {
    const sExecutable = findBrowser();
    this.userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui5-tools-chrome-'));
    const oProcess = spawn(
      sExecutable,
      [
        ...(bVisible ? ['--new-window'] : ['--headless=new']),
        '--remote-debugging-port=0',
        `--user-data-dir=${this.userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        // the same rendering on every machine (screenshots)
        ...RENDERING_FLAGS,
        // the development server may use a self-signed certificate (only localhost is opened); a visible browser
        // shows a warning bar with this flag, so only when needed
        ...(bIgnoreCertificates ? ['--ignore-certificate-errors'] : []),
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    this.process = oProcess;
    const sEndpoint: string = await new Promise((resolve, reject) => {
      let sOutput = '';
      const oTimeout = setTimeout(() => reject(new Error(`The browser did not start: ${sOutput.slice(-300)}`)), 30000);
      oProcess.stderr?.on('data', (chunk: Buffer) => {
        sOutput += chunk.toString();
        const aMatch = sOutput.match(/DevTools listening on (ws:\/\/\S+)/);
        if (aMatch) {
          clearTimeout(oTimeout);
          resolve(aMatch[1]);
        }
      });
      oProcess.on('error', (oError) => {
        clearTimeout(oTimeout);
        reject(oError);
      });
      oProcess.on('exit', (iCode) => {
        clearTimeout(oTimeout);
        reject(new Error(`The browser exited (${iCode}): ${sOutput.slice(-300)}`));
      });
    });
    this.port = Number(new URL(sEndpoint).port);
    this.socket = new WebSocket(sEndpoint, { perMessageDeflate: false });
    await new Promise((resolve, reject) => {
      const oTimer = setTimeout(() => reject(new Error('Could not connect to the browser')), 30000);
      this.socket?.once('open', () => {
        clearTimeout(oTimer);
        resolve(undefined);
      });
      this.socket?.once('error', (oError) => {
        clearTimeout(oTimer);
        reject(oError);
      });
    });
    this.socket.on('message', (data) => this.onMessage(data.toString()));
    const oVersion = await this.send('Browser.getVersion').catch(() => ({}));
    this.version = String(oVersion.product ?? '');
    this.userAgent = String(oVersion.userAgent ?? '');
    // the browser crashed or was closed: nothing pending waits forever
    this.socket.on('close', () => this.rejectPending('The browser connection closed'));
    oProcess.on('exit', () => this.rejectPending('The browser exited'));
    return this;
  }

  private onMessage(sData: string) {
    const oMessage = JSON.parse(sData);
    if (oMessage.id && this.pending.has(oMessage.id)) {
      const { resolve, reject } = this.pending.get(oMessage.id)!;
      this.pending.delete(oMessage.id);
      if (oMessage.error) {
        reject(new Error(oMessage.error.message));
      } else {
        resolve(oMessage.result);
      }
      return;
    }
    this.listeners.get(oMessage.method)?.forEach((fn) => fn(oMessage.params, oMessage.sessionId));
  }

  private rejectPending(sReason: string) {
    if (!this.closed) {
      this.closed = true;
      // pseudo event: the pages waiting for their tests stop waiting
      this.listeners.get('closed')?.forEach((fn) => fn({ reason: sReason }));
    }
    this.pending.forEach(({ reject }) => reject(new Error(sReason)));
    this.pending.clear();
  }

  /** CDP command; rejected when the browser does not answer in iTimeout ms (hung or dead browser) */
  send(method: string, params: object = {}, sessionId?: string, iTimeout = 30000): Promise<any> {
    if (this.closed || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`The browser is closed (${method})`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const oTimer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The browser did not answer ${method} in ${iTimeout / 1000}s`));
      }, iTimeout);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(oTimer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(oTimer);
          reject(e);
        },
      });
      this.socket?.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  on(method: string, fnListener: EventListener) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, new Set());
    }
    this.listeners.get(method)!.add(fnListener);
    return () => this.listeners.get(method)?.delete(fnListener);
  }

  /**
   * New page with its own session; returns its sessionId and targetId. Every page gets its own window: a background
   * tab gets no animation frames nor rendering (screenshots would wait forever)
   */
  async newPage() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return { targetId: targetId as string, sessionId: sessionId as string };
  }

  /** The tab the browser opened at start, with its own session */
  async firstPage() {
    const { targetInfos } = await this.send('Target.getTargets');
    const oTarget = (targetInfos as Array<{ targetId: string; type: string }>).find((t) => t.type === 'page');
    if (!oTarget) {
      return this.newPage();
    }
    const { sessionId } = await this.send('Target.attachToTarget', { targetId: oTarget.targetId, flatten: true });
    return { targetId: oTarget.targetId, sessionId: sessionId as string };
  }

  async closePage(targetId: string) {
    await this.send('Target.closeTarget', { targetId }, undefined, 5000).catch(() => undefined);
  }

  async close() {
    try {
      await this.send('Browser.close', {}, undefined, 2000);
    } catch (oError) {
      // already closed
    }
    this.socket?.close();
    if (this.process && this.process.exitCode === null) {
      this.process.kill();
    }
    this.rejectPending('Browser closed');
    try {
      fs.rmSync(this.userDataDir, { recursive: true, force: true });
    } catch (oError) {
      // temporary profile still locked (Windows): removed by the OS later
    }
  }
}
