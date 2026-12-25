import fs from 'fs';
import path from 'path';
import { minimatch } from 'minimatch';

/**
 * Minimal `vscode` module for the tests: real files, settings with the defaults of package.json, and windows that
 * record their messages. Only what the tested code needs: add to it when a test needs more.
 */

const PACKAGE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));

const mDefaults: Record<string, unknown> = {};
for (const oSection of [PACKAGE.contributes.configuration].flat()) {
  for (const [sName, oProperty] of Object.entries<any>(oSection.properties)) {
    mDefaults[sName] = oProperty.default;
  }
}

/** State the tests set and read */
export const mock = {
  settings: {} as Record<string, unknown>,
  root: '',
  errors: [] as string[],
  infos: [] as string[],
  /** answer of the next quick picks, from the items shown */
  pick: undefined as ((aItems: any[]) => unknown) | undefined,

  reset() {
    mock.settings = {};
    mock.root = '';
    mock.errors = [];
    mock.infos = [];
    mock.pick = undefined;
  },
};

export class Uri {
  scheme = 'file';
  constructor(public fsPath: string) {}
  static file(fsPath: string) {
    return new Uri(fsPath);
  }
  static parse(sValue: string) {
    return new Uri(sValue);
  }
}

export class RelativePattern {
  base: string;
  constructor(
    vBase: any,
    public pattern: string
  ) {
    this.base = typeof vBase === 'string' ? vBase : (vBase.uri ?? vBase).fsPath;
  }
}

function matches(sFile: string, sPattern: string) {
  // a pattern can match a folder, with everything inside it
  const sFolderPattern = sPattern.replace(/\/$/, '');
  const aParts = sFile.split('/');
  return aParts.some((_s, i) => minimatch(aParts.slice(0, i + 1).join('/'), sFolderPattern, { dot: true }));
}

const patternOf = (vPattern: any) => (typeof vPattern === 'string' ? vPattern : vPattern?.pattern);

/** File errors with the codes of vscode.FileSystemError (FileNotFound) instead of the ones of node (ENOENT) */
function withVscodeErrors<T extends Record<string, (...args: any[]) => Promise<any>>>(mMethods: T): T {
  const aWrapped = Object.entries(mMethods).map(([sName, fnMethod]) => [
    sName,
    (...args: any[]) =>
      fnMethod(...args).catch((oError) => {
        throw oError.code === 'ENOENT' ? Object.assign(new Error(oError.message), { code: 'FileNotFound' }) : oError;
      }),
  ]);
  return Object.fromEntries(aWrapped);
}

export const workspace = {
  workspaceFile: undefined,
  get workspaceFolders() {
    return mock.root ? [{ uri: Uri.file(mock.root), name: path.basename(mock.root), index: 0 }] : undefined;
  },
  getConfiguration(sSection = '') {
    return {
      get(sName: string) {
        const sKey = [sSection, sName].filter(Boolean).join('.');
        return sKey in mock.settings ? mock.settings[sKey] : mDefaults[sKey];
      },
    };
  },
  async findFiles(vInclude: any, vExclude?: any) {
    const sBase = vInclude instanceof RelativePattern ? vInclude.base : mock.root;
    return (fs.readdirSync(sBase, { recursive: true, withFileTypes: true }) as fs.Dirent[])
      .filter((oEntry) => oEntry.isFile())
      .map((oEntry) => path.join(oEntry.parentPath, oEntry.name))
      .filter((sPath) => {
        const sRelative = path.relative(sBase, sPath).split(path.sep).join('/');
        const sExclude = patternOf(vExclude);
        return minimatch(sRelative, patternOf(vInclude), { dot: true }) && !(sExclude && matches(sRelative, sExclude));
      })
      .map((sPath) => Uri.file(sPath));
  },
  fs: withVscodeErrors({
    readFile: (oUri: Uri) => fs.promises.readFile(oUri.fsPath),
    async writeFile(oUri: Uri, oContent: Uint8Array) {
      // as VS Code does, missing parent folders are created
      await fs.promises.mkdir(path.dirname(oUri.fsPath), { recursive: true });
      await fs.promises.writeFile(oUri.fsPath, oContent);
    },
    async createDirectory(oUri: Uri) {
      await fs.promises.mkdir(oUri.fsPath, { recursive: true });
    },
    delete: (oUri: Uri, oOptions?: { recursive?: boolean }) =>
      fs.promises.rm(oUri.fsPath, { recursive: !!oOptions?.recursive }),
    rename: (oSource: Uri, oTarget: Uri) => fs.promises.rename(oSource.fsPath, oTarget.fsPath),
    copy: (oSource: Uri, oTarget: Uri) => fs.promises.cp(oSource.fsPath, oTarget.fsPath, { recursive: true }),
    async stat(oUri: Uri) {
      const oStat = await fs.promises.stat(oUri.fsPath);
      return { type: oStat.isDirectory() ? FileType.Directory : FileType.File, size: oStat.size };
    },
  }),
};

const statusBarItem = () => ({ text: '', show() {}, hide() {}, dispose() {} });

export const window = {
  createOutputChannel: () => ({ appendLine() {}, show() {} }),
  createStatusBarItem: statusBarItem,
  async showErrorMessage(sMessage: string) {
    mock.errors.push(sMessage);
  },
  async showInformationMessage(sMessage: string) {
    mock.infos.push(sMessage);
  },
  async showQuickPick(aItems: any[]) {
    return mock.pick?.(aItems);
  },
};

export const commands = { async executeCommand() {} };
export const env = { async openExternal() {} };
export const extensions = {
  getExtension: () => ({ extensionUri: Uri.file(path.join(__dirname, '..', '..')), packageJSON: PACKAGE }),
};

export enum FileType {
  Unknown = 0,
  File = 1,
  Directory = 2,
}
export enum StatusBarAlignment {
  Left = 1,
  Right = 2,
}
export enum ProgressLocation {
  Notification = 15,
}
