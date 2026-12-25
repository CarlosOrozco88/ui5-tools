import path from 'path';
import { Disposable, FileSystemWatcher, FileType, RelativePattern, Uri, workspace } from 'vscode';
import Menu from '../Menu/Menu';
import Finder from '../Project/Finder';
import Ui5Project from '../Project/Ui5Project';
import Less from '../Project/BuildSteps/Less';
import ODataServices from '../OData/ODataServices';
import LocalApi from '../Tests/LocalApi';
import TestExplorer from '../Tests/TestExplorer';
import { invalidateCacheBuster } from '../Server/Middlewares/Cachebuster';
import LiveServer from '../Server/LiveServer';
import Projects from '../Server/Projects';
import StatusBar from '../StatusBar/StatusBar';
import ConfigVscode from '../Utils/ConfigVscode';
import Extension from '../Utils/ExtensionVscode';

type WatchEvent = 'create' | 'change' | 'delete';

/** true if sPath is sFolder or is inside it */
function isInside(sPath: string, sFolder: string) {
  return sPath === sFolder || sPath.startsWith(sFolder.endsWith(path.sep) ? sFolder : sFolder + path.sep);
}

/**
 * Single workspace watcher (VS Code file watcher, shared with the editor and honouring files.watcherExclude)
 * that dispatches every event to the ui5 project that owns the file, or detects new/removed projects.
 */
export default {
  watcher: undefined as FileSystemWatcher | undefined,
  disposables: [] as Disposable[],
  excludedFiles: [] as string[],

  async close() {
    this.disposables.forEach((oDisposable) => oDisposable.dispose());
    this.disposables = [];
    this.watcher = undefined;
  },

  async start(): Promise<void> {
    await this.close();

    this.excludedFiles = await ConfigVscode.getExcludedFiles();
    this.watcher = workspace.createFileSystemWatcher('**/*');
    this.disposables.push(
      this.watcher,
      this.watcher.onDidCreate((oUri) => this.dispatch('create', oUri)),
      this.watcher.onDidChange((oUri) => this.dispatch('change', oUri)),
      this.watcher.onDidDelete((oUri) => this.dispatch('delete', oUri))
    );
  },

  /** Reads files.exclude / search.exclude again (after a settings change) */
  async reloadExcludes() {
    this.excludedFiles = await ConfigVscode.getExcludedFiles();
  },

  isExcluded(sPath: string) {
    // patterns like **/node_modules match the folder itself, so check every parent folder too
    for (let sCurrent = sPath; ;) {
      if (Extension.excluder(sCurrent, this.excludedFiles)) {
        return true;
      }
      const sParent = path.dirname(sCurrent);
      if (sParent === sCurrent) {
        return false;
      }
      sCurrent = sParent;
    }
  },

  /**
   * Files the test runner writes (screenshot baselines, results, captures): they must not reload the pages, rebuild or
   * start continuous test runs (a run writing a baseline would reload its own page or run again)
   */
  isGeneratedByTests(sPath: string) {
    const aParts = sPath.split(path.sep);
    if (aParts.includes('.ui5-tools')) {
      return true;
    }
    return aParts.some((sPart, i) => sPart === 'test' && aParts[i + 1] === 'screenshots');
  },

  /** Deepest project whose working folder contains the path */
  findProjectWorking(sPath: string): Ui5Project | undefined {
    let oFound: Ui5Project | undefined;
    for (const ui5Project of Finder.ui5Projects.values()) {
      if (
        isInside(sPath, ui5Project.fsPathWorking) &&
        (!oFound || ui5Project.fsPathWorking.length > oFound.fsPathWorking.length)
      ) {
        oFound = ui5Project;
      }
    }
    return oFound;
  },

  /** Projects (other than oOwner) whose live less compilation imports this less file */
  findLessDependents(sPath: string, oOwner?: Ui5Project): Array<Ui5Project> {
    return Less.getLiveDependents(sPath)
      .map((serverPath) => Finder.ui5Projects.get(serverPath))
      .filter((oProject): oProject is Ui5Project => !!oProject && oProject !== oOwner);
  },

  isInsideProjectBase(sPath: string) {
    return Array.from(Finder.ui5Projects.values()).some(
      (ui5Project) => ui5Project.fsPathBase !== sPath && isInside(sPath, ui5Project.fsPathBase)
    );
  },

  async dispatch(sEvent: WatchEvent, oUri: Uri) {
    if (oUri.scheme !== 'file') {
      return;
    }
    const sPath = path.resolve(oUri.fsPath);
    // before the exclusions: excluded files (e.g. *.css in search.exclude) are served too
    invalidateCacheBuster(sPath);
    if (this.isExcluded(sPath) || this.isGeneratedByTests(sPath)) {
      return;
    }

    if (sEvent === 'delete') {
      // VS Code reports only the deleted folder, not its content
      const aRemoved = Array.from(Finder.ui5Projects.values()).filter((ui5Project) =>
        isInside(ui5Project.fsPathWorking, sPath)
      );
      if (aRemoved.length) {
        for (const ui5Project of aRemoved) {
          await Finder.removeUi5Project(ui5Project);
        }
        await StatusBar.checkVisibility(false);
        LiveServer.refresh(sPath);
        return;
      }
    }

    if (sEvent !== 'delete' && path.basename(sPath) === 'metadata.xml') {
      // OData metadata of a configured service: regenerate its TypeScript types
      ODataServices.onMetadataChanged(sPath);
    }

    const ui5Project = this.findProjectWorking(sPath);
    if (ui5Project) {
      // Testing panel: test files rediscover the tree, any file triggers the continuous runs
      TestExplorer.onProjectFileChanged(ui5Project, sPath);
    }

    // less files imported by other projects (e.g. shared variables/mixins of a library)
    const aDependents = path.extname(sPath) === '.less' ? this.findLessDependents(sPath, ui5Project) : [];
    if (ui5Project || aDependents.length) {
      await Promise.all([ui5Project, ...aDependents].map((oProject) => oProject?.fileChanged(sPath)));
      return;
    }

    // outside any working folder: only look for new projects (dist/manifest.json and so on are ignored)
    if (sEvent === 'delete' || this.isInsideProjectBase(sPath)) {
      return;
    }
    if (this.isManifest(sPath)) {
      await this.manifestAdded(sPath);
    } else if (sEvent === 'create') {
      await this.folderAdded(oUri);
    }
  },

  /** A folder moved or copied into the workspace is reported as a single event */
  async folderAdded(oUri: Uri) {
    try {
      const oStat = await workspace.fs.stat(oUri);
      if (!(oStat.type & FileType.Directory)) {
        return;
      }
    } catch (oError) {
      return;
    }
    const { include, exclude } = Finder.getManifestGlobs();
    const aManifests = await workspace.findFiles(
      new RelativePattern(oUri, include),
      new RelativePattern(oUri, exclude)
    );
    for (const oManifestUri of await Finder.getManifestsUri([aManifests])) {
      const sManifestPath = path.resolve(oManifestUri.fsPath);
      if (!this.isExcluded(sManifestPath) && !this.findProjectWorking(sManifestPath)) {
        await this.manifestAdded(sManifestPath);
      }
    }
  },

  async manifestAdded(sManifestPath: string) {
    if (this.isInsideProjectBase(sManifestPath)) {
      // e.g. the dist folder of a project found in this same folder
      return;
    }
    const ui5Project = await Finder.addUi5Project(sManifestPath);
    if (ui5Project) {
      await Projects.serveProject(ui5Project);
      await StatusBar.checkVisibility(false);
      LocalApi.startIfNeeded();

      Menu.setContexts();
      LiveServer.refresh(sManifestPath);
    }
  },

  isManifest(sFilePath: string) {
    const filename = path.basename(sFilePath);
    return filename === 'manifest.json';
  },
};
