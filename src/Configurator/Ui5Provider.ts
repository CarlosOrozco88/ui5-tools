import {
  window,
  workspace,
  Uri,
  ConfigurationTarget,
  ProgressLocation,
  ViewColumn,
  WebviewPanel,
  QuickPickItem,
} from 'vscode';
import { HTMLElement, parse } from 'node-html-parser';
import AdmZip from 'adm-zip';
import ejs from 'ejs';
import fs from 'fs';

import Config from '../Utils/ConfigVscode';
import Utils from '../Utils/ExtensionVscode';
import Log from '../Utils/LogVscode';
import Server from '../Server/Server';
import { Level, VersionsItem, VersionsTree, VersionTree } from '../Types/Types';
import path from 'path';
import Fetch from '../Utils/Fetch';
import { getRuntimeUrl, getUi5Versions, parseUi5Version } from '../Utils/Ui5';

let panelLicence: WebviewPanel | undefined;

/** Disk usage of a folder (sum of the file sizes), 0 if it cannot be read */
async function folderSize(fsPath: string): Promise<number> {
  let iSize = 0;
  try {
    const aEntries = await fs.promises.readdir(fsPath, { recursive: true, withFileTypes: true });
    for (const oEntry of aEntries) {
      if (oEntry.isFile()) {
        try {
          iSize += (await fs.promises.stat(path.join(oEntry.parentPath, oEntry.name))).size;
        } catch {
          // removed meanwhile
        }
      }
    }
  } catch {
    return iSize;
  }
  return iSize;
}

function formatSize(iBytes: number): string {
  if (iBytes >= 1024 ** 3) {
    return `${(iBytes / 1024 ** 3).toFixed(1)} GB`;
  }
  if (iBytes >= 1024 ** 2) {
    return `${Math.round(iBytes / 1024 ** 2)} MB`;
  }
  return `${Math.round(iBytes / 1024)} KB`;
}

/** Newest version first (1.120.3 before 1.71.82), non-numeric names last */
function compareVersionsDesc(sA: string, sB: string): number {
  const aA = sA.split('.').map(Number);
  const aB = sB.split('.').map(Number);
  for (let i = 0; i < Math.max(aA.length, aB.length); i++) {
    const iDiff = (aB[i] || 0) - (aA[i] || 0);
    if (iDiff) {
      return Number.isNaN(iDiff) ? sA.localeCompare(sB) : iDiff;
    }
  }
  return 0;
}

export default {
  async wizard() {
    const ui5Provider = await this.quickPickUi5Provider();
    if (ui5Provider === 'Gateway') {
      //@ts-ignore
      await Config.server().update('resourcesProxy', ui5Provider, ConfigurationTarget.Workspace);
      Log.configurator(`Set resourcesProxy value to ${ui5Provider}`);

      await this.inputBoxGatewayUri();
      await this.setGatewayUi5Version();
    } else if (ui5Provider === 'Runtime') {
      //@ts-ignore
      await Config.server().update('resourcesProxy', ui5Provider, ConfigurationTarget.Workspace);
      Log.configurator(`Set resourcesProxy value to ${ui5Provider}`);

      await this.quickPickUi5RuntimeVersion();
    } else if (ui5Provider === 'CDN SAPUI5' || ui5Provider === 'CDN OpenUI5') {
      //@ts-ignore
      await Config.server().update('resourcesProxy', ui5Provider, ConfigurationTarget.Workspace);
      Log.configurator(`Set resourcesProxy value to ${ui5Provider}`);

      await this.setUi5Version();
    } else if (ui5Provider) {
      await this.setDestination(ui5Provider);
      await this.setGatewayUi5Version();
    }
    Server.restart();
  },

  async setGatewayUi5Version() {
    const sGatewayUri = String(Config.server('resourcesUri'));
    try {
      await this.configureGWVersion(sGatewayUri);
    } catch (oError: any) {
      Log.configurator(oError.message, Level.ERROR);
      await this.setUi5Version();
    }
  },

  async quickPickUi5Provider(): Promise<string> {
    return new Promise(async (resolve, reject) => {
      const ui5ProviderValue = String(Config.server('resourcesProxy'));
      const defaultItems = [
        {
          description: 'Use resources from gateway',
          label: 'Gateway',
        },
        {
          description: 'Use SAPUI5 CDN',
          label: 'CDN SAPUI5',
        },
        {
          description: 'Use OpenUI5 CDN',
          label: 'CDN OpenUI5',
        },
        {
          description: 'Use SAPUI5 Local Runtime (Download from tools.hana.ondemand.com)',
          label: 'Runtime',
        },
        {
          description: 'Without resources proxy',
          label: 'None',
        },
      ];

      const proxyDestinations: Array<any> | unknown = Config.server('proxyDestinations');
      let proxyDestinationsItems: Array<any> = [];
      if (Array.isArray(proxyDestinations)) {
        proxyDestinationsItems = proxyDestinations.map(({ url, name }) => {
          return {
            description: url,
            label: name,
          };
        });
      }
      const items = proxyDestinationsItems.concat(defaultItems);
      const quickpick = await window.createQuickPick();
      quickpick.ignoreFocusOut = true;
      quickpick.title = 'ui5-tools > Configurator > Ui5Provider: Select UI5 provider';
      quickpick.items = items;
      quickpick.placeholder = ui5ProviderValue;
      quickpick.canSelectMany = false;
      quickpick.onDidAccept(async () => {
        if (quickpick.selectedItems.length) {
          const value = quickpick.selectedItems[0].label;
          resolve(value);
        } else {
          const sMessage = Log.configurator('No ui5 provider configured');
          reject(sMessage);
        }
        quickpick.hide();
      });
      quickpick.show();
    });
  },

  async inputBoxGatewayUri(): Promise<string> {
    return new Promise(async (resolve, reject) => {
      const gatewayUri = String(Config.server('resourcesUri'));
      const inputBox = window.createInputBox();
      inputBox.title = 'ui5-tools > Configurator > Ui5Provider: Enter gateway url';
      inputBox.step = 1;
      inputBox.totalSteps = 1;
      inputBox.placeholder = gatewayUri;
      inputBox.value = gatewayUri;
      inputBox.ignoreFocusOut = true;
      inputBox.onDidAccept(async () => {
        if (inputBox.value) {
          //@ts-ignore
          await Config.server().update('resourcesUri', inputBox.value, ConfigurationTarget.Workspace);
          Log.configurator(`Set resourcesUri value to ${inputBox.value}`);
          resolve(inputBox.value);
        } else {
          const sMessage = Log.configurator('No gateway url configured');
          reject(sMessage);
        }
        inputBox.hide();
      });
      inputBox.show();
    });
  },

  async getDestination(destinationName: string): Promise<{ name: string; type: string; url: string }> {
    let proxyDestination;
    const proxyDestinations: Array<any> | unknown = Config.server('proxyDestinations');
    if (Array.isArray(proxyDestinations)) {
      proxyDestination = proxyDestinations.find((destination) => destination.name === destinationName);
    }
    return proxyDestination;
  },

  async setDestination(destinationName: string): Promise<void> {
    const proxyDestination = await this.getDestination(destinationName);
    if (proxyDestination) {
      //@ts-ignore
      await Config.server()?.update(
        'resourcesProxy',
        proxyDestination.type ?? 'Gateway',
        ConfigurationTarget.Workspace
      );
      Log.configurator(`Set resourcesProxy value to ${proxyDestination.type ?? 'Gateway'}`);

      //@ts-ignore
      await Config.server()?.update('resourcesUri', proxyDestination.url ?? 'Gateway', ConfigurationTarget.Workspace);
      Log.configurator(`Set resourcesUri value to ${proxyDestination.url ?? 'Gateway'}`);
    }
  },

  async setUi5Version() {
    let versions: Array<any>;
    try {
      const framework = Utils.getFramework();
      versions = await getUi5Versions(framework);
    } catch (error: any) {
      throw new Error(error);
    }

    try {
      let ui5Version;
      if (versions) {
        ui5Version = await this.quickPickUi5Version(versions);
      } else {
        ui5Version = await this.inputBoxUi5Version();
      }
      //@ts-ignore
      await Config.general().update('ui5Version', ui5Version, ConfigurationTarget.Workspace);

      Log.configurator(`Set ui5Version value ${ui5Version}`);
      return ui5Version;
    } catch (oError: any) {
      Log.configurator(oError.message, Level.ERROR);
      throw oError;
    }
  },

  async quickPickUi5Version(versionsMajor: Array<any>) {
    const major = await this.quickPickUi5VersionMajor(versionsMajor);
    const versionsMinor = versionsMajor.find((versionData) => {
      return versionData.label === major;
    });
    const version = await this.quickPickUi5VersionMinor(versionsMinor.patches);

    return version;
  },

  async quickPickUi5VersionMajor(versionsMajor: Array<any>) {
    return new Promise(async (resolve, reject) => {
      const ui5Version = Config.general('ui5Version') as string;

      const quickpick = await window.createQuickPick();
      quickpick.title = 'ui5-tools > Configurator > Ui5Provider: Select UI5 major version';
      quickpick.items = versionsMajor;
      quickpick.placeholder = ui5Version;
      quickpick.ignoreFocusOut = true;
      quickpick.step = 1;
      quickpick.totalSteps = 2;
      quickpick.canSelectMany = false;
      quickpick.onDidAccept(async () => {
        if (quickpick.selectedItems.length) {
          const value = quickpick.selectedItems[0].label;
          resolve(value);
        } else {
          reject('No major version selected');
        }
        quickpick.hide();
      });
      quickpick.show();
    });
  },

  async quickPickUi5VersionMinor(versionsMinor: Array<any>) {
    return new Promise(async (resolve, reject) => {
      const ui5Version = String(Config.general('ui5Version'));

      const quickpick = await window.createQuickPick();
      quickpick.title = 'ui5-tools > Configurator > Ui5Provider: Select UI5 minor version';
      quickpick.items = versionsMinor;
      quickpick.placeholder = ui5Version;
      quickpick.ignoreFocusOut = true;
      quickpick.step = 2;
      quickpick.totalSteps = 2;
      quickpick.canSelectMany = false;
      quickpick.onDidAccept(async () => {
        if (quickpick.selectedItems.length) {
          const value = quickpick.selectedItems[0].label;
          resolve(value);
        } else {
          reject('No minor version selected');
        }
        quickpick.hide();
      });
      quickpick.show();
    });
  },

  async inputBoxUi5Version() {
    return new Promise((resolve, reject) => {
      const framework = Utils.getFramework();
      const ui5Version = String(Config.general('ui5Version'));

      const inputBox = window.createInputBox();
      inputBox.title = `ui5-tools > Configurator > Ui5Provider: Enter ${framework} versions`;
      inputBox.step = 1;
      inputBox.totalSteps = 1;
      inputBox.placeholder = ui5Version;
      inputBox.value = ui5Version;
      inputBox.ignoreFocusOut = true;
      inputBox.onDidAccept(() => {
        if (inputBox.value) {
          resolve(inputBox.value);
        } else {
          reject('No version configured');
        }
        inputBox.hide();
      });
      inputBox.show();
    });
  },

  async configureGWVersion(sGatewayUri: string) {
    Log.configurator(`Fetching ui5Version from Gateway...`);
    const gatewayVersion = await this.getGatewayVersion(sGatewayUri);
    //@ts-ignore
    await Config.general().update('ui5Version', gatewayVersion.version, ConfigurationTarget.Workspace);
    Log.configurator(`Set ui5version value to ${gatewayVersion.version}`);
  },

  async getGatewayVersion(sGatewayUri: string): Promise<Record<string, any>> {
    const url = `${sGatewayUri}/sap/public/bc/ui5_ui5/1/resources/sap-ui-version.json`;
    const fileString = await Fetch.file(url);
    return JSON.parse(fileString);
  },

  async quickPickUi5RuntimeVersion() {
    const versions = await this.getRuntimeVersions();
    const major = await this.quickPickUi5RuntimeVersionMajor(versions);

    const version = await this.quickPickUi5RuntimeVersionMinor(major.patches);

    //@ts-ignore
    await Config.general().update('ui5Version', version.version, ConfigurationTarget.Workspace);
    Log.configurator(`Set ui5Version value ${version.version}`);

    if (!version.installed) {
      await this.downloadRuntime(version);
    }
    return version;
  },

  async quickPickUi5RuntimeVersionMajor(versions: Array<any>): Promise<VersionTree> {
    return new Promise(async (resolve, reject) => {
      const ui5Version = String(Config.general('ui5Version'));

      const quickpick = await window.createQuickPick();
      quickpick.title = 'ui5-tools > Configurator > Ui5Provider: Select UI5 major version';
      quickpick.items = versions.map(({ version, installed }) => {
        return { label: version, description: installed ? 'Installed' : '' };
      });
      quickpick.placeholder = ui5Version;
      quickpick.ignoreFocusOut = true;
      quickpick.step = 1;
      quickpick.totalSteps = 2;
      quickpick.canSelectMany = false;
      quickpick.onDidAccept(async () => {
        if (quickpick.selectedItems.length) {
          const value = quickpick.selectedItems[0].label;
          const versionMajor = versions.find((version) => {
            return version.version === value;
          });
          resolve(versionMajor);
        } else {
          reject('No major version selected');
        }
        quickpick.hide();
      });
      quickpick.show();
    });
  },

  async quickPickUi5RuntimeVersionMinor(versions: Array<VersionsItem>): Promise<VersionsItem> {
    return new Promise(async (resolve, reject) => {
      const ui5Version = String(Config.general('ui5Version'));

      const quickpick = await window.createQuickPick();
      quickpick.title = 'ui5-tools > Configurator > Ui5Provider: Select UI5 minor version';
      quickpick.items = versions.map(({ version, size, installed }) => {
        return {
          label: version,
          description: `${size}${installed ? ': Installed' : ''}`,
        };
      });
      quickpick.placeholder = ui5Version;
      quickpick.ignoreFocusOut = true;
      quickpick.step = 2;
      quickpick.totalSteps = 2;
      quickpick.canSelectMany = false;
      quickpick.onDidAccept(async () => {
        if (quickpick.selectedItems.length) {
          const value = quickpick.selectedItems[0].label;
          const versionMinor = versions.find((v) => {
            return v.version === value;
          });
          if (versionMinor) {
            resolve(versionMinor);
          }
        } else {
          reject('No minor version selected');
        }
        quickpick.hide();
      });
      quickpick.show();
    });
  },

  async getRuntimeFile(): Promise<HTMLElement> {
    const url = getRuntimeUrl();

    const stringUrl = await Fetch.file(url);

    return parse(stringUrl);
  },

  async getRuntimeVersions() {
    Log.configurator(`Downloading runtime versions list`);

    const document = await this.getRuntimeFile();
    const table = document.querySelector('#sapui5_tools_content table.plain');
    const rows = table?.querySelectorAll('tbody tr');

    const versionsTreeArray: Array<VersionTree> = [];
    const versionsTreeHash: VersionsTree = {};

    rows?.forEach(async (row) => {
      const firstCol = row.querySelectorAll('td');
      if (firstCol?.[0]?.innerHTML === 'Runtime') {
        const ui5Version = firstCol?.[1]?.innerHTML;

        const { major, minor } = parseUi5Version(ui5Version);
        let parentVersion = '';
        if (major && minor) {
          parentVersion = `${major}.${minor}`;
        }
        if (parentVersion) {
          const url = firstCol?.[3]?.querySelector('a')?.getAttribute('href') || '';
          if (url) {
            const size = firstCol?.[2]?.innerHTML;
            if (!versionsTreeHash[parentVersion]) {
              versionsTreeHash[parentVersion] = {
                version: parentVersion,
                patches: [],
                installed: false,
              };
              versionsTreeArray.push(versionsTreeHash[parentVersion]);
            }

            const runtimeFsPath = Utils.getRuntimeFsPath(true, ui5Version);
            const bInstalled = fs.existsSync(runtimeFsPath);

            const runtimeUrl = getRuntimeUrl();

            versionsTreeHash[parentVersion].installed = versionsTreeHash[parentVersion].installed || bInstalled;
            versionsTreeHash[parentVersion].patches.push({
              version: ui5Version,
              size: size,
              installed: bInstalled,
              url: `${runtimeUrl}/${url}`,
              oldVersion: row.classList.contains('oldVersionSapui5'),
            });
          }
        }
      }
    });
    Log.configurator(`Runtime list downloaded successfully`, Level.SUCCESS);

    return versionsTreeArray;
  },

  async downloadRuntime(version: VersionsItem) {
    const sMessage = Log.configurator(`Installing SAPUI5 ${version.version} runtime`);
    const headers = await this.acceptLicence();
    await window.withProgress(
      {
        title: sMessage,
        cancellable: false,
        location: ProgressLocation.Notification,
      },
      async (progress) => {
        try {
          progress.report({ increment: 10, message: 'Downloading...' });
          const zipBuffer = await Fetch.buffer(version.url, {
            headers,
          });
          const zipFile = new AdmZip(zipBuffer);

          zipFile.extractEntryTo('resources/', Utils.getRuntimeFsPath(), true, true);
          Log.configurator(`Unziping SAPUI5 ${version.version} runtime`);

          progress.report({ increment: 100 });
          const sMessage = Log.configurator(
            `Runtime version ${version.version} downloaded successfully`,
            Level.SUCCESS
          );
          window.showInformationMessage(sMessage);
        } catch (oErrorLicense: any) {
          const sMessage = Log.configurator(oErrorLicense.message, Level.ERROR);
          window.showErrorMessage(sMessage);
        }
      }
    );
  },

  async acceptLicence(): Promise<{ Cookie: string }> {
    return new Promise(async (resolve, reject) => {
      const runtimeUrl = getRuntimeUrl();
      const document = await this.getRuntimeFile();

      const scriptCode = document.getElementsByTagName('script')[1].text;

      const [cookieName] = scriptCode.match(`(?<=eulaConst.devLicense.cookieName = ').*(?=')`) ?? [];
      const [cookieValue] = scriptCode.match(`(?<=eulaConst.devLicense.cookieValue = ').*(?=')`) ?? [];
      const [eulaHeaderId] = scriptCode.match(`(?<=eulaConst.devLicense.eulaDialogHeaderElement = ').*(?=')`) ?? [];
      const [eulaTextId] = scriptCode.match(`(?<=eulaConst.devLicense.eulaTextElement = ').*(?=')`) ?? [];

      const eulaHeader = document.querySelector(`#${eulaHeaderId}`);
      const eulaHeaderHtml = eulaHeader?.innerHTML.replace('src="./', `src="${runtimeUrl}`);

      const eula = document.querySelector(`#${eulaTextId}`);
      const eulaText = eula?.innerText?.replace(/\n/g, '<br/>') ?? '';

      panelLicence?.dispose();

      panelLicence = window.createWebviewPanel('sapui5Eula', 'SAPUI5 EULA', ViewColumn.One, {
        enableScripts: true,
      });
      const htmlRendered = await ejs.renderFile(
        path.join(Utils.getExtensionFsPath(), 'static', 'scripts', 'eula.ejs'),
        {
          eulaHeaderHtml,
          eulaText,
        }
      );
      panelLicence.webview.html = htmlRendered;

      let bClosed = false;
      panelLicence.webview.onDidReceiveMessage((message) => {
        bClosed = true;
        if (message.command === 'reject') {
          const sMessage = Log.configurator('SAPUI5 EULA NOT Accepted', Level.ERROR);
          reject(new Error(sMessage));
        } else {
          Log.configurator('SAPUI5 EULA Accepted', Level.INFO);
          resolve({
            Cookie: `${cookieName}=${cookieValue}`,
          });
        }
        panelLicence?.dispose();
      });

      panelLicence.onDidDispose(() => {
        panelLicence = undefined;
        if (!bClosed) {
          const sMessage = Log.configurator('SAPUI5 EULA NOT Accepted', Level.ERROR);
          reject(new Error(sMessage));
        }
      });
    });

    // }
  },

  async uninstallRuntimeWizard() {
    Log.configurator(`Uninstall SAPUI5 Runtime`);
    const fsPathRuntimeBase = Utils.getRuntimeFsPathBase();
    let aVersions: string[] = [];
    try {
      aVersions = (await fs.promises.readdir(fsPathRuntimeBase, { withFileTypes: true }))
        .filter((oEntry) => oEntry.isDirectory())
        .map((oEntry) => oEntry.name);
    } catch {
      // no runtime folder yet
    }
    if (!aVersions.length) {
      const sMessage = Log.configurator(`Uninstall SAPUI5 Runtime: no SAPUI5 runtime versions installed`);
      window.showInformationMessage(sMessage);
      return;
    }
    aVersions.sort(compareVersionsDesc);
    const sConfigured = String(Config.general('ui5Version') ?? '');

    const quickpick = window.createQuickPick<QuickPickItem & { version: string; size?: number }>();
    quickpick.title = 'ui5-tools > Configurator: Uninstall SAPUI5 Runtime';
    quickpick.placeholder = 'Select the SAPUI5 versions to uninstall';
    quickpick.canSelectMany = true;
    quickpick.ignoreFocusOut = true;
    quickpick.matchOnDescription = true;
    const toItem = (sVersion: string, iSize?: number) => ({
      version: sVersion,
      size: iSize,
      label: sVersion,
      description: [
        iSize === undefined ? 'calculating size…' : formatSize(iSize),
        sVersion === sConfigured ? 'in use (ui5-tools.general.ui5Version)' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    });
    quickpick.items = aVersions.map((sVersion) => toItem(sVersion));
    quickpick.busy = true;
    quickpick.show();

    // sizes in the background: the list can be used meanwhile
    const mSizes: Map<string, number> = new Map();
    Promise.all(
      aVersions.map(async (sVersion) => {
        mSizes.set(sVersion, await folderSize(path.join(fsPathRuntimeBase, sVersion)));
        const aSelected = new Set(quickpick.selectedItems.map((oItem) => oItem.version));
        const aItems = aVersions.map((sItem) => toItem(sItem, mSizes.get(sItem)));
        quickpick.items = aItems;
        quickpick.selectedItems = aItems.filter((oItem) => aSelected.has(oItem.version));
      })
    ).finally(() => {
      quickpick.busy = false;
      const iTotal = [...mSizes.values()].reduce((iSum, iSize) => iSum + iSize, 0);
      quickpick.placeholder = `Select the SAPUI5 versions to uninstall (${aVersions.length} installed, ${formatSize(iTotal)})`;
    });

    quickpick.onDidAccept(async () => {
      const aSelected = quickpick.selectedItems.map((oItem) => oItem.version);
      quickpick.hide();
      if (!aSelected.length) {
        return;
      }
      if (aSelected.includes(sConfigured)) {
        const sAnswer = await window.showWarningMessage(
          `SAPUI5 ${sConfigured} is the version in use (ui5-tools.general.ui5Version). Uninstall it anyway? It will be downloaded again when the Runtime resources are needed.`,
          { modal: true },
          'Uninstall'
        );
        if (sAnswer !== 'Uninstall') {
          return;
        }
      }
      let iFreed = 0;
      const aUninstalled: string[] = [];
      for (const sVersion of aSelected) {
        try {
          const iSize = mSizes.get(sVersion) ?? (await folderSize(path.join(fsPathRuntimeBase, sVersion)));
          await this.uninstallUi5Runtime(sVersion, false);
          iFreed += iSize;
          aUninstalled.push(sVersion);
        } catch {
          // already reported
        }
      }
      if (aUninstalled.length) {
        const sMessage = Log.configurator(
          `Uninstall SAPUI5 Runtime: ${aUninstalled.join(', ')} uninstalled, ${formatSize(iFreed)} freed`
        );
        window.showInformationMessage(sMessage);
      }
    });
    quickpick.onDidHide(() => quickpick.dispose());
  },

  async uninstallUi5Runtime(ui5Version: string, bNotify = true) {
    Log.configurator(`Uninstall SAPUI5 Runtime: Selected ${ui5Version} version`);
    try {
      const fsVersionPath = Utils.getRuntimeFsPath(false, ui5Version);
      const fsVersionUri = Uri.file(fsVersionPath);
      await workspace.fs.delete(fsVersionUri, { recursive: true, useTrash: false });

      const sMessage = Log.configurator(`Uninstall SAPUI5 Runtime: ${ui5Version} uninstalled successfully`);
      if (bNotify) {
        window.showInformationMessage(sMessage);
      }
    } catch (oError) {
      const sMessage = Log.configurator(
        `Uninstall SAPUI5 Runtime: unable to uninstall ${ui5Version} version`,
        Level.ERROR
      );
      window.showErrorMessage(sMessage);
      throw oError;
    }
  },
};
