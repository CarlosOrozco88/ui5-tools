import path from 'path';
import { ProgressLocation, QuickPickItem, Uri, window, workspace } from 'vscode';

import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import OdataProvider from '../Configurator/OdataProvider';
import { Level, ODataServiceConfig, Ui5ToolsODataConfiguration } from '../Types/Types';
import Log from '../Utils/LogVscode';
import Catalog, { CatalogService } from './Catalog';
import Connection from './Connection';
import { diffModels, generateTypes, ODataServiceModel, parseMetadata } from './TypesGenerator';

const DEFAULT_TYPES_FOLDER = '@types/odata';
const DEFAULT_NAMESPACE = '{service}';
const DEFAULT_LANGUAGE = 'EN';

/** odata section with every default applied */
interface ResolvedODataConfiguration extends Required<Omit<Ui5ToolsODataConfiguration, 'services'>> {
  services: ODataServiceConfig[];
}

interface ServiceFiles {
  metadataFsPath: string;
  typesFsPath: string;
  namespace: string;
}

/** Projects whose metadata files are being written by an update (their watcher events are ignored) */
const ownWrites: Set<string> = new Set();

function log(sText: string, sLevel?: Level) {
  return Log.configurator(`OData: ${sText}`, sLevel);
}

async function readText(fsPath: string): Promise<string | undefined> {
  try {
    return Buffer.from(await workspace.fs.readFile(Uri.file(fsPath))).toString();
  } catch (oError) {
    return undefined;
  }
}

/** Writes only when the content changes; returns true if written */
async function writeIfChanged(fsPath: string, sContent: string) {
  if ((await readText(fsPath)) === sContent) {
    return false;
  }
  await workspace.fs.createDirectory(Uri.file(path.dirname(fsPath)));
  await workspace.fs.writeFile(Uri.file(fsPath), Buffer.from(sContent));
  return true;
}

const ODataServices = {
  /** odata section of the project ui5-tools.json with defaults, undefined if there is none */
  async getConfiguration(ui5Project: Ui5Project): Promise<ResolvedODataConfiguration | undefined> {
    const oFile = await ui5Project.getUi5ToolsFile();
    const odata = oFile?.odata;
    if (!odata) {
      return undefined;
    }
    return {
      metadataFolder: odata.metadataFolder ?? ODataServices.getDefaultMetadataFolder(ui5Project),
      typesFolder: odata.typesFolder ?? DEFAULT_TYPES_FOLDER,
      typesNamespace: odata.typesNamespace ?? DEFAULT_NAMESPACE,
      language: odata.language ?? DEFAULT_LANGUAGE,
      services: Array.isArray(odata.services) ? odata.services : [],
    };
  },

  /** <working folder>/localService, relative to the project folder (the UI5 convention for mock data) */
  getDefaultMetadataFolder(ui5Project: Ui5Project) {
    const sWorking = path.relative(ui5Project.fsPathBase, ui5Project.fsPathWorking).split(path.sep).join('/');
    return sWorking ? `${sWorking}/localService` : 'localService';
  },

  /** Writes the odata section, keeping the rest of ui5-tools.json */
  async setConfiguration(ui5Project: Ui5Project, odata: Ui5ToolsODataConfiguration) {
    const sCurrent = await readText(ui5Project.fsPathConfig);
    const oFile = sCurrent ? JSON.parse(sCurrent) : {};
    oFile.odata = odata;
    await writeIfChanged(ui5Project.fsPathConfig, JSON.stringify(oFile, undefined, 2));
  },

  getServiceFiles(
    ui5Project: Ui5Project,
    odata: ResolvedODataConfiguration,
    oService: ODataServiceConfig
  ): ServiceFiles {
    return {
      metadataFsPath: path.join(ui5Project.fsPathBase, odata.metadataFolder, oService.name, 'metadata.xml'),
      typesFsPath: path.join(ui5Project.fsPathBase, odata.typesFolder, `${oService.name}.d.ts`),
      namespace: odata.typesNamespace.split('{service}').join(oService.name),
    };
  },

  /** Project of the command: the clicked folder, otherwise asked (the one of the active editor first) */
  async pickProject(oResource?: Uri, aCandidates?: Ui5Project[]): Promise<Ui5Project | undefined> {
    const ui5Projects = aCandidates ?? (await Finder.getAllUI5ProjectsArray());
    if (oResource) {
      return ui5Projects.find((p) => p.fsPathBase === oResource.fsPath);
    }
    if (ui5Projects.length <= 1) {
      return ui5Projects[0];
    }
    const sActive = window.activeTextEditor?.document.uri.fsPath;
    const oActive = sActive ? ui5Projects.find((p) => p.isFileInFsPath(sActive)) : undefined;
    const aSorted = oActive ? [oActive, ...ui5Projects.filter((p) => p !== oActive)] : ui5Projects;
    const oPicked = await window.showQuickPick(
      aSorted.map((p) => ({ label: p.folderName, description: p.namespace, project: p })),
      {
        title: 'ui5-tools > OData > Select UI5 project',
        placeHolder: 'Project of the OData services',
        ignoreFocusOut: true,
      }
    );
    return oPicked?.project;
  },

  /**
   * Wizard: project, missing configuration, system of the OData proxy and services of the Gateway catalog.
   * Then downloads the metadata and generates the types of the services added.
   */
  async addServices(oResource?: Uri) {
    const ui5Project = await ODataServices.pickProject(oResource);
    if (!ui5Project) {
      return;
    }
    let aTargets = Connection.getTargets();
    if (!aTargets.length) {
      const sConfigure = 'Configure OData proxy';
      const sAnswer = await window.showWarningMessage(
        'ui5-tools: the OData services are read from the system of the OData proxy, which is not configured.',
        sConfigure
      );
      if (sAnswer !== sConfigure) {
        return;
      }
      await OdataProvider.wizard();
      aTargets = Connection.getTargets();
      if (!aTargets.length) {
        return;
      }
    }

    const odata =
      (await ODataServices.getConfiguration(ui5Project)) ?? (await ODataServices.askConfiguration(ui5Project));
    if (!odata) {
      return;
    }

    let oTarget = aTargets[0];
    if (aTargets.length > 1) {
      const oPicked = await window.showQuickPick(
        aTargets.map((t) => ({ label: t.label, target: t })),
        { title: 'ui5-tools > OData > System', ignoreFocusOut: true }
      );
      if (!oPicked) {
        return;
      }
      oTarget = oPicked.target;
    }

    const { services, errors } = await window.withProgress(
      {
        location: ProgressLocation.Notification,
        title: `ui5-tools > OData > Reading the service catalog of ${oTarget.baseUrl}...`,
      },
      () => Catalog.getServices(oTarget)
    );
    errors.forEach((sError) => log(sError, Level.WARNING));
    if (!services.length) {
      window.showErrorMessage(
        `ui5-tools: no OData services found in the catalog of ${oTarget.baseUrl}. ${errors.join(' ')}`
      );
      return;
    }

    const aConfiguredUris = new Set(odata.services.map((s) => s.uri));
    const aSelected = await ODataServices.pickServices(services, aConfiguredUris);
    if (!aSelected) {
      return;
    }
    // configured services not in this catalog (e.g. added by hand, other system) are kept
    const aCatalogUris = new Set(services.map((s) => s.uri));
    const aKept = odata.services.filter((s) => !aCatalogUris.has(s.uri));
    const aServices = [...aKept, ...aSelected.map((s) => ({ name: s.name, uri: s.uri }))];
    const aAdded = aServices.filter((s) => !aConfiguredUris.has(s.uri));
    const aRemoved = odata.services.filter((s) => aCatalogUris.has(s.uri) && !aSelected.some((x) => x.uri === s.uri));

    const oFile = await ui5Project.getUi5ToolsFile();
    await ODataServices.setConfiguration(ui5Project, {
      ...(oFile?.odata ?? {}),
      ...ODataServices.toFileConfiguration(odata),
      services: aServices,
    });
    log(
      `${ui5Project.folderName}: ${aAdded.length} services added, ${aRemoved.length} removed (files of removed services are kept)`
    );

    if (aAdded.length) {
      await ODataServices.updateProject(
        ui5Project,
        aAdded.map((s) => s.uri)
      );
    }
  },

  /** Configuration written to ui5-tools.json (explicit values, so they can be edited) */
  toFileConfiguration(odata: ResolvedODataConfiguration): Ui5ToolsODataConfiguration {
    return {
      metadataFolder: odata.metadataFolder,
      typesFolder: odata.typesFolder,
      typesNamespace: odata.typesNamespace,
      language: odata.language,
      services: odata.services,
    };
  },

  /** First use in a project: folders and language, with defaults accepted with Enter */
  async askConfiguration(ui5Project: Ui5Project): Promise<ResolvedODataConfiguration | undefined> {
    const ask = (title: string, prompt: string, value: string) =>
      window.showInputBox({ title: `ui5-tools > OData > ${title}`, prompt, value, ignoreFocusOut: true });

    const metadataFolder = await ask(
      'Metadata folder',
      'Folder of the metadata.xml files, relative to the project folder (excluded from build and deploy)',
      ODataServices.getDefaultMetadataFolder(ui5Project)
    );
    if (metadataFolder === undefined) {
      return undefined;
    }
    const typesFolder = await ask(
      'Types folder',
      'Folder of the generated TypeScript types (.d.ts), relative to the project folder',
      DEFAULT_TYPES_FOLDER
    );
    if (typesFolder === undefined) {
      return undefined;
    }
    const language = await ask(
      'Language',
      'sap-language of the metadata (labels of the generated comments)',
      DEFAULT_LANGUAGE
    );
    if (language === undefined) {
      return undefined;
    }
    return { metadataFolder, typesFolder, typesNamespace: DEFAULT_NAMESPACE, language, services: [] };
  },

  async pickServices(services: CatalogService[], aConfiguredUris: Set<string>): Promise<CatalogService[] | undefined> {
    return new Promise((resolve) => {
      const quickPick = window.createQuickPick<QuickPickItem & { service: CatalogService }>();
      quickPick.title = 'ui5-tools > OData > Services (Gateway catalog)';
      quickPick.placeholder = 'Type to filter, select the services of the project and press Enter';
      quickPick.canSelectMany = true;
      quickPick.matchOnDescription = true;
      quickPick.matchOnDetail = true;
      quickPick.ignoreFocusOut = true;
      quickPick.items = services.map((service) => ({
        label: service.name,
        description: service.uri,
        detail: [`OData ${service.odataVersion}`, service.version && `version ${service.version}`, service.description]
          .filter(Boolean)
          .join(' · '),
        service,
      }));
      quickPick.selectedItems = quickPick.items.filter((item) => aConfiguredUris.has(item.service.uri));
      let bAccepted = false;
      quickPick.onDidAccept(() => {
        bAccepted = true;
        resolve(quickPick.selectedItems.map((item) => item.service));
        quickPick.hide();
      });
      quickPick.onDidHide(() => {
        if (!bAccepted) {
          resolve(undefined);
        }
        quickPick.dispose();
      });
      quickPick.show();
    });
  },

  /** Command: update the metadata and types of a project, or of every project with an odata section */
  async update(oResource?: Uri) {
    const aConfigured: Ui5Project[] = [];
    for (const ui5Project of await Finder.getAllUI5ProjectsArray()) {
      if ((await ODataServices.getConfiguration(ui5Project))?.services.length) {
        aConfigured.push(ui5Project);
      }
    }
    if (!aConfigured.length) {
      window.showInformationMessage('ui5-tools: no project has OData services. Use "OData > Add services" first.');
      return;
    }
    let aProjects = aConfigured;
    if (oResource) {
      aProjects = aConfigured.filter((p) => p.fsPathBase === oResource.fsPath);
    } else if (aConfigured.length > 1) {
      const sAll = 'All projects';
      const oPicked = await window.showQuickPick(
        [
          { label: sAll, project: undefined },
          ...aConfigured.map((p) => ({ label: p.folderName, description: p.namespace, project: p })),
        ],
        { title: 'ui5-tools > OData > Update metadata and types', ignoreFocusOut: true }
      );
      if (!oPicked) {
        return;
      }
      aProjects = oPicked.project ? [oPicked.project] : aConfigured;
    }
    for (const ui5Project of aProjects) {
      await ODataServices.updateProject(ui5Project);
    }
  },

  /**
   * Downloads the metadata of the services (all, or the given URIs) through the OData proxy systems, writes the
   * changed files and regenerates their types. Shows a summary of the changes.
   */
  async updateProject(ui5Project: Ui5Project, aOnlyUris?: string[]) {
    const odata = await ODataServices.getConfiguration(ui5Project);
    if (!odata) {
      return;
    }
    const aServices = odata.services.filter((s) => !aOnlyUris || aOnlyUris.includes(s.uri));
    const aSummary: string[] = [];
    const aErrors: string[] = [];
    await window.withProgress(
      {
        location: ProgressLocation.Notification,
        title: `ui5-tools > OData > ${ui5Project.folderName}`,
        cancellable: false,
      },
      async (progress) => {
        for (const oService of aServices) {
          progress.report({ message: oService.name, increment: 100 / aServices.length });
          try {
            const oTarget = Connection.getTargetForPath(oService.uri);
            if (!oTarget) {
              throw new Error(`no OData proxy system serves ${oService.uri}`);
            }
            const sUri = oService.uri.endsWith('/') ? oService.uri : `${oService.uri}/`;
            const oResponse = await Connection.get(oTarget, `${sUri}$metadata`, { 'sap-language': odata.language });
            if (oResponse.status !== 200) {
              throw new Error(`${oResponse.status} ${oResponse.url}`);
            }
            const sXml = oResponse.body.toString();
            const oFiles = ODataServices.getServiceFiles(ui5Project, odata, oService);
            const sOldXml = await readText(oFiles.metadataFsPath);
            const oModel = parseMetadata(sXml);
            const oOldModel = sOldXml ? ODataServices.tryParse(sOldXml) : undefined;
            ownWrites.add(oFiles.metadataFsPath);
            try {
              await writeIfChanged(oFiles.metadataFsPath, sXml);
            } finally {
              setTimeout(() => ownWrites.delete(oFiles.metadataFsPath), 2000);
            }
            await ODataServices.writeTypes(oModel, oService, oFiles);
            const aChanges = diffModels(oOldModel, oModel);
            aSummary.push(
              `${oService.name}: ${sOldXml === undefined ? aChanges.join(', ') : aChanges.length ? `${aChanges.length} changes` : 'no changes'}`
            );
            aChanges.forEach((sChange) => log(`${oService.name} ${sChange}`));
          } catch (oError: any) {
            aErrors.push(`${oService.name}: ${oError.message}`);
            log(`${oService.name}: ${oError.message}`, Level.ERROR);
            if (/rejected|Unauthorized/.test(oError.message)) {
              // same credentials for every service: do not try (and fail) the rest
              break;
            }
          }
        }
      }
    );
    const sMessage = aSummary.length
      ? `ui5-tools: OData metadata of ${ui5Project.folderName} updated. ${aSummary.join(' · ')}`
      : `ui5-tools: OData metadata of ${ui5Project.folderName} not updated.`;
    log(sMessage);
    if (aErrors.length) {
      window.showErrorMessage(`${sMessage} Errors: ${aErrors.join(' · ')}`);
    } else {
      window.showInformationMessage(sMessage);
    }
  },

  tryParse(sXml: string): ODataServiceModel | undefined {
    try {
      return parseMetadata(sXml);
    } catch (oError) {
      return undefined;
    }
  },

  async writeTypes(oModel: ODataServiceModel, oService: ODataServiceConfig, oFiles: ServiceFiles) {
    const sTypes = generateTypes(oModel, {
      namespace: oFiles.namespace,
      serviceName: oService.name,
      serviceUri: oService.uri,
    });
    return writeIfChanged(oFiles.typesFsPath, sTypes);
  },

  /**
   * Watcher: a metadata.xml of a configured service changed (e.g. git pull, edited by hand): regenerate its types
   */
  async onMetadataChanged(fsPath: string) {
    if (ownWrites.has(fsPath)) {
      return;
    }
    for (const ui5Project of Finder.ui5Projects.values()) {
      if (!ui5Project.isFileInFsPath(fsPath)) {
        continue;
      }
      const odata = await ODataServices.getConfiguration(ui5Project);
      for (const oService of odata?.services ?? []) {
        const oFiles = ODataServices.getServiceFiles(ui5Project, odata as ResolvedODataConfiguration, oService);
        if (path.resolve(oFiles.metadataFsPath) !== path.resolve(fsPath)) {
          continue;
        }
        try {
          const sXml = await readText(fsPath);
          if (sXml !== undefined && (await ODataServices.writeTypes(parseMetadata(sXml), oService, oFiles))) {
            log(`${oService.name}: types regenerated from ${path.relative(ui5Project.fsPathBase, fsPath)}`);
          }
        } catch (oError: any) {
          log(`${oService.name}: ${oError.message}`, Level.ERROR);
        }
      }
    }
  },

  /** Folders of the working folder that are only for development (metadata, mock data): removed from the build */
  async getBuildExclusions(ui5Project: Ui5Project): Promise<string[]> {
    const odata = await ODataServices.getConfiguration(ui5Project);
    if (!odata) {
      return [];
    }
    const sMetadataFsPath = path.join(ui5Project.fsPathBase, odata.metadataFolder);
    const sRelative = path.relative(ui5Project.fsPathWorking, sMetadataFsPath);
    return sRelative && !sRelative.startsWith('..') && !path.isAbsolute(sRelative) ? [sRelative] : [];
  },
};
export default ODataServices;
