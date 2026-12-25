import fs from 'fs';
import os from 'os';
import path from 'path';
import { mock } from './vscode';

/** Creates a temporary folder with these files and opens it as the workspace */
export function openWorkspace(mFiles: Record<string, string> = {}) {
  // realpath: the temporary folder is a symlink on macOS
  const sRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ui5-tools-test-'));
  mock.reset();
  mock.root = sRoot;
  for (const [sFile, sContent] of Object.entries(mFiles)) {
    const fsPath = path.join(sRoot, sFile);
    fs.mkdirSync(path.dirname(fsPath), { recursive: true });
    fs.writeFileSync(fsPath, sContent);
  }
  return {
    root: sRoot,
    exists: (sFile: string) => fs.existsSync(path.join(sRoot, sFile)),
    read: (sFile: string) => fs.readFileSync(path.join(sRoot, sFile), 'utf8'),
    close() {
      fs.rmSync(sRoot, { recursive: true, force: true });
      mock.reset();
    },
  };
}

export function manifest(sId: string, sType = 'application') {
  return JSON.stringify({ 'sap.app': { id: sId, type: sType } });
}
