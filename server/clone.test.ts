import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

// Clone repo từ link git. Repo nguồn và thư mục đích đều nằm trong thư mục tạm.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-clone-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
});

const { CloneError, cloneRepo, normalizeGitUrl, repoNameFromUrl, validateDirName } = await import('./clone.ts');

after(() => rmSync(tmp, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

describe('normalizeGitUrl', () => {
  test('nhận https, ssh, dạng scp', () => {
    assert.equal(normalizeGitUrl(' https://github.com/a/b.git '), 'https://github.com/a/b.git');
    assert.equal(normalizeGitUrl('"git@github.com:a/b.git"'), 'git@github.com:a/b.git');
    assert.equal(normalizeGitUrl('ssh://git@host:22/a/b.git'), 'ssh://git@host:22/a/b.git');
  });

  test('link trang web cắt về gốc repo', () => {
    assert.equal(normalizeGitUrl('https://github.com/a/b/tree/main/src'), 'https://github.com/a/b');
    assert.equal(normalizeGitUrl('https://gitlab.com/g/sub/repo/-/tree/main'), 'https://gitlab.com/g/sub/repo');
    assert.equal(normalizeGitUrl('https://github.com/a/b?tab=readme#x'), 'https://github.com/a/b');
    // Repo tên "issues" không bị cắt nhầm
    assert.equal(normalizeGitUrl('https://github.com/a/issues'), 'https://github.com/a/issues');
  });

  test('từ chối link lạ hoặc có thể thành tham số git', () => {
    for (const bad of ['', '-uhack', '--upload-pack=x', 'ext::sh -c x', 'a b', '/tmp/x', 'https://github.com/']) {
      assert.throws(() => normalizeGitUrl(bad), CloneError, bad);
    }
  });
});

test('repoNameFromUrl lấy phần cuối, bỏ .git', () => {
  assert.equal(repoNameFromUrl('https://github.com/a/b.git'), 'b');
  assert.equal(repoNameFromUrl('git@github.com:a/web-tool.git'), 'web-tool');
  assert.equal(repoNameFromUrl('git@host:repo'), 'repo');
});

test('validateDirName chặn tên thoát ra ngoài thư mục cha', () => {
  for (const bad of ['', '.', '..', 'a/b', '../x', '-x']) assert.throws(() => validateDirName(bad), CloneError, bad);
  assert.equal(validateDirName(' my-repo '), 'my-repo');
});

describe('cloneRepo', () => {
  const source = path.join(tmp, 'source');
  mkdirSync(source);
  sh(source, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(source, 'README.md'), 'hi\n');
  sh(source, 'add', '-A');
  sh(source, 'commit', '-qm', 'init');
  const url = pathToFileURL(source).href;
  const parent = path.join(tmp, 'dest');
  mkdirSync(parent);

  test('clone vào thư mục cha, tên lấy từ link', async () => {
    const dir = await cloneRepo(url, parent);
    assert.equal(dir, path.join(parent, 'source'));
    assert.ok(existsSync(path.join(dir, 'README.md')));
  });

  test('thư mục đích đã có thì báo 409', async () => {
    await assert.rejects(cloneRepo(url, parent), (err: InstanceType<typeof CloneError>) => err.status === 409);
  });

  test('đặt tên khác được; clone hỏng thì không để lại thư mục dở', async () => {
    const dir = await cloneRepo(url, parent, 'other');
    assert.ok(existsSync(path.join(dir, '.git')));
    await assert.rejects(cloneRepo(`${url}-missing`, parent, 'broken'), CloneError);
    assert.equal(existsSync(path.join(parent, 'broken')), false);
  });
});
