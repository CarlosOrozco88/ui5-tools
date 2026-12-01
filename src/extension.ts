import { commands, workspace } from 'vscode';
import type { ExtensionContext } from 'vscode';

// import { ProjectsView } from './ActivityBar/ProjectsView';

// Server
import Server from './Server/Server';
// Configurator
import OdataProvider from './Configurator/OdataProvider';
import Ui5Provider from './Configurator/Ui5Provider';
import ReplaceStrings from './Configurator/ReplaceStrings';
// Builder
import Builder from './Builder/Builder';
import Watcher from './Builder/Watcher';
// Deployer
import Deployer from './Deployer/Deployer';
// Importer
import Importer from './Importer/Importer';
// Menu
import Menu from './Menu/Menu';
// StatusBar
import StatusBar from './StatusBar/StatusBar';
// Utils
import Config from './Utils/ConfigVscode';
import Log from './Utils/LogVscode';
import Extension from './Utils/ExtensionVscode';
import Finder from './Project/Finder';
import TsInterfaceGenerator from './Server/TsInterfaceGenerator';
import ODataServices from './OData/ODataServices';
import TestScaffold from './Tests/TestScaffold';
import TestRunner from './Tests/TestRunner';
import TestExplorer from './Tests/TestExplorer';
import LocalApi from './Tests/LocalApi';
import AiIntegration from './Tests/AiIntegration';
import { Level } from './Types/Types';

/** Settings that change how the ui5 projects are detected or their paths */
const PROJECT_SETTINGS = [
  'ui5-tools.appFolder',
  'ui5-tools.libraryFolder',
  'ui5-tools.distFolder',
  'ui5-tools.deployer.deployFolder',
];
/** Settings used by the workspace watcher to ignore files */
const WATCHER_SETTINGS = ['files.exclude', 'search.exclude'];

let pRefreshQueue: Promise<void> = Promise.resolve();
let refreshTimeout: ReturnType<typeof setTimeout> | undefined;

/**
 * Finds the ui5 projects again, restarting the server if it was running
 */
async function refreshProjects() {
  const isServerStarted = Server.isStarted();
  await Server.stop();
  await Finder.getAllUI5Projects(true);
  await StatusBar.checkVisibility(false);
  if (isServerStarted) {
    await Server.start({ restarting: true });
  }
}

/** Queues a refresh (never two at the same time) */
function queueRefresh() {
  pRefreshQueue = pRefreshQueue.then(refreshProjects).catch((oError) => {
    Log.general(`Error refreshing ui5 projects: ${oError?.message ?? oError}`, Level.ERROR);
  });
  return pRefreshQueue;
}

/** Refresh after workspace/settings changes, grouping the events of a single edit */
function scheduleRefresh(sReason: string) {
  if (refreshTimeout) {
    clearTimeout(refreshTimeout);
  }
  refreshTimeout = setTimeout(() => {
    refreshTimeout = undefined;
    Log.general(`${sReason}: refreshing ui5 projects`);
    queueRefresh();
  }, 500);
}

export async function activate(context: ExtensionContext): Promise<void> {
  Extension.setWorkspaceContext(context);

  // window.registerTreeDataProvider('ui5toolsprojects', ProjectsView);

  const { registerCommand } = commands;
  const { subscriptions } = context;

  subscriptions.push(registerCommand('ui5-tools.general.refreshProjects', () => queueRefresh()));

  // keep the projects in sync with the workspace folders and the settings that define them
  subscriptions.push(
    workspace.onDidChangeWorkspaceFolders(() => scheduleRefresh('Workspace folders changed')),
    workspace.onDidChangeConfiguration((oEvent) => {
      const sProjectSetting = PROJECT_SETTINGS.find((sSetting) => oEvent.affectsConfiguration(sSetting));
      if (sProjectSetting) {
        scheduleRefresh(`${sProjectSetting} changed`);
      } else if (WATCHER_SETTINGS.some((sSetting) => oEvent.affectsConfiguration(sSetting))) {
        Watcher.reloadExcludes();
      }
    })
  );

  // Configure commands
  subscriptions.push(registerCommand('ui5-tools.server.startDevelopment', () => Server.startDevelopment()));
  subscriptions.push(registerCommand('ui5-tools.server.startProduction', () => Server.startProduction()));
  subscriptions.push(
    registerCommand('ui5-tools.server.startBuildProduction', async () => {
      await Builder.buildAllProjects();
      Server.startProduction();
    })
  );
  subscriptions.push(registerCommand('ui5-tools.server.stop', () => Server.stopAll()));
  subscriptions.push(registerCommand('ui5-tools.server.restart', () => Server.restart()));
  subscriptions.push(registerCommand('ui5-tools.server.toggle', () => Server.toggle()));

  subscriptions.push(registerCommand('ui5-tools.builder.build', () => Builder.askProjectToBuild()));
  subscriptions.push(registerCommand('ui5-tools.builder.buildAll', () => Builder.buildAllProjects()));

  subscriptions.push(registerCommand('ui5-tools.deployer.deploy', () => Deployer.askProjectToDeploy()));
  subscriptions.push(
    registerCommand('ui5-tools.deployer.deployOnly', () => Deployer.askProjectToDeploy({ skipBuild: true }))
  );
  subscriptions.push(registerCommand('ui5-tools.deployer.deployMultiple', () => Deployer.deployMultipleProjects()));

  subscriptions.push(registerCommand('ui5-tools.menu.importer.import', () => Importer.askBSPToImport()));

  subscriptions.push(registerCommand('ui5-tools.configurator.odataProvider', () => OdataProvider.wizard()));
  subscriptions.push(registerCommand('ui5-tools.configurator.ui5Provider', () => Ui5Provider.wizard()));
  subscriptions.push(registerCommand('ui5-tools.configurator.replaceStrings', () => ReplaceStrings.wizard()));
  subscriptions.push(
    registerCommand('ui5-tools.configurator.uninstallRuntime', () => Ui5Provider.uninstallRuntimeWizard())
  );

  subscriptions.push(
    registerCommand('ui5-tools.menu.builder.build', (oResource) => {
      if (oResource) Menu.build(oResource);
      else Builder.askProjectToBuild();
    })
  );
  subscriptions.push(
    registerCommand('ui5-tools.menu.deployer.deploy', (oResource) => {
      if (oResource) Menu.deploy(oResource);
      else Deployer.askProjectToDeploy();
    })
  );
  subscriptions.push(
    registerCommand('ui5-tools.menu.deployer.deployOnly', (oResource) => {
      if (oResource) Menu.deploy(oResource, { skipBuild: true });
      else Deployer.askProjectToDeploy({ skipBuild: true });
    })
  );

  subscriptions.push(registerCommand('ui5-tools.general.showOutput', () => Log.showOutput()));

  // OData metadata and TypeScript types
  subscriptions.push(registerCommand('ui5-tools.odata.addServices', () => ODataServices.addServices()));
  subscriptions.push(registerCommand('ui5-tools.odata.update', () => ODataServices.update()));
  subscriptions.push(
    registerCommand('ui5-tools.menu.odata.addServices', (oResource) => ODataServices.addServices(oResource))
  );
  subscriptions.push(registerCommand('ui5-tools.menu.odata.update', (oResource) => ODataServices.update(oResource)));

  // QUnit/OPA tests
  subscriptions.push(registerCommand('ui5-tools.tests.add', () => TestScaffold.addTests()));
  subscriptions.push(registerCommand('ui5-tools.menu.tests.add', (oResource) => TestScaffold.addTests(oResource)));
  subscriptions.push(registerCommand('ui5-tools.tests.run', () => TestRunner.runCommand()));
  subscriptions.push(registerCommand('ui5-tools.menu.tests.run', (oResource) => TestRunner.runCommand(oResource)));
  subscriptions.push(
    registerCommand('ui5-tools.tests.updateScreenshots', () =>
      TestRunner.runCommand(undefined, { updateScreenshots: true })
    )
  );
  subscriptions.push(
    registerCommand('ui5-tools.menu.tests.updateScreenshots', (oResource) =>
      TestRunner.runCommand(oResource, { updateScreenshots: true })
    )
  );
  subscriptions.push(registerCommand('ui5-tools.tests.configureAi', () => AiIntegration.configure()));

  await StatusBar.init(subscriptions);
  await TestRunner.initStatusBar(subscriptions);
  TestExplorer.init(subscriptions);
  // local API for AI agents and scripts (.ui5-tools/api.json)
  LocalApi.start().catch((oError) => Log.general(`Tests: local API not started: ${oError.message}`, Level.ERROR));

  Watcher.start();

  if (Config.server('startOnLaunch')) {
    Log.general(`Start on launch`);
    Server.start();
  }
}

export function deactivate(): Promise<void> | void {
  // stop child processes started by the extension
  TsInterfaceGenerator.stop();
  Watcher.close();
  return LocalApi.stop();
}
