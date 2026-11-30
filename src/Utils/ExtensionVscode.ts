import { workspace, Uri, extensions, ExtensionContext } from 'vscode';
import path from 'path';
import fs from 'fs';
import { parseEnv } from 'util';

import Config from './ConfigVscode';
import { minimatch } from 'minimatch';

let extensionContext: ExtensionContext;
// import { ProjectsView } from '../ActivityBar/ProjectsView';

const Extension = {
  getWorkspaceRootPath(): string {
    let baseDirWorkspace: string;
    const workspaceFileUri = workspace.workspaceFile;
    if (workspaceFileUri) {
      baseDirWorkspace = path.dirname(workspaceFileUri.fsPath);
    } else {
      // only 1 workspace folder
      const workspaceFolders = workspace.workspaceFolders || [];
      baseDirWorkspace = workspaceFolders[0]?.uri?.fsPath || '';
    }
    return baseDirWorkspace;
  },

  getExtensionFsPath(): string {
    return extensions.getExtension('carlosorozcojimenez.ui5-tools')?.extensionUri?.fsPath || '';
  },

  getRuntimeFsPathBase(framework = 'sapui5') {
    const fsPath = path.join(this.getGlobalStorageFsPath(), framework, 'runtime');
    return fsPath;
  },

  getRuntimeFsPath(bAddResources = false, ui5Version?: string, framework = 'sapui5') {
    if (!ui5Version) {
      ui5Version = String(Config.general('ui5Version'));
    }
    const fsPathBase = Extension.getRuntimeFsPathBase(framework);
    const fsPath = path.join(fsPathBase, ui5Version || 'unknown', bAddResources ? 'resources' : '');
    return fsPath;
  },

  getSandboxFsPath(): string {
    return path.join(Extension.getExtensionFsPath(), 'static', 'scripts', 'sandbox.json');
  },

  /**
   * Reads the workspace .env file. Like dotenv's config(), values are also copied into
   * process.env without overriding existing variables (e.g. HTTPS_PROXY used by axios)
   */
  loadEnv(): Record<string, string> {
    const baseDir = Extension.getWorkspaceRootPath();
    let parsed: Record<string, string>;
    try {
      parsed = parseEnv(fs.readFileSync(path.join(baseDir, '.env'), 'utf8')) as Record<string, string>;
    } catch (oError) {
      return {};
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
        process.env[key] = value;
      }
    }
    return parsed;
  },

  getHttpsCert() {
    const baseDir = Extension.getWorkspaceRootPath();
    const serverCert = path.join(baseDir, 'cert', 'server.pem');
    const serverKey = path.join(baseDir, 'cert', 'server.key');
    if (fs.existsSync(serverCert) && fs.existsSync(serverKey)) {
      return {
        key: fs.readFileSync(serverKey),
        cert: fs.readFileSync(serverCert),
      };
    }

    return undefined;
  },

  getFramework() {
    const resourcesProxy = String(Config.server('resourcesProxy'));
    let framework = '';
    if (resourcesProxy.indexOf('OpenUI5') >= 0) {
      framework = 'openui5';
    } else if (resourcesProxy.indexOf('SAPUI5') >= 0 || resourcesProxy === 'Gateway' || resourcesProxy === 'Runtime') {
      framework = 'sapui5';
    }
    return framework;
  },

  getUi5ToolsIndexFolder() {
    return 'ui5tools';
  },

  isLaunchpadMounted() {
    const resourcesProxy = String(Config.server('resourcesProxy'));
    return ['CDN SAPUI5', 'Gateway', 'Runtime'].includes(resourcesProxy);
  },

  setWorkspaceContext(context: ExtensionContext) {
    extensionContext = context;
  },

  getWorkspaceContext(): ExtensionContext {
    return extensionContext;
  },

  getGlobalStorageUri(): Uri {
    return this.getWorkspaceContext().globalStorageUri;
  },

  getGlobalStorageFsPath(): string {
    return this.getGlobalStorageUri().fsPath;
  },

  excluder(path: string, patterns: string[]) {
    let bFound = false;
    for (let i = 0; !bFound && i < patterns.length; i++) {
      const sExclude = patterns[i];
      bFound = minimatch(path, sExclude);
    }
    return bFound;
  },
};

export default Extension;
