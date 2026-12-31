#!/usr/bin/env node
/** Makes dist/web of web/: the same files, and of TypeScript what a browser reads. The types are checked by `pnpm typecheck`. */
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

rmSync("dist/web", { recursive: true, force: true });
cpSync("web", "dist/web", { recursive: true, filter: (path) => !/^web\/(dev|tsconfig\.json)/.test(path) });
for (const name of readdirSync("dist/web", { recursive: true, encoding: "utf8" }).filter((each) => each.endsWith(".ts"))) {
  const path = `dist/web/${name}`;
  // What stands for a type is blank, so a line has the same number in the browser as here.
  const text = stripTypeScriptTypes(readFileSync(path, "utf8")).replace(/[ \t]+$/gm, "");
  if (/\S/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""))) writeFileSync(path.replace(/\.ts$/, ".js"), text);
  rmSync(path);
}
