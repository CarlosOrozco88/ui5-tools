import Connection, { ODataTarget } from './Connection';

/** A service of the Gateway catalog */
export interface CatalogService {
  name: string;
  /** service path, with trailing slash */
  uri: string;
  version: string;
  odataVersion: '2.0' | '4.0';
  description: string;
}

const V2_CATALOG = '/sap/opu/odata/IWFND/CATALOGSERVICE;v=2';
const V4_CATALOG = '/sap/opu/odata4/iwfnd/config/default/iwfnd/catalog/0002';

/** Path of a catalog service URL (absolute or relative), with trailing slash */
function servicePath(sServiceUrl: string, oTarget: ODataTarget) {
  let sPath = sServiceUrl.split('?')[0];
  try {
    sPath = new URL(sPath).pathname;
  } catch (oError) {
    // already a path
  }
  if (!sPath.endsWith('/')) {
    sPath += '/';
  }
  // services of the "Other" proxy are requested through its mount path
  return oTarget.mountPath ? `${oTarget.mountPath}${sPath}` : sPath;
}

function parseJson(oResponse: { status: number; body: Buffer; url: string }) {
  if (oResponse.status < 200 || oResponse.status >= 300) {
    throw new Error(`${oResponse.status} ${oResponse.url}`);
  }
  return JSON.parse(oResponse.body.toString());
}

/**
 * OData services registered in the Gateway (the catalog the SAP Fiori tools use):
 * /IWFND/CATALOGSERVICE (V2) and the V4 service groups catalog.
 */
const Catalog = {
  async getServices(oTarget: ODataTarget): Promise<{ services: CatalogService[]; errors: string[] }> {
    const services: CatalogService[] = [];
    const errors: string[] = [];
    const sV2Path = oTarget.mountPath ? `${oTarget.mountPath}${V2_CATALOG}` : V2_CATALOG;
    const sV4Path = oTarget.mountPath ? `${oTarget.mountPath}${V4_CATALOG}` : V4_CATALOG;

    try {
      const oData = parseJson(
        await Connection.get(oTarget, `${sV2Path}/ServiceCollection`, {
          $format: 'json',
          $select: 'TechnicalServiceName,TechnicalServiceVersion,Title,Description,ServiceUrl',
        })
      );
      for (const oService of oData?.d?.results ?? []) {
        services.push({
          name: oService.TechnicalServiceName,
          uri: servicePath(oService.ServiceUrl, oTarget),
          version: String(oService.TechnicalServiceVersion ?? ''),
          odataVersion: '2.0',
          description: oService.Description || oService.Title || '',
        });
      }
    } catch (oError: any) {
      if (/rejected|Unauthorized/.test(oError.message)) {
        throw oError;
      }
      errors.push(`OData V2 catalog: ${oError.message}`);
    }

    try {
      let sNext: string | undefined = `${sV4Path}/ServiceGroups`;
      let mParams: Record<string, string> = { $expand: 'DefaultSystem($expand=Services)' };
      const aSeen = new Set<string>();
      for (let iPage = 0; sNext && iPage < 50; iPage++) {
        const oData = parseJson(await Connection.get(oTarget, sNext, mParams));
        for (const oGroup of oData?.value ?? []) {
          for (const oService of oGroup?.DefaultSystem?.Services ?? []) {
            const uri = servicePath(oService.ServiceUrl, oTarget);
            if (!aSeen.has(uri)) {
              aSeen.add(uri);
              services.push({
                name: oService.ServiceAlias || oService.ServiceId,
                uri,
                version: String(oService.ServiceVersion ?? ''),
                odataVersion: '4.0',
                description: oGroup.GroupId ?? '',
              });
            }
          }
        }
        const sNextLink: string | undefined = oData['@odata.nextLink'];
        if (sNextLink) {
          const oNext = new URL(sNextLink, 'http://next/');
          mParams = Object.fromEntries(oNext.searchParams.entries());
          sNext = `${sV4Path}/ServiceGroups`;
        } else {
          sNext = undefined;
        }
      }
    } catch (oError: any) {
      if (/rejected|Unauthorized/.test(oError.message)) {
        throw oError;
      }
      // many systems have no V4 catalog
      errors.push(`OData V4 catalog: ${oError.message}`);
    }

    services.sort((a, b) => a.name.localeCompare(b.name));
    return { services, errors };
  },
};
export default Catalog;
