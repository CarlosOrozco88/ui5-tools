import path from 'path';
import less from 'less';
//@ts-ignore
import lessOpenUI5 from 'less-openui5';

import { RelativePattern, Uri, workspace } from 'vscode';
import Log from '../../Utils/LogVscode';
import Ui5Project from '../Ui5Project';

const lessOpenUI5Builder = new lessOpenUI5.Builder({});

/**
 * Less files used by the last live compilation (in the working folder) of every project, by project server path.
 * Lets a change in a shared less file (e.g. imported from another project) recompile every project that uses it.
 */
const liveImports: Map<string, Set<string>> = new Map();

/** Files written by a live compilation, to ignore their own watcher event (they are refreshed right away) */
const recentWrites: Map<string, number> = new Map();
const RECENT_WRITE_MS = 2000;

/**
 * Writes the file only when its content changes, so unchanged css files are not refreshed.
 * Returns true if it was written.
 */
async function writeIfChanged(fsPath: string, content: string, aChanged: Array<string>) {
  const uri = Uri.file(fsPath);
  const buffer = Buffer.from(content);
  try {
    const current = await workspace.fs.readFile(uri);
    if (Buffer.compare(Buffer.from(current), buffer) === 0) {
      return false;
    }
  } catch (oError) {
    // new file
  }
  await workspace.fs.writeFile(uri, buffer);
  aChanged.push(path.resolve(fsPath));
  return true;
}

/**
 * Cleans unneeded uri files
 */
const Less = {
  /**
   * Compile less from destPath. Returns the files whose content changed.
   */
  async build(ui5Project: Ui5Project, srcPath: string, destPath: string, bLog = true): Promise<Array<string>> {
    const imports: Set<string> = new Set();
    const aChanged: Array<string> = [];
    await Less.buildLibrary(ui5Project, srcPath, destPath, imports, aChanged, bLog);
    await Less.buildComponent(ui5Project, srcPath, destPath, imports, aChanged, bLog);
    if (srcPath === ui5Project.fsPathWorking && destPath === ui5Project.fsPathWorking) {
      liveImports.set(ui5Project.serverPath, imports);
      const tNow = Date.now();
      aChanged.forEach((sPath) => recentWrites.set(sPath, tNow));
    }
    return aChanged;
  },

  /** true (once) if the file was written by a live less compilation in the last seconds */
  isOwnWrite(fsPath: string): boolean {
    const sPath = path.resolve(fsPath);
    const tWrite = recentWrites.get(sPath);
    if (tWrite === undefined) {
      return false;
    }
    recentWrites.delete(sPath);
    return Date.now() - tWrite < RECENT_WRITE_MS;
  },

  /**
   * Server paths of the projects whose last live less compilation used this less file
   */
  getLiveDependents(lessFsPath: string): Array<string> {
    const sPath = path.resolve(lessFsPath);
    return Array.from(liveImports.entries())
      .filter(([, imports]) => imports.has(sPath))
      .map(([serverPath]) => serverPath);
  },

  /**
   * Generate css for library
   */
  async buildLibrary(
    ui5Project: Ui5Project,
    srcPath: string,
    destPath: string,
    imports: Set<string> = new Set(),
    aChanged: Array<string> = [],
    bLog = true
  ) {
    const patternLessLibrary = new RelativePattern(srcPath, `**/library.source.less`);
    const lessFilesLibrary = await workspace.findFiles(patternLessLibrary);
    let filePath = undefined;

    for (const lessfile of lessFilesLibrary) {
      if (bLog) Log.builder(`Compiling less theme from ${lessfile.fsPath}`);
      const output = await lessOpenUI5Builder.build({
        lessInputPath: lessfile.fsPath,
        library: {
          name: ui5Project.namespace,
        },
      });
      lessOpenUI5Builder.clearCache();
      imports.add(path.resolve(lessfile.fsPath));
      for (const sImport of output.imports ?? []) {
        imports.add(path.resolve(sImport));
      }

      const cFSPath = lessfile.fsPath.replace('library.source.less', '');

      const cFSPathLibrary = path.join(cFSPath, 'library.css').replace(srcPath, destPath);
      filePath = filePath ?? cFSPathLibrary;
      await writeIfChanged(cFSPathLibrary, output.css, aChanged);

      const cFSPathLibraryRTL = path.join(cFSPath, 'library-RTL.css').replace(srcPath, destPath);
      await writeIfChanged(cFSPathLibraryRTL, output.cssRtl, aChanged);

      const cFSPathLibraryParameters = path.join(cFSPath, 'library-parameters.json').replace(srcPath, destPath);
      await writeIfChanged(cFSPathLibraryParameters, JSON.stringify(output.variables), aChanged);
    }
    return filePath;
  },

  /**
   * Generate css for components
   */
  async buildComponent(
    ui5Project: Ui5Project,
    srcPath: string,
    destPath: string,
    imports: Set<string> = new Set(),
    aChanged: Array<string> = [],
    bLog = true
  ) {
    const patternLessComponent = new RelativePattern(srcPath, `**/{styles,${ui5Project.folderName}}.less`);
    const lessFilesComponent = await workspace.findFiles(patternLessComponent);
    let filePath = undefined;

    for (const lessfileUri of lessFilesComponent) {
      if (bLog) Log.builder(`Compiling less file from ${lessfileUri.fsPath}`);
      const lessFile = await workspace.fs.readFile(Uri.file(lessfileUri.fsPath));
      const lesFilePath = lessfileUri.fsPath;
      const output = await less.render(lessFile.toString(), {
        filename: lesFilePath,
      });
      imports.add(path.resolve(lesFilePath));
      for (const sImport of output.imports) {
        imports.add(path.resolve(sImport));
      }
      const cssFilePath = lesFilePath.replace('.less', '.css');
      filePath = filePath ?? cssFilePath;
      const cFSPath = cssFilePath.replace(srcPath, destPath);
      await writeIfChanged(cFSPath, output.css, aChanged);
    }
    return filePath;
  },
};
export default Less;
