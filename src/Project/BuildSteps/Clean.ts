import path from 'path';
import { RelativePattern, Uri, workspace } from 'vscode';
import Log from '../../Utils/LogVscode';

export default {
  /**
   * Deletes folder or file
   */
  async folder(fsPath: string): Promise<void> {
    if (fsPath) {
      const uriToDelete = Uri.file(fsPath);
      Log.builder(`Deleting folder ${fsPath}`);
      try {
        await workspace.fs.delete(uriToDelete, {
          recursive: true,
          useTrash: false,
        });
      } catch (error: any) {
        if (error.code !== 'FileNotFound') {
          throw new Error(error);
        }
      }
    }
  },

  /**
   * Removes TypeScript declaration files (*.d.ts, e.g. *.gen.d.ts of the ts-interface-generator):
   * they are only needed at development time and must not be deployed
   */
  async removeTypeDeclarations(folderPath: string): Promise<void> {
    try {
      Log.builder(`Clean d.ts files from ${folderPath}`);
      const dtsFiles = await workspace.findFiles(new RelativePattern(folderPath, `**/*.d.ts`));
      for (const uri of dtsFiles) {
        await workspace.fs.delete(uri);
      }
    } catch (error: any) {
      throw new Error(error);
    }
  },

  /**
   * Removes development-only folders (e.g. the OData metadata and mock data of localService) from the build
   */
  async removePaths(folderPath: string, aRelativePaths: string[]): Promise<void> {
    for (const sRelativePath of aRelativePaths) {
      Log.builder(`Clean ${sRelativePath} from ${folderPath}`);
      await this.folder(path.join(folderPath, sRelativePath));
    }
  },

  async removeLess(folderPath: string): Promise<void> {
    try {
      Log.builder(`Clean files from ${folderPath}`);
      // delete .less
      const patternLess = new RelativePattern(folderPath, `**/*.less`);
      const lessFiles = await workspace.findFiles(patternLess);

      for (let i = 0; i < lessFiles.length; i++) {
        const uriLess = Uri.file(lessFiles[i].fsPath);
        await workspace.fs.delete(uriLess);
      }
    } catch (error: any) {
      throw new Error(error);
    }
  },
};
