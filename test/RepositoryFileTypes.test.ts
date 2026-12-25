import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BINARY_TYPES_FILE, TEXT_TYPES_FILE, withRepositoryFileTypes } from '../src/Deployer/RepositoryFileTypes';

const TEXT = Buffer.from('text');
const BINARY = Buffer.from([1, 0, 2]);

function typesOf(mFiles: Record<string, Buffer>) {
  const aResult = withRepositoryFileTypes(Object.entries(mFiles).map(([path, content]) => ({ path, content })));
  const lines = (sFile: string) =>
    aResult
      .find((oResource) => oResource.path === sFile)
      ?.content.toString()
      .trimEnd()
      .split('\n');
  return { aResult, text: lines(TEXT_TYPES_FILE), binary: lines(BINARY_TYPES_FILE) };
}
const matches = (aPatterns: string[] | undefined, sPath: string) =>
  !!aPatterns?.some((sPattern) => new RegExp(sPattern, 'i').test(sPath));

describe('withRepositoryFileTypes', () => {
  it('declares known extensions by type, whatever their content', () => {
    const { text, binary } = typesOf({ 'img/a.SVG': BINARY, 'fonts/a.woff2': TEXT, 'Component.js': TEXT });
    assert.deepEqual(text, ['^.*\\.js$', '^.*\\.svg$']);
    assert.deepEqual(binary, ['^.*\\.woff2$']);
  });

  it('looks at the content of unknown extensions and files without extension', () => {
    const { text, binary } = typesOf({
      'a.foo': TEXT,
      'b.bar': BINARY,
      LICENSE: TEXT,
      'x/.library': TEXT,
      blob: BINARY,
    });
    assert.ok(matches(text, 'x/a.foo') && matches(text, 'LICENSE') && matches(text, 'x/.library'));
    assert.ok(matches(binary, 'b.bar') && matches(binary, 'x/blob'));
    assert.ok(!matches(text, 'LICENSE2') && !matches(text, 'xlibrary'));
  });

  it('completes the files of the project without repeating patterns', () => {
    const { aResult, text } = typesOf({
      [TEXT_TYPES_FILE]: Buffer.from('^.*\\.mine$\r\n^.*\\.JS$\r\n'),
      'a.js': TEXT,
      'a.xml': TEXT,
    });
    assert.deepEqual(text, ['^.*\\.mine$', '^.*\\.JS$', '^.*\\.xml$']);
    assert.equal(aResult.length, 3);
  });

  it('does not add empty files', () => {
    assert.equal(typesOf({ 'a.js': TEXT }).binary, undefined);
    assert.deepEqual(withRepositoryFileTypes([]), []);
  });
});
