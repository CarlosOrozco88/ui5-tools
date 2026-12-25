import http from 'http';
import https from 'https';
import { XMLParser } from 'fast-xml-parser';

type BasicAuth = { user?: string; pwd?: string };

/**
 * SAP systems (host:port) configured to skip the certificate validation (self-signed or misconfigured certificates).
 *
 * Inside VS Code, with http.proxySupport "override" (default), the proxy support replaces the agent of every https
 * request to a remote host with https.globalAgent, so the per-request agents of the deployers (useStrictSSL) are
 * ignored. Instead of switching https.globalAgent.options.rejectUnauthorized on and off (which broke parallel deploys
 * and disabled the validation for every request of the extension host meanwhile), the connections of these hosts
 * only are opened without validation.
 */
const insecureHosts: Set<string> = new Set();
let bGlobalAgentPatched = false;

function hostKey(host?: string | null, port?: string | number | null) {
  // URL.hostname keeps IPv6 brackets ([::1]), connection options do not (::1)
  const sHost = String(host ?? '')
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1');
  return `${sHost}:${port ? Number(port) : 443}`;
}

function patchGlobalAgent() {
  if (bGlobalAgentPatched) {
    return;
  }
  bGlobalAgentPatched = true;
  const agent = https.globalAgent as any;
  const createConnection = agent.createConnection;
  agent.createConnection = function (options: any, ...args: any[]) {
    if (options && insecureHosts.has(hostKey(options.host ?? options.hostname, options.port))) {
      options = { ...options, rejectUnauthorized: false };
    }
    return createConnection.call(this, options, ...args);
  };
}

/**
 * Whether a redirect can receive the credentials of the original request: same origin, or the same host moving from
 * http to https (SAP systems use another port for https)
 */
export function isTrustedRedirect(oFrom: URL, oTo: URL) {
  return (
    oFrom.origin === oTo.origin ||
    (oFrom.hostname === oTo.hostname && oFrom.protocol === 'http:' && oTo.protocol === 'https:')
  );
}

const Fetch = {
  async fetch(url: string, options: RequestInit = {}) {
    const mergedOptions = {
      ...options,
    };

    const response = await fetch(url, mergedOptions);

    if (response.ok) {
      return response;
    }
    throw new Error(`${response.status}`);
  },

  async buffer(url: string, options: RequestInit = {}) {
    const response = await Fetch.fetch(url, options);
    const buffer = await response.arrayBuffer();
    return Buffer.from(buffer);
  },

  async file(url: string, options: RequestInit = {}) {
    let response;
    try {
      response = await Fetch.fetch(url, {
        signal: AbortSignal.timeout(5000),
        ...options,
      });
    } catch (error) {
      console.log(error);
      throw error;
    }
    return response.text();
  },

  /**
   * Skip the certificate validation for this system (only its host:port) from now on in this session.
   */
  allowInsecureHost(url: string) {
    const oUrl = new URL(url);
    if (oUrl.protocol !== 'https:') {
      return;
    }
    patchGlobalAgent();
    insecureHosts.add(hostKey(oUrl.hostname, oUrl.port));
  },

  /**
   * GET with basic authentication using the node http(s) modules, so the request goes through the same VS Code
   * proxy/certificate support as the deployers (and the hosts allowed with allowInsecureHost).
   * Follows the redirects of the same system only: a redirect to another server is returned as is (3xx status and its
   * target in `redirect`), so the credentials are never sent there and its 401 is not taken as a wrong password.
   */
  request(
    url: string,
    auth: BasicAuth = {},
    timeout = 30000,
    redirects = 5
  ): Promise<{ status: number; body: Buffer; redirect?: string }> {
    return new Promise((resolve, reject) => {
      const oUrl = new URL(url);
      const oModule = oUrl.protocol === 'https:' ? https : http;
      const req = oModule.get(
        oUrl,
        {
          headers: {
            Authorization: 'Basic ' + Buffer.from((auth.user ?? '') + ':' + (auth.pwd ?? '')).toString('base64'),
          },
          timeout,
        },
        (res) => {
          const iStatus = res.statusCode ?? 0;
          let redirect: string | undefined;
          if ([301, 302, 303, 307, 308].includes(iStatus) && res.headers.location) {
            const oTarget = URL.canParse(res.headers.location, oUrl.href)
              ? new URL(res.headers.location, oUrl)
              : undefined;
            if (oTarget && isTrustedRedirect(oUrl, oTarget)) {
              if (redirects > 0) {
                res.resume();
                Fetch.request(oTarget.toString(), auth, timeout, redirects - 1).then(resolve, reject);
                return;
              }
            } else {
              redirect = oTarget?.origin;
            }
          }
          const aChunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => aChunks.push(chunk));
          res.on('end', () => resolve({ status: iStatus, body: Buffer.concat(aChunks), redirect }));
          res.on('error', reject);
        }
      );
      req.on('timeout', () => req.destroy(new Error(`Timeout (${timeout}ms) requesting ${oUrl.origin}`)));
      req.on('error', reject);
    });
  },

  async getXMLFile(url: string, auth: BasicAuth) {
    const data = await this.getFile(url, auth);
    const res = Fetch.parseXML(data.toString());
    return res;
  },

  /** File content (binary safe) of a SAP system resource */
  async getFile(url: string, auth: BasicAuth): Promise<Buffer> {
    const { status, body, redirect } = await Fetch.request(url, auth);
    if (redirect) {
      throw new Error(`${status}: redirected to another server (${redirect}), credentials not sent to it`);
    }
    if (status < 200 || status >= 300) {
      throw new Error(`${status}`);
    }
    return body;
  },

  /**
   * HTTP status of a GET request with basic authentication (any status, no exception), for capability checks.
   */
  async status(url: string, auth: BasicAuth, timeout = 15000) {
    const { status } = await Fetch.request(url, auth, timeout);
    return status;
  },

  parseXML(XMLdata: string) {
    const parser = new XMLParser({ ignoreAttributes: false });
    const jsonData = parser.parse(XMLdata);
    return jsonData;
  },
};
export default Fetch;
