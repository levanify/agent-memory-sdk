import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { projectName } from '../../src/adapters/project.js';
import { tempHome } from './helpers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
  cwd, stdio: 'pipe', env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' },
});

it('names a repository the same from any folder and any worktree', () => {
  const home = tempHome();
  const main = join(home, 'checkout');
  mkdirSync(join(main, 'src/deep'), { recursive: true });
  expect(projectName(main)).toBeUndefined();
  git(main, 'init', '-q');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
  git(main, 'worktree', 'add', '-q', join(home, 'feature-x'));
  expect(projectName(join(main, 'src/deep'))).toBe('checkout');
  expect(projectName(join(home, 'feature-x'))).toBe('checkout');

  git(main, 'remote', 'add', 'fork', 'https://example.com/me/fork.git');
  git(main, 'remote', 'add', 'origin', 'https://example.com/team/web-shop.git/');
  expect(projectName(main)).toBe('web-shop');
  expect(projectName(join(home, 'feature-x'))).toBe('web-shop');
});

it('gives no project without a folder', () => {
  expect(projectName(undefined)).toBeUndefined();
  expect(projectName('relative/path')).toBeUndefined();
});
