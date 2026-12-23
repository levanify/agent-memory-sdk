/** The repository a folder belongs to, read from .git files because starting git costs more than the whole hook. */
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const read = (file: string): string | undefined => { try { return readFileSync(file, 'utf8'); } catch { return undefined; } };

/** The name in the remote's address, else the name of the main checkout's folder. Undefined outside a repository. */
export function projectName(cwd: string | undefined): string | undefined {
  if (!cwd || !isAbsolute(cwd)) return undefined;
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = gitDir(join(dir, '.git'));
    if (git) return nameOf(git);
    if (dirname(dir) === dir) return undefined;
  }
}

function gitDir(dotGit: string): string | undefined {
  const stat = statSync(dotGit, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return dotGit;
  // A worktree or a submodule has a file here that points at the real folder.
  const target = stat && /^gitdir:\s*(.+?)\s*$/m.exec(read(dotGit) ?? '')?.[1];
  return target ? resolve(dirname(dotGit), target) : undefined;
}

function nameOf(git: string): string | undefined {
  // Worktrees share the main checkout's config, which is what gives them all one name.
  const common = resolve(git, read(join(git, 'commondir'))?.trim() || '.');
  const url = remoteUrl(read(join(common, 'config')) ?? '');
  const name = url ? url.replace(/[/\\]+$/, '').split(/[/\\:]/).pop() : basename(common) === '.git' ? basename(dirname(common)) : basename(common);
  return name?.replace(/\.git$/, '').slice(0, 200) || undefined;
}

function remoteUrl(config: string): string | undefined {
  const remotes = [...config.matchAll(/^\s*\[remote "([^"]+)"\]([^[]*)/gm)]
    .map((m) => ({ name: m[1], url: /^\s*url\s*=\s*(.+?)\s*$/m.exec(m[2] ?? '')?.[1] }))
    .filter((r) => r.url);
  return (remotes.find((r) => r.name === 'origin') ?? remotes[0])?.url;
}
