import { window } from 'vscode';
import Config from '../Utils/ConfigVscode';
import Fetch from '../Utils/Fetch';
import { assertNotRejected, markAccepted, markRejected, SapSystemCredentials } from '../Utils/SapCredentials';
import { getODATAAuth } from '../Server/Proxy/Odata/Middlewares';

/**
 * A system of the OData proxy of the development server (ui5-tools.server.odataProxy): the OData metadata is
 * downloaded through the same systems, credentials (.env) and certificate settings the apps use.
 */
export interface ODataTarget {
  /** index in ui5-tools.server.odataUri (credentials UI5TOOLS_ODATA_USER / _2 / _N) */
  index: number;
  /** system URL without query and trailing slash */
  baseUrl: string;
  /** query parameters of the configured URL (e.g. sap-client) */
  params: URLSearchParams;
  /** mount path of the "Other" proxy (removed from the service path), undefined for Gateway */
  mountPath?: string;
  label: string;
}

/** Credentials typed by the user in this session, by target */
const typedCredentials: Map<string, { user: string; pwd: string }> = new Map();

function splitList(sValue: unknown) {
  return String(sValue ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const Connection = {
  /** Systems of the configured OData proxy; empty if there is none */
  getTargets(): ODataTarget[] {
    const sProxy = String(Config.server('odataProxy') ?? '');
    const aUris = splitList(Config.server('odataUri'));
    if (!aUris.length || !['Gateway', 'Other'].includes(sProxy)) {
      return [];
    }
    const aMountPaths = splitList(Config.server('odataMountPath'));
    const aTargets: ODataTarget[] = [];
    const aIndexes = sProxy === 'Gateway' ? [0] : aUris.map((_, i) => i).filter((i) => i < aMountPaths.length);
    for (const i of aIndexes) {
      const oUrl = new URL(aUris[i]);
      const baseUrl = `${oUrl.origin}${oUrl.pathname}`.replace(/\/+$/, '');
      const mountPath = sProxy === 'Other' ? aMountPaths[i].replace(/\/+$/, '') : undefined;
      aTargets.push({
        index: i,
        baseUrl,
        params: oUrl.searchParams,
        mountPath,
        label: mountPath ? `${mountPath} → ${aUris[i]}` : aUris[i],
      });
    }
    return aTargets;
  },

  /** Target that serves a service path (Gateway: the only one; Other: by mount path) */
  getTargetForPath(sPath: string): ODataTarget | undefined {
    const aTargets = Connection.getTargets();
    return aTargets.find((t) => !t.mountPath || sPath === t.mountPath || sPath.startsWith(`${t.mountPath}/`));
  },

  /** System URL of a service path, as the proxy forwards it */
  getUrl(oTarget: ODataTarget, sPath: string, mParams: Record<string, string> = {}) {
    const sSystemPath = oTarget.mountPath ? sPath.slice(oTarget.mountPath.length) : sPath;
    const oUrl = new URL(`${oTarget.baseUrl}${sSystemPath.startsWith('/') ? '' : '/'}${sSystemPath}`);
    oTarget.params.forEach((value, key) => oUrl.searchParams.set(key, value));
    Object.entries(mParams).forEach(([key, value]) => value && oUrl.searchParams.set(key, value));
    return oUrl.toString();
  },

  /** Credentials of a target: .env (as the proxy), otherwise asked once per session */
  async getCredentials(oTarget: ODataTarget): Promise<{ user: string; pwd: string }> {
    const sEnvAuth = getODATAAuth(oTarget.index);
    if (sEnvAuth) {
      const iSeparator = sEnvAuth.indexOf(':');
      return { user: sEnvAuth.slice(0, iSeparator), pwd: sEnvAuth.slice(iSeparator + 1) };
    }
    const sKey = `${oTarget.index}|${oTarget.baseUrl}`;
    const oTyped = typedCredentials.get(sKey);
    if (oTyped) {
      return oTyped;
    }
    const user = await window.showInputBox({
      title: `ui5-tools > OData > User for ${oTarget.baseUrl}`,
      placeHolder: 'Username',
      ignoreFocusOut: true,
    });
    if (!user) {
      throw new Error('No user');
    }
    const pwd = await window.showInputBox({
      title: `ui5-tools > OData > Password of ${user} for ${oTarget.baseUrl}`,
      placeHolder: 'Password',
      password: true,
      ignoreFocusOut: true,
    });
    if (!pwd) {
      throw new Error('No password');
    }
    typedCredentials.set(sKey, { user, pwd });
    return { user, pwd };
  },

  /**
   * GET with the target credentials. Never sends credentials rejected (401) in this session, and forgets typed
   * credentials when they are rejected, so they are asked again.
   */
  async get(oTarget: ODataTarget, sPath: string, mParams: Record<string, string> = {}) {
    if (!Config.server('odataSecure')) {
      // the proxy uses secure: false by default (self-signed certificates)
      Fetch.allowInsecureHost(oTarget.baseUrl);
    }
    const auth = await Connection.getCredentials(oTarget);
    const oSystem: SapSystemCredentials = {
      server: oTarget.baseUrl,
      client: oTarget.params.get('sap-client') ?? undefined,
      auth,
    };
    assertNotRejected(oSystem);
    const sUrl = Connection.getUrl(oTarget, sPath, mParams);
    const oResponse = await Fetch.request(sUrl, auth);
    if (oResponse.status === 401) {
      typedCredentials.delete(`${oTarget.index}|${oTarget.baseUrl}`);
      throw markRejected(oSystem);
    }
    if (oResponse.status >= 200 && oResponse.status < 300) {
      markAccepted(oSystem);
    }
    return { url: sUrl, ...oResponse };
  },
};
export default Connection;
