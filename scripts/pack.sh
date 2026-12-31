#!/bin/sh
# Packs the last commit as agent-memory-sdk.tgz into a folder: scripts/pack.sh <folder>
# The vendored packages travel inside the package. pnpm packs them only from a flat node_modules, so this works on a copy.
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT
git archive HEAD | tar -x -C "$copy"
cd "$copy"
pnpm install --frozen-lockfile --ignore-scripts --prefer-offline --config.node-linker=hoisted
# What the vendored packages need and this package installs anyway is taken off their lists. Otherwise a second PGlite
# travels along, and `npm install -g` takes Effect, their peer, for a part of this file and leaves its folder empty.
node --input-type=module --eval '
  import { readFileSync, writeFileSync } from "node:fs";
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const own = read("package.json");
  for (const name of own.bundleDependencies) {
    const path = `node_modules/${name}/package.json`;
    const { peerDependencies, peerDependenciesMeta, dependencies = {}, ...rest } = read(path);
    const missing = Object.keys(peerDependencies ?? {}).filter((each) => !own.dependencies[each]);
    if (missing.length) throw new Error(`${name} needs ${missing}, which package.json does not list.`);
    const others = Object.entries(dependencies).filter(([each]) => !own.dependencies[each]);
    writeFileSync(path, JSON.stringify({ ...rest, dependencies: Object.fromEntries(others) }, null, 2));
  }'
pnpm pack --config.node-linker=hoisted --out "$out/agent-memory-sdk.tgz"
