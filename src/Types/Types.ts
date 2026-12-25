import express from 'express';
import { WorkspaceConfiguration } from 'vscode';
import Ui5Project from '../Project/Ui5Project';

export interface ServerParameter {
  restarting?: boolean;
}

export interface ServerOptions {
  serverApp: express.Express;
  ui5Projects: Ui5ProjectsArray;
  bServeProduction: boolean;
  sServerMode: ServerMode;
  watch: boolean;
  protocol: Protocols;
  port: number;
  portLiveReload: number;
  /** address the servers listen on; undefined: every network interface */
  listenHost?: string;
  timeout: number;
  baseDir: string;
  ui5ToolsPath: string;
  ui5ToolsIndex: string;
  isLaunchpadMounted: boolean;
  restarting: boolean;
}

export type Ui5Projects = Map<string, Ui5Project>;
export type Ui5ProjectsArray = Array<Ui5Project>;

export interface Ui5Properties {
  /** The manifest json */
  manifest: Record<string, any>;
  namespace: string;
  type: string;
  isLibrary: boolean;

  /** The actual path of the working folder that contains the manifest file */
  fsPathWorking: string;
  /** Actual folder name that contains the manifest.json (webapp, src, ...) */
  workingFolder: string;
  /**
   * Path that contains working folder. Here is where the code is modified by the user.
   * It is used in order to get proper menu in the project folder (build-deploy)
   */
  fsPathBase: string;
  /** Folder name of the project path base */
  folderName: string;
  /** Path where the ui5-tools.json config file should exsists */
  fsPathConfig: string;
  /** Path where the server serves the project */
  serverPath: string;
  /** Path that contains the build of the project */
  fsPathDist: string;
  /** Path that contains the deploy files */
  fsPathDeploy: string;
}

export interface AppOptions {
  ui5Project: Ui5Project;
  title: string;
  icon?: string;
}

export interface Log {
  log(sMessage: string): string;
  logVerbose(sMessage: string): string;
  debug(sMessage: string): string;
  info(sMessage: string): string;
  warn(sMessage: string): string;
  error(sMessage: string): string;
}
export interface LogTools {
  showOutput(): void;
  log(sPrev: string, sText: string, sLevel?: Level): string;
  general(sText: string, sLevel?: Level): string;
  configurator(sText: string, sLevel?: Level): string;
  builder(sText: string, sLevel?: Level): string;
  deployer(sText: string, sLevel?: Level): string;
  importer(sText: string, sLevel?: Level): string;
  server(sText: string, sLevel?: Level): string;
  proxy(sText: string, sLevel?: Level): string;
  newLogProviderProxy(): Log;
  newLogProviderDeployer(): Log;
  newLogProviderImporter(): Log;
  newLogProvider(fnLogger?: (sText: string, sLevel?: Level) => string): Log;
}

export enum ServerMode {
  PROD = 'PROD',
  DEV = 'DEV',
}
export enum Protocols {
  http = 'http',
  https = 'https',
}
export enum ServerStatus {
  STOPPED = 0,
  STARTING = 1,
  STARTED = 2,
  STOPPING = 3,
}
export enum Level {
  LOG = 'LOG',
  VERBOSE = 'VERBOSE',
  ERROR = 'ERROR',
  SUCCESS = 'SUCCESS',
  DEBUG = 'DEBUG',
  INFO = 'INFO',
  WARNING = 'WARNING',
}
export interface BuildTasks {
  cleanFolder: boolean;
  copyFolder: boolean;
  replaceStrings: boolean;
  compileLess: boolean;
  compressFiles: boolean;
  createDebugFiles: boolean;
  cleanFiles: boolean;
  createPreload: boolean;
}

export interface DeployOptions {
  conn: {
    server: string;
    client: string;
    useStrictSSL?: boolean;
    proxy?: string;
    customQueryParams?: Record<string, string>;
  };
  auth: {
    user?: string;
    pwd?: string;
  };
  ui5: {
    language: string;
    transportno?: string;
    package: string;
    bspcontainer: string;
    bspcontainer_text?: string;
    create_transport?: boolean;
    transport_text?: string;
    transport_use_user_match?: boolean;
    transport_use_locked?: boolean;
    calc_appindex?: boolean;
  };
}

export interface ImportOptions {
  conn: {
    url: string;
    client: string;
    useStrictSSL?: boolean;
    proxy?: string;
    customQueryParams?: Record<string, string>;
  };
  auth: {
    user?: string;
    pwd?: string;
  };
  workspace: {
    root: string;
  };
}

export interface DeployMassive {
  transportno?: string;
  method?: string;
  skipBuild?: boolean;
}

export enum DeployStatus {
  Error = 0,
  Success = 1,
}

/**
 * How a project is deployed to a SAP NetWeaver ABAP system:
 * - ABAP Repository: OData service /UI5/ABAP_REPOSITORY_SRV, one zip (SAP_UI 753 or newer)
 * - ADT: ADT Team Provider API, file by file (legacy systems)
 * - Auto: ABAP Repository when the system provides the service, ADT otherwise
 */
export type DeployMethod = 'Auto' | 'ABAP Repository' | 'ADT';

/** An OData service of the `odata` section of ui5-tools.json */
export interface ODataServiceConfig {
  /** technical service name, also the file names and (by default) the namespace of the types */
  name: string;
  /** service path, e.g. /sap/opu/odata/sap/ZMY_SRV/ */
  uri: string;
}

/** `odata` section of ui5-tools.json: OData metadata and TypeScript types of the project */
export interface Ui5ToolsODataConfiguration {
  /** folder of the metadata files, relative to the project folder (default: <working folder>/localService) */
  metadataFolder?: string;
  /** folder of the generated types, relative to the project folder (default: @types/odata) */
  typesFolder?: string;
  /** namespace of the generated types, `{service}` is replaced by the service name (default: {service}) */
  typesNamespace?: string;
  /** sap-language of the metadata (labels of the generated comments) */
  language?: string;
  services: Array<ODataServiceConfig>;
}

export interface Ui5ToolsConfiguration {
  odata?: Ui5ToolsODataConfiguration;
  deployer: {
    type: 'Gateway';
    globalDeploy?: boolean;
    method?: DeployMethod;
    options: DeployOptions;
  };
}

/** Project data sent to the ui5-tools index page */
export type Ui5ProjectInfo = ReturnType<Ui5Project['toJSON']> & {
  /** server URL of test/testsuite.qunit.html, if the project has one */
  testsuite?: string;
};

export interface Ui5ToolsData {
  readme: string;
  about: string;
  changelog: string;
  launchpad: boolean;
  links: Array<any>;
  contributors: Array<any>;
  docs: { aTree: Array<any>; oHashes: Record<string, any> };
  ui5Projects: {
    all: Array<Ui5ProjectInfo>;
    application: Array<Ui5ProjectInfo>;
    component: Array<Ui5ProjectInfo>;
    library: Array<Ui5ProjectInfo>;
    card: Array<Ui5ProjectInfo>;
  };
  config: WorkspaceConfiguration;
  compatVersion: string;
  showTree: boolean;
  theme: string;
}

export interface KeysValuesConfig {
  key: string;
  value: string;
  param?: string;
}

export type VersionsTree = Record<string, VersionTree>;

export interface VersionTree {
  version: string;
  patches: Array<VersionsItem>;
  installed: boolean;
}

export interface VersionsItem {
  version: string;
  size: string;
  url: string;
  oldVersion: boolean;
  installed: boolean;
}

export interface SandboxFile {
  files: Record<string, string>;
  versions: Record<string, string>;
  default: string;
}
export interface BSPData {
  id: string;
  title: string;
  author: string;
  contributor: string;
  summary: string;
  url: string;
  contentUrl: string;
}
