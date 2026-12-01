import { workspace, window, RelativePattern, ProgressLocation, Progress, QuickPickItem } from 'vscode';
// 1.0.23 (pinned): ADT Team Provider API, file by file, for legacy systems (SAP_UI < 753)
//@ts-ignore
import ui5DeployerCore from 'ui5-nwabap-deployer-core';
// 2.x: OData service /UI5/ABAP_REPOSITORY_SRV, one zip, SAP_UI 753 or newer
//@ts-ignore
import ui5DeployerCoreRepository from 'ui5-nwabap-deployer-core-v2';
//@ts-ignore
import TransportManager from 'ui5-nwabap-deployer-core/lib/TransportManager';
import deepmerge from 'deepmerge';
import fs from 'fs';
import { createHash } from 'crypto';

import Log from '../Utils/LogVscode';
import Utils from '../Utils/ExtensionVscode';
import Config from '../Utils/ConfigVscode';
import { DeployMassive, DeployMethod, DeployOptions, Level, DeployStatus, Ui5ToolsConfiguration } from '../Types/Types';
import Ui5Project from '../Project/Ui5Project';
import Finder from '../Project/Finder';
import Fetch from '../Utils/Fetch';

const oLogger = Log.newLogProviderDeployer();

/** Deploy method detected for every system (server + client) in this session */
const detectedMethods: Map<string, Promise<Exclude<DeployMethod, 'Auto'>>> = new Map();

/**
 * Credentials checked in this session, by system + user + password hash. Credentials rejected with 401 are never
 * sent again to that system (every failed logon counts towards locking the SAP user, e.g. in multiple deploys).
 */
const acceptedCredentials: Set<string> = new Set();
const rejectedCredentials: Set<string> = new Set();

function getSystemUrl(oDeployOptions: DeployOptions) {
  return String(oDeployOptions.conn?.server ?? '').replace(/\/*$/, '');
}

function getCredentialsKey(oDeployOptions: DeployOptions) {
  const sPasswordHash = createHash('sha256')
    .update(oDeployOptions.auth?.pwd ?? '')
    .digest('hex');
  return [
    getSystemUrl(oDeployOptions),
    oDeployOptions.conn?.client ?? '',
    oDeployOptions.auth?.user ?? '',
    sPasswordHash,
  ].join('|');
}

export default {
  async askProjectToDeploy(oOptions?: { skipBuild?: boolean }): Promise<void> {
    let ui5Project: Ui5Project | undefined;
    try {
      Log.deployer(`Asking project to deploy`);
      const ui5Projects = await Finder.getAllUI5ProjectsArray();
      if (ui5Projects.length > 1) {
        const qpOptions: Array<QuickPickItem> = [];
        ui5Projects.forEach((app) => {
          qpOptions.push({
            label: app.folderName,
            description: app.namespace,
          });
        });
        // ask for a project

        const ui5ProjectToDeploy: QuickPickItem = await new Promise(async (resolve, reject) => {
          const ui5ProjectToDeployQp = await window.createQuickPick();
          ui5ProjectToDeployQp.title = 'ui5-tools > Deployer > Select UI5 project';
          ui5ProjectToDeployQp.items = qpOptions;
          ui5ProjectToDeployQp.placeholder = 'Select UI5 project to deploy';
          ui5ProjectToDeployQp.canSelectMany = false;
          ui5ProjectToDeployQp.ignoreFocusOut = true;
          ui5ProjectToDeployQp.onDidAccept(async () => {
            if (ui5ProjectToDeployQp.selectedItems.length) {
              resolve(ui5ProjectToDeployQp.selectedItems[0]);
            } else {
              reject('No UI5 project selected');
            }
            ui5ProjectToDeployQp.hide();
          });
          ui5ProjectToDeployQp.show();
        });

        // fspath from selected project
        ui5Project = ui5Projects.find((app) => {
          return app.namespace == ui5ProjectToDeploy.description;
        });
      } else if (ui5Projects.length == 1) {
        // only one project
        ui5Project = ui5Projects[0];
      }
    } catch (e) {
      ui5Project = undefined;
    }
    try {
      if (ui5Project) {
        await this.askCreateReuseTransport(ui5Project, oOptions);
      }
    } catch (oError: any) {
      Log.deployer(oError.message, Level.ERROR);
    }
  },

  async deployMultipleProjects(bDefaultSelected = false): Promise<void> {
    const allUi5Projects = await Finder.getAllUI5ProjectsArray();
    if (!allUi5Projects.length) {
      return;
    }
    const askOptions = [
      {
        label: `Ask individual deploy for every ui5 project`,
        description: 'Ask',
      },
      {
        label: `Create a new transport for every ui5 project`,
        description: 'CreateEach',
      },
      {
        label: `Use ui5tools.json config file for every ui5 project`,
        description: 'UseTools',
      },
    ];

    const selTransportOption: QuickPickItem = await new Promise(async (resolve, reject) => {
      const selTransportOptionQp = await window.createQuickPick();
      selTransportOptionQp.title = 'ui5-tools > Deployer > Deploy multiple ui5 projects';
      selTransportOptionQp.items = askOptions;
      selTransportOptionQp.placeholder = ``;
      selTransportOptionQp.canSelectMany = false;
      selTransportOptionQp.ignoreFocusOut = true;
      selTransportOptionQp.onDidAccept(async () => {
        if (selTransportOptionQp.selectedItems.length) {
          resolve(selTransportOptionQp.selectedItems[0]);
        } else {
          const sMessage = Log.deployer('No method selected', Level.ERROR);
          window.showErrorMessage(sMessage);
          reject(sMessage);
        }
        selTransportOptionQp.hide();
      });
      selTransportOptionQp.show();
    });
    const sMethod = selTransportOption.description ?? '';

    let ui5Projects: Ui5Project[] = [];
    Log.deployer(`Asking projects to deploy`);
    try {
      const qpOptions: Array<QuickPickItem> = [];
      allUi5Projects.forEach((app) => {
        qpOptions.push({
          label: app.folderName,
          description: app.namespace,
        });
      });

      const ui5ProjectToDeployQp = await window.createQuickPick();
      ui5ProjectToDeployQp.title = 'ui5-tools > Deployer > Select UI5 project';
      ui5ProjectToDeployQp.items = qpOptions;

      ui5ProjectToDeployQp.selectedItems = bDefaultSelected ? qpOptions : [];

      ui5ProjectToDeployQp.placeholder = 'Select UI5 project to deploy';
      ui5ProjectToDeployQp.canSelectMany = true;
      ui5ProjectToDeployQp.ignoreFocusOut = true;
      ui5ProjectToDeployQp.show();

      const ui5ProjectsToDeploy: readonly QuickPickItem[] = await new Promise((resolve, reject) => {
        ui5ProjectToDeployQp.onDidAccept(() => {
          ui5ProjectToDeployQp.hide();
          if (ui5ProjectToDeployQp.selectedItems.length) {
            resolve(ui5ProjectToDeployQp.selectedItems);
          } else {
            const sMessage = Log.deployer('No UI5 project selected', Level.ERROR);
            window.showErrorMessage(sMessage);
            reject(sMessage);
          }
        });
      });

      ui5Projects = ui5ProjectsToDeploy.reduce((acc, cur) => {
        const ui5Project = allUi5Projects.find((ui5Project) => ui5Project.namespace == cur.description);
        if (ui5Project) {
          acc.push(ui5Project);
        }
        return acc;
      }, ui5Projects);
    } catch (e) {
      ui5Projects = [];
    }

    await window.withProgress(
      {
        location: ProgressLocation.Notification,
        title: `ui5-tools > Deploying all`,
        cancellable: true,
      },
      async (progress, token) => {
        const oMassiveOptions: DeployMassive = {
          method: sMethod,
          transportno: '',
        };
        const oResults = {
          [DeployStatus.Success]: 0,
          [DeployStatus.Error]: 0,
        };
        progress.report({ increment: 0 });

        const oEnv = Utils.loadEnv();
        const oUserPassword = {
          auth: {
            user: oEnv.UI5TOOLS_DEPLOY_USER || '',
            pwd: oEnv.UI5TOOLS_DEPLOY_PASSWORD || '',
          },
        };
        // @ts-ignore
        await this.getUserPass(oUserPassword);

        let transport_text = '';
        if (sMethod === 'CreateEach') {
          transport_text = await new Promise((resolve) => {
            const inputBox = window.createInputBox();
            inputBox.title = 'ui5-tools > Deployer > Enter generic transport text';
            inputBox.placeholder = 'Enter transport text. Leave empty for custom transport text in every ui5 project';
            inputBox.ignoreFocusOut = true;
            inputBox.onDidAccept(() => {
              resolve(inputBox.value);
              inputBox.hide();
            });
            inputBox.show();
          });
        }

        for (let i = 0; !token.isCancellationRequested && i < ui5Projects.length; i++) {
          const ui5Project = ui5Projects[i];
          try {
            const ui5ProjectConfig = await ui5Project.getUi5ToolsFile();
            const oDeployOptions = await this.getDeployOptions(ui5ProjectConfig);
            const oDeployOptionsUserPass = {
              ...oDeployOptions,
              ...oUserPassword,
            };
            oDeployOptionsUserPass.ui5.transport_text = transport_text;

            progress.report({
              increment: 100 / ui5Projects.length,
              message: `${ui5Project.folderName} (${i + 1}/${ui5Projects.length})`,
            });

            if (sMethod === 'Ask') {
              await this.askCreateReuseTransport(ui5Project, oMassiveOptions);
            } else if (sMethod === 'CreateEach') {
              await this.createTransport(ui5Project, oDeployOptionsUserPass);
              await this.deployProject(ui5Project, oDeployOptions, oMassiveOptions);
            } else if (sMethod === 'UseTools') {
              await this.deployProject(ui5Project, oDeployOptions, oMassiveOptions);
            }
            oResults[DeployStatus.Success]++;
          } catch (oError: any) {
            oResults[DeployStatus.Error]++;
            Log.deployer(oError.message, Level.ERROR);
          }
        }
        const sMessage = Log.deployer(
          `Deploy finished with ${oResults[DeployStatus.Success]} projects deployed and ${
            oResults[DeployStatus.Error]
          } not deployed`,
          Level.SUCCESS
        );
        window.showInformationMessage(sMessage);
      }
    );
  },

  async askCreateReuseTransport(ui5Project: Ui5Project, oMassiveOptions?: DeployMassive): Promise<DeployStatus> {
    let oDeployOptions: DeployOptions;
    try {
      if (ui5Project) {
        // let ui5ProjectConfig = await ui5Project.getUi5ToolsFile();

        // if (!ui5ProjectConfig) {
        const ui5ProjectConfig = await this.createConfigFile(ui5Project);
        // }

        const oDeployOptionsFs = await this.getDeployOptions(ui5ProjectConfig);
        let sOption;

        if (oMassiveOptions?.transportno) {
          Log.deployer(`Using transportno ${oMassiveOptions.transportno}...`);
          oDeployOptions = deepmerge({}, oDeployOptionsFs);
          sOption = oMassiveOptions.transportno;
        } else {
          Log.deployer(`Asking create or update transportno...`);

          const qpOptions = [
            {
              label: `Search/Update existing transport`,
              description: 'Update',
            },
            {
              label: `Create new transport`,
              description: 'Create',
            },
            {
              label: `Use ui5tools.json config file`,
              description: 'Read',
            },
          ];

          if (oDeployOptionsFs?.ui5?.transportno) {
            qpOptions.unshift({
              label: `Update transportno ${oDeployOptionsFs.ui5.transportno}`,
              description: oDeployOptionsFs.ui5.transportno,
            });
          }

          const selTransportOption: QuickPickItem = await new Promise(async (resolve, reject) => {
            const selTransportOptionQp = await window.createQuickPick();
            selTransportOptionQp.title = 'ui5-tools > Deployer > Update or create transport';
            selTransportOptionQp.items = qpOptions;
            selTransportOptionQp.placeholder = `Create or update transport for ${ui5Project.folderName} project`;
            selTransportOptionQp.canSelectMany = false;
            selTransportOptionQp.onDidAccept(async () => {
              if (selTransportOptionQp.selectedItems.length) {
                resolve(selTransportOptionQp.selectedItems[0]);
              } else {
                reject('No UI5 project selected');
              }
              selTransportOptionQp.hide();
            });
            selTransportOptionQp.show();
          });
          sOption = selTransportOption.description;
          oDeployOptions = deepmerge({}, oDeployOptionsFs);

          await this.getUserPass(oDeployOptions);
        }
        switch (sOption) {
          case undefined:
          case '':
            throw new Error('Deploy canceled');
          case 'Create':
            await this.createTransport(ui5Project, oDeployOptions);
            break;
          case 'Update':
            await this.updateTransport(ui5Project, oDeployOptions);
            break;
          case 'Read':
            Log.deployer(`Using ui5tools.json file`);
            break;
          default:
            await this.updateTransport(ui5Project, oDeployOptions, sOption);
            break;
        }
        if (oMassiveOptions?.method) {
          oMassiveOptions.transportno = String(oDeployOptions.ui5.transportno);
        }
        await this.deployProject(ui5Project, oDeployOptions, oMassiveOptions);
      }
    } catch (oError: any) {
      Log.deployer(oError.message, Level.ERROR);
      window.showErrorMessage(oError.message);
      throw oError;
    }
    return DeployStatus.Success;
  },

  async createTransport(ui5Project: Ui5Project, oDeployOptions: DeployOptions) {
    await this.checkCredentials(oDeployOptions);
    const sDate = new Date().toLocaleString();
    const sDefaultText = `${ui5Project.folderName}: ${sDate}`;

    let transport_text = oDeployOptions.ui5.transport_text;
    if (!transport_text) {
      try {
        transport_text = await new Promise((resolve) => {
          const inputBox = window.createInputBox();
          inputBox.title = 'ui5-tools > Deployer > Create transport > Enter transport text';
          inputBox.placeholder = 'Enter transport text';
          inputBox.ignoreFocusOut = true;
          inputBox.onDidAccept(() => {
            resolve(inputBox.value);
            inputBox.hide();
          });
          inputBox.show();
        });
      } catch (oError) {
        throw new Error('Create transport canceled');
      }
    }

    if (!transport_text) {
      transport_text = sDefaultText;
    } else if (Config.deployer('autoPrefixBSP')) {
      transport_text = `${oDeployOptions.ui5.bspcontainer}: ${transport_text}`;
    }
    oDeployOptions.ui5.transport_text = transport_text;
    oDeployOptions.ui5.create_transport = false;
    oDeployOptions.ui5.transportno = '';
    oDeployOptions.ui5.transport_use_user_match = false;

    const processReject = Fetch.setUnautorized(
      oDeployOptions.conn?.useStrictSSL,
      !!Config.deployer('rejectUnauthorized')
    );
    const oTransportManager = this.getTransportManager(oDeployOptions);

    const transportno: string = await new Promise((resolve, reject) => {
      oTransportManager.createTransport(
        oDeployOptions.ui5.package,
        oDeployOptions.ui5.transport_text,
        async function (oError: Error, sTransportNo: string) {
          processReject.restore();
          if (oError) {
            reject(oError);
          }
          resolve(sTransportNo);
        }
      );
    });
    oDeployOptions.ui5.transportno = transportno;
  },

  async updateTransport(ui5Project: Ui5Project, oDeployOptions: DeployOptions, transportno?: string) {
    await this.checkCredentials(oDeployOptions);
    if (!transportno) {
      try {
        const uri = oDeployOptions.conn.server;
        const client = oDeployOptions.conn.client;

        const orders: any[] = await new Promise((resolve) => {
          window.withProgress(
            {
              location: ProgressLocation.Notification,
              title: `ui5-tools > Importing Transports List...`,
              cancellable: false,
            },
            async () => {
              Log.deployer(`Getting Transports list from ${uri}...`);
              try {
                const transportDataXML = await Fetch.getXMLFile(
                  `${uri}/sap/bc/adt/cts/transportrequests?targets=false&user=*&sap-client=${client}`,
                  oDeployOptions.auth
                );
                resolve(transportDataXML?.['tm:root']?.['tm:workbench']?.['tm:modifiable']?.['tm:request'] ?? []);
              } catch (oError: any) {
                resolve([]);
              }
            }
          );
        });
        if (!orders.length) {
          Log.deployer(`There are no transports.`, Level.ERROR);
          throw new Error('No transports found');
        }

        const selTransportOption: QuickPickItem = await new Promise(async (resolve, reject) => {
          const selTransportOptionQp = await window.createQuickPick();
          selTransportOptionQp.title = 'ui5-tools > Deployer > Select existing transport';
          selTransportOptionQp.items = orders.map((order: any) => {
            return {
              label: `${order['@_tm:desc']} - ${order['@_tm:owner']}`,
              description: order['@_tm:number'],
            };
          });
          selTransportOptionQp.placeholder = `Select a transport for ${ui5Project.folderName} project`;
          selTransportOptionQp.canSelectMany = false;
          if (Config.deployer('autoPrefixBSP')) {
            selTransportOptionQp.value = `${oDeployOptions.ui5.bspcontainer}: `;
          }
          selTransportOptionQp.ignoreFocusOut = true;
          selTransportOptionQp.onDidAccept(async () => {
            if (selTransportOptionQp.selectedItems.length) {
              resolve(selTransportOptionQp.selectedItems[0]);
            } else {
              reject('No UI5 project selected');
            }
            selTransportOptionQp.hide();
          });
          selTransportOptionQp.show();
        });

        transportno = selTransportOption.description;
      } catch (oError) {
        transportno = undefined;
      }

      if (!transportno) {
        Log.deployer(`Asking to enter transportno`, Level.ERROR);
        try {
          transportno = await new Promise((resolve) => {
            const inputBox = window.createInputBox();
            inputBox.title = 'ui5-tools > Deployer > Update transport > Enter transport number';
            inputBox.placeholder = 'Enter the transport number';
            inputBox.ignoreFocusOut = true;
            inputBox.onDidAccept(() => {
              resolve(inputBox.value);
              inputBox.hide();
            });
            inputBox.show();
          });
        } catch (oError) {
          transportno = undefined;
        }
      }
    }

    if (!transportno) {
      throw new Error('No transport selected');
    }

    oDeployOptions.ui5.transportno = transportno;
    oDeployOptions.ui5.create_transport = false;
    oDeployOptions.ui5.transport_text = '';
    oDeployOptions.ui5.transport_use_user_match = false;
  },

  getTransportManager(oDeployOptions: DeployOptions) {
    return new TransportManager(oDeployOptions, oLogger);
  },

  async deployProject(
    ui5Project: Ui5Project,
    oDeployOptions: DeployOptions,
    oMassiveOptions?: DeployMassive
  ): Promise<void> {
    if (ui5Project) {
      const folderName = ui5Project.folderName;
      Log.deployer(`Deploying ${folderName}`);
      await window.withProgress(
        {
          location: ProgressLocation.Notification,
          title: `ui5-tools > Deploying app ${folderName}`,
          cancellable: true,
        },
        async (progress, token) => {
          token.onCancellationRequested(() => {
            throw new Error('Deploy canceled');
          });

          if (!oMassiveOptions?.skipBuild) {
            await ui5Project.build({ progress, multiplier: 0.5 });
          }
          await this.deploy({ ui5Project, oDeployOptions, progress, multiplier: 0.5 });

          const sMessage = Log.deployer(`Project ${ui5Project.folderName} deployed!`);

          if (oMassiveOptions?.method) {
            window.showInformationMessage(sMessage);
          }
        }
      );
    }
  },

  async deploy({
    ui5Project,
    oDeployOptions,
    progress,
    multiplier = 1,
  }: {
    ui5Project: Ui5Project;
    oDeployOptions: DeployOptions;
    progress?: Progress<any>;
    multiplier: number;
  }) {
    let message: string;

    const ui5ProjectConfig = await ui5Project.getUi5ToolsFile();
    const sType = ui5ProjectConfig?.deployer?.type || '';

    if (sType === 'Gateway') {
      // Authentication
      message = Log.deployer('Gateway destination found');
      progress?.report({ increment: 20 * multiplier, message });

      this.autoSaveOrder(ui5Project, oDeployOptions);

      const processReject = Fetch.setUnautorized(
        oDeployOptions.conn?.useStrictSSL,
        !!Config.deployer('rejectUnauthorized')
      );
      try {
        const patternFiles = new RelativePattern(ui5Project.fsPathDeploy, `**/*`);
        const aProjectFiles = await workspace.findFiles(patternFiles);
        const aProjectResources = await Promise.all(
          aProjectFiles.map(async (file) => {
            return {
              path: file.fsPath.replace(ui5Project.fsPathDeploy, '').split('\\').join('/'),
              content: fs.readFileSync(file.fsPath, { encoding: null }),
            };
          })
        );
        await this.checkCredentials(oDeployOptions);
        const sMethod = await this.getDeployMethod(ui5ProjectConfig, oDeployOptions);
        if (sMethod === 'ABAP Repository') {
          Log.deployer(`Deploying ${aProjectResources.length} files as a zip with /UI5/ABAP_REPOSITORY_SRV`);
          progress?.report({ increment: 10 * multiplier, message: 'Deploy in process...' });
          // zip entries must be relative (the ADT deployer uses paths starting with "/")
          const aZipResources = aProjectResources.map((oResource) => ({
            ...oResource,
            path: oResource.path.replace(/^\/+/, ''),
          }));
          await ui5DeployerCoreRepository.deployUI5toNWABAP(oDeployOptions, aZipResources, oLogger);
          progress?.report({ increment: 70 * multiplier, message: 'Deployed' });
        } else {
          Log.deployer(`Deploying ${aProjectResources.length} files with the ADT Team Provider API (legacy)`);
          const iIncrement = 80;
          const iStep = iIncrement / aProjectResources.length;

          const oLoggerProgress = deepmerge(oLogger, {
            log: (sText: string) => {
              if (sText.indexOf('file ') === 0) {
                progress?.report({ increment: iStep * multiplier, message: 'Deploy in process...' });
              }
              oLogger.log(sText);
            },
          });

          await ui5DeployerCore.deployUI5toNWABAP(oDeployOptions, aProjectResources, oLoggerProgress);
        }

        processReject.restore();
      } catch (oError: any) {
        progress?.report({ increment: 100 * multiplier, message: oError.message });
        processReject.restore();

        throw new Error(oError);
      }
    } else {
      const sError = 'No configuration file found';
      progress?.report({ increment: 100 * multiplier, message: sError });
      throw new Error(sError);
    }
  },

  /**
   * Checks the credentials once per system with a single request (ADT discovery, used by every deploy and transport
   * operation) before sending them anywhere else. Credentials rejected with 401 fail right away without requests.
   */
  async checkCredentials(oDeployOptions: DeployOptions) {
    const sKey = getCredentialsKey(oDeployOptions);
    if (rejectedCredentials.has(sKey)) {
      throw new Error(
        `User ${oDeployOptions.auth?.user} was rejected (401) by ${getSystemUrl(oDeployOptions)} in this session. ` +
          'Not trying again with the same password, to avoid locking the user: fix the user/password and deploy again'
      );
    }
    if (acceptedCredentials.has(sKey)) {
      return;
    }
    const sClient = oDeployOptions.conn?.client;
    const sUrl = `${getSystemUrl(oDeployOptions)}/sap/bc/adt/discovery${sClient ? `?sap-client=${sClient}` : ''}`;
    const bIgnoreCertErrors = oDeployOptions.conn?.useStrictSSL === false && !Config.deployer('rejectUnauthorized');
    let iStatus: number;
    try {
      iStatus = await Fetch.status(sUrl, oDeployOptions.auth ?? {}, bIgnoreCertErrors);
    } catch (oError: any) {
      throw new Error(`Cannot connect to ${getSystemUrl(oDeployOptions)}: ${oError.cause?.message ?? oError.message}`);
    }
    if (iStatus === 401) {
      throw this.rejectCredentials(oDeployOptions);
    }
    if (iStatus >= 200 && iStatus < 300) {
      acceptedCredentials.add(sKey);
    }
    // other statuses: the deploy/transport request reports its own error
  },

  /** Remembers credentials rejected with 401 and returns the error to throw */
  rejectCredentials(oDeployOptions: DeployOptions) {
    rejectedCredentials.add(getCredentialsKey(oDeployOptions));
    const sMessage = `Unauthorized (401) in ${getSystemUrl(oDeployOptions)} for user ${oDeployOptions.auth?.user}: check user and password. They will not be sent again in this session to avoid locking the user`;
    Log.deployer(sMessage, Level.ERROR);
    return new Error(sMessage);
  },

  /**
   * Deploy method of a project: ui5-tools.json (deployer.method), then the ui5-tools.deployer.method setting.
   * "Auto" checks once per system whether it provides the /UI5/ABAP_REPOSITORY_SRV service.
   */
  async getDeployMethod(
    ui5ProjectConfig: Ui5ToolsConfiguration | undefined,
    oDeployOptions: DeployOptions
  ): Promise<Exclude<DeployMethod, 'Auto'>> {
    const sMethod = (ui5ProjectConfig?.deployer?.method || Config.deployer('method') || 'Auto') as DeployMethod;
    if (sMethod !== 'Auto') {
      return sMethod;
    }
    const sServer = getSystemUrl(oDeployOptions);
    const sClient = oDeployOptions.conn.client ?? '';
    const sKey = `${sServer}|${sClient}`;
    let pMethod = detectedMethods.get(sKey);
    if (!pMethod) {
      pMethod = this.detectDeployMethod(sServer, sClient, oDeployOptions);
      detectedMethods.set(sKey, pMethod);
      // do not remember failed checks (e.g. wrong password)
      pMethod.catch(() => detectedMethods.delete(sKey));
    }
    return pMethod;
  },

  async detectDeployMethod(
    sServer: string,
    sClient: string,
    oDeployOptions: DeployOptions
  ): Promise<Exclude<DeployMethod, 'Auto'>> {
    const sUrl = `${sServer}/sap/opu/odata/UI5/ABAP_REPOSITORY_SRV/$metadata${sClient ? `?sap-client=${sClient}` : ''}`;
    const bIgnoreCertErrors = oDeployOptions.conn.useStrictSSL === false && !Config.deployer('rejectUnauthorized');
    let iStatus: number;
    try {
      iStatus = await Fetch.status(sUrl, oDeployOptions.auth, bIgnoreCertErrors);
    } catch (oError: any) {
      throw new Error(`Cannot connect to ${sServer}: ${oError.cause?.message ?? oError.message}`);
    }
    if (iStatus === 401) {
      throw this.rejectCredentials(oDeployOptions);
    }
    if (iStatus >= 200 && iStatus < 300) {
      Log.deployer(`${sServer} provides /UI5/ABAP_REPOSITORY_SRV: deploying with the UI5 ABAP repository service`);
      return 'ABAP Repository';
    }
    const sReason =
      iStatus === 404
        ? 'service not available (SAP_UI < 753 or service not activated, SAP note 2999557)'
        : iStatus === 403
          ? 'no authorization for the service'
          : `unexpected status ${iStatus}`;
    Log.deployer(
      `${sServer}: /UI5/ABAP_REPOSITORY_SRV ${sReason}. Deploying with the ADT Team Provider API (legacy)`,
      iStatus === 404 ? Level.LOG : Level.WARNING
    );
    return 'ADT';
  },

  async autoSaveOrder(ui5Project: Ui5Project, oDeployOptions: DeployOptions) {
    const bAutoSaveOrder = Config.deployer('autoSaveOrder');
    if (bAutoSaveOrder) {
      const ui5ProjectConfig = await ui5Project.getUi5ToolsFile();
      if (ui5ProjectConfig.deployer?.type == 'Gateway' && typeof ui5ProjectConfig.deployer?.options?.ui5 === 'object') {
        ui5ProjectConfig.deployer.options.ui5.transportno = oDeployOptions.ui5.transportno;
      }
      await ui5Project.setUi5ToolsFile(ui5ProjectConfig);
    }
  },

  async createConfigFile(ui5Project: Ui5Project) {
    const ui5ProjectConfig = await ui5Project.getUi5ToolsFile();
    let bChange = !!ui5ProjectConfig;

    const oConfigFile: Ui5ToolsConfiguration = deepmerge(
      {
        deployer: {
          type: 'Gateway',
          options: {
            conn: {
              server: '',
              client: '100',
            },
            // auth: {},
            ui5: {
              language: 'EN',
              package: '',
              bspcontainer: '',
              bspcontainer_text: '',
              calc_appindex: true,
            },
          },
        },
      },
      ui5ProjectConfig ?? {}
    );
    if (!ui5ProjectConfig) {
      Log.deployer(`Create ui5-tools.json file?`);
      const qpOptions = [
        {
          label: `Yes`,
        },
        {
          label: `No`,
        },
      ];

      const selTransportOption: QuickPickItem = await new Promise(async (resolve, reject) => {
        const selTransportOptionQp = await window.createQuickPick();
        selTransportOptionQp.title = 'ui5-tools > Deployer > Create ui5-tools.json file?';
        selTransportOptionQp.items = qpOptions;
        selTransportOptionQp.placeholder = `Project ${ui5Project.folderName} does not have a ui5-tools.json file, create it now?`;
        selTransportOptionQp.canSelectMany = false;
        selTransportOptionQp.onDidAccept(async () => {
          if (selTransportOptionQp.selectedItems.length) {
            resolve(selTransportOptionQp.selectedItems[0]);
          } else {
            reject('No UI5 project selected');
          }
          selTransportOptionQp.hide();
        });
        selTransportOptionQp.show();
      });
      if (!selTransportOption || selTransportOption.label !== 'Yes') {
        Log.deployer(`Abort creation`);
        throw new Error(`File ui5tools.json not found for project ${ui5Project.folderName}`);
      }
    }

    if (!oConfigFile.deployer.options.conn.server) {
      bChange = true;
      const sServer: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > Server Url';
        inputBox.step = 1;
        inputBox.totalSteps = 6;
        inputBox.placeholder = `protocol://host:port`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sServer) {
        throw new Error(`No server url found`);
      }
      Log.deployer(`ui5-tools.json: Server ${sServer}`);
      oConfigFile.deployer.options.conn.server = sServer;
    }

    if (!oConfigFile.deployer.options.conn.client) {
      bChange = true;
      let sClient: string | undefined;
      try {
        sClient = await new Promise((resolve) => {
          const inputBox = window.createInputBox();
          inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > Client';
          inputBox.step = 2;
          inputBox.totalSteps = 6;
          inputBox.placeholder = 'Enter client number';
          inputBox.ignoreFocusOut = true;
          inputBox.onDidAccept(() => {
            resolve(inputBox.value);
            inputBox.hide();
          });
          inputBox.show();
        });
      } catch (oError) {
        sClient = undefined;
      }
      if (sClient && !isNaN(Number(sClient))) {
        Log.deployer(`ui5-tools.json: Client ${sClient}`);
        oConfigFile.deployer.options.conn.client = sClient.padStart(3, '0');
      }
    }

    if (!oConfigFile.deployer.options.ui5.language) {
      bChange = true;
      const sLanguage: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > Language';
        inputBox.step = 3;
        inputBox.totalSteps = 6;
        inputBox.placeholder = `EN`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sLanguage) {
        throw new Error(`No language configured`);
      }
      Log.deployer(`ui5-tools.json: Language ${sLanguage}`);
      oConfigFile.deployer.options.ui5.language = sLanguage;
    }

    if (!oConfigFile.deployer.options.ui5.package) {
      bChange = true;
      const sPackage: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > Package for the BSP';
        inputBox.step = 4;
        inputBox.totalSteps = 6;
        inputBox.placeholder = `ZPACKAGE`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sPackage) {
        throw new Error(`No package configured`);
      }
      Log.deployer(`ui5-tools.json: Package ${sPackage}`);
      oConfigFile.deployer.options.ui5.package = sPackage;
    }

    if (!oConfigFile.deployer.options.ui5.bspcontainer) {
      bChange = true;
      const sBspContainer: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > Package for the BSP (max 15 chars)';
        inputBox.step = 5;
        inputBox.totalSteps = 6;
        inputBox.placeholder = `ZBSPCONTAINER`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidChangeValue(() => {
          if (inputBox.value && inputBox.value.length > 15) {
            inputBox.value = inputBox.value.slice(0, 15);
          }
        });
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sBspContainer) {
        throw new Error(`No BSP container configured`);
      }
      Log.deployer(`ui5-tools.json: BSP Container ${sBspContainer}`);
      oConfigFile.deployer.options.ui5.bspcontainer = sBspContainer;
    }

    if (!oConfigFile.deployer.options.ui5.bspcontainer_text) {
      bChange = true;
      const sBspContainerText: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Create ui5-tools.json file > BSP Description';
        inputBox.step = 6;
        inputBox.totalSteps = 6;
        inputBox.placeholder = `The description of the BSP container`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sBspContainerText) {
        throw new Error(`No BSP container text configured`);
      }
      Log.deployer(`ui5-tools.json: BSP Container Text ${sBspContainerText}`);
      oConfigFile.deployer.options.ui5.bspcontainer_text = sBspContainerText;
    }
    if (oConfigFile.deployer.options.ui5.calc_appindex == null) {
      bChange = true;
      oConfigFile.deployer.options.ui5.calc_appindex = true;
    }

    if (bChange) {
      await ui5Project.setUi5ToolsFile(oConfigFile);
    }

    return oConfigFile;
  },

  async getDeployOptions(ui5ProjectConfig: Ui5ToolsConfiguration): Promise<DeployOptions> {
    // const oDeployOptionsDefault = {
    //   conn: {
    //     server: undefined,
    //     client: undefined,
    //     useStrictSSL: undefined,
    //     proxy: '',
    //     customQueryParams: {},
    //   },
    //   auth: {
    //     user: '',
    //     pwd: '',
    //   },
    //   ui5: {
    //     language: '',
    //     transportno: '',
    //     package: '',
    //     bspcontainer: '',
    //     bspcontainer_text: '',
    //     create_transport: undefined,
    //     transport_text: '',
    //     transport_use_user_match: undefined,
    //     transport_use_locked: undefined,
    //     calc_appindex: undefined,
    //   },
    // };

    const oEnv = Utils.loadEnv();
    const oUserPassword = {
      auth: {
        user: oEnv.UI5TOOLS_DEPLOY_USER || '',
        pwd: oEnv.UI5TOOLS_DEPLOY_PASSWORD || '',
      },
    };

    const oDeployOptions = deepmerge.all<DeployOptions>([oUserPassword, ui5ProjectConfig?.deployer?.options]);
    return oDeployOptions;
  },

  async getUserPass(oDeployOptions: DeployOptions): Promise<void> {
    if (!oDeployOptions?.auth?.user || !oDeployOptions?.auth?.pwd) {
      const sUser: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = 'ui5-tools > Deployer > Server username';
        inputBox.step = 1;
        inputBox.totalSteps = 2;
        inputBox.placeholder = `Username`;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sUser) {
        throw new Error(`No user configured`);
      }
      oDeployOptions.auth.user = sUser;

      const sPwd: string = await new Promise((resolve) => {
        const inputBox = window.createInputBox();
        inputBox.title = `ui5-tools > Deployer > Server password for ${sUser}`;
        inputBox.step = 2;
        inputBox.totalSteps = 2;
        inputBox.placeholder = `Password`;
        inputBox.password = true;
        inputBox.ignoreFocusOut = true;
        inputBox.onDidAccept(() => {
          resolve(inputBox.value);
          inputBox.hide();
        });
        inputBox.show();
      });
      if (!sPwd) {
        throw new Error(`No password configured`);
      }
      oDeployOptions.auth.pwd = sPwd;
    }
  },
};
