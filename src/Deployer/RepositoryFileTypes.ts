/**
 * /UI5/ABAP_REPOSITORY_SRV only uploads files whose type it knows. Older systems do not know fonts (eot, ttf, woff,
 * woff2...) or svg and reject the whole upload ("Type of file ... is unknown", /UI5/UI5_REP_LOAD/072).
 * The archive can declare additional types in .Ui5RepositoryTextFiles and .Ui5RepositoryBinaryFiles at its root: one
 * pattern per line, a regular expression when it starts with ^ and ends with $, matched case-insensitively.
 */

export interface RepositoryResource {
  path: string;
  content: Buffer;
}

export const TEXT_TYPES_FILE = '.Ui5RepositoryTextFiles';
export const BINARY_TYPES_FILE = '.Ui5RepositoryBinaryFiles';

const BINARY_EXTENSIONS = new Set([
  'eot',
  'ttf',
  'otf',
  'woff',
  'woff2',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'bmp',
  'ico',
  'webp',
  'avif',
  'tif',
  'tiff',
  'pdf',
  'zip',
  'gz',
  'mp3',
  'mp4',
  'wav',
  'ogg',
  'webm',
  'xlsx',
  'xls',
  'docx',
  'doc',
  'pptx',
  'wasm',
]);

const TEXT_EXTENSIONS = new Set([
  'svg',
  'js',
  'mjs',
  'cjs',
  'ts',
  'map',
  'json',
  'xml',
  'html',
  'htm',
  'css',
  'less',
  'properties',
  'txt',
  'md',
  'csv',
  'yaml',
  'yml',
  'appcache',
  'hdbcds',
]);

function extensionOf(sPath: string): string | undefined {
  const sName = sPath.split('/').pop() ?? '';
  const iDot = sName.lastIndexOf('.');
  // no extension, or dot files (.library, .gitkeep...)
  return iDot > 0 ? sName.slice(iDot + 1).toLowerCase() : undefined;
}

function escapeRegExp(sText: string): string {
  return sText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Files without a known extension are binary when they contain a NUL byte in their first 8 KB */
function isBinaryContent(oContent: Buffer): boolean {
  return oContent.subarray(0, 8192).includes(0);
}

function pattern(sExtension: string): string {
  return `^.*\\.${escapeRegExp(sExtension)}$`;
}

/** Files without extension (LICENSE, .library...) are declared by name, in any folder */
function namePattern(sName: string): string {
  return `^(.*/)?${escapeRegExp(sName)}$`;
}

function mergeLines(sExisting: string | undefined, aPatterns: string[]): string {
  const aLines = (sExisting ?? '').split(/\r?\n/).filter((sLine) => sLine.trim() !== '');
  const oPresent = new Set(aLines.map((sLine) => sLine.trim().toLowerCase()));
  aPatterns.forEach((sPattern) => {
    if (!oPresent.has(sPattern.toLowerCase())) {
      aLines.push(sPattern);
    }
  });
  return aLines.join('\n') + '\n';
}

/**
 * Adds (or completes) .Ui5RepositoryTextFiles and .Ui5RepositoryBinaryFiles with the extensions in the archive, so
 * every file has a type the repository knows. Patterns already in the project's files are kept.
 */
export function withRepositoryFileTypes(aResources: RepositoryResource[]): RepositoryResource[] {
  const oText = new Set<string>();
  const oBinary = new Set<string>();
  const oTextNames = new Set<string>();
  const oBinaryNames = new Set<string>();
  aResources.forEach((oResource) => {
    const sName = oResource.path.split('/').pop() ?? '';
    if (/^\.ui5repository/i.test(sName)) {
      return; // configuration of the upload itself
    }
    const sExtension = extensionOf(oResource.path);
    if (!sExtension) {
      (isBinaryContent(oResource.content) ? oBinaryNames : oTextNames).add(sName);
      return;
    }
    if (oText.has(sExtension) || oBinary.has(sExtension)) {
      return;
    }
    if (BINARY_EXTENSIONS.has(sExtension)) {
      oBinary.add(sExtension);
    } else if (TEXT_EXTENSIONS.has(sExtension)) {
      oText.add(sExtension);
    } else if (isBinaryContent(oResource.content)) {
      oBinary.add(sExtension);
    } else {
      oText.add(sExtension);
    }
  });

  const aResult = [...aResources];
  const addTypesFile = (sFile: string, oExtensions: Set<string>, oNames: Set<string>) => {
    const aPatterns = [...[...oExtensions].sort().map(pattern), ...[...oNames].sort().map(namePattern)];
    if (!aPatterns.length) {
      return;
    }
    const iExisting = aResult.findIndex((oResource) => oResource.path === sFile);
    const sExisting = iExisting >= 0 ? aResult[iExisting].content.toString('utf8') : undefined;
    const oResource = { path: sFile, content: Buffer.from(mergeLines(sExisting, aPatterns), 'utf8') };
    if (iExisting >= 0) {
      aResult[iExisting] = oResource;
    } else {
      aResult.push(oResource);
    }
  };
  addTypesFile(TEXT_TYPES_FILE, oText, oTextNames);
  addTypesFile(BINARY_TYPES_FILE, oBinary, oBinaryNames);
  return aResult;
}
