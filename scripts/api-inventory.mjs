#!/usr/bin/env node
/**
 * Read-only inventory of statically declared Express routes in backend/src.
 * This intentionally reuses the repository's TypeScript AST extractor so paths,
 * handlers and middleware are read from source without importing the application.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { extractTypeScript } from './nhw/lib/typescript-extractor.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(directory, found = []) {
  for (const entry of readdirSync(directory).sort()) {
    const absolute = path.join(directory, entry);
    const info = statSync(absolute);
    if (info.isDirectory() && entry !== '__tests__' && entry !== 'tests')
      sourceFiles(absolute, found);
    else if (
      info.isFile() &&
      entry.endsWith('.ts') &&
      !entry.endsWith('.d.ts') &&
      !/(?:^|[.-])(?:test|spec)\.ts$/.test(entry)
    )
      found.push(path.relative(root, absolute).split(path.sep).join('/'));
  }
  return found;
}

function authHint(source, middleware) {
  const declared = middleware.join(' ');
  if (/requireOperator|requireRole|requireAuthorizationContext/.test(declared))
    return 'route middleware: ' + declared;
  // Router-wide gates are often registered separately from an endpoint handler.
  if (
    /\b(?:router|\w+Router)\.use\s*\([^;]*(?:requireOperator|requireRole|requireAuthorizationContext)/s.test(
      source,
    )
  )
    return 'router middleware: operator/role context';
  if (/capabilityRouteGate/.test(source) && source.includes('app.use(capabilityRouteGate)'))
    return 'global capability gate; route-specific auth unknown';
  if (/\b(?:requireOperator|requireRole|requireAuthorizationContext)\b/.test(source))
    return 'auth helper present; route-specific requirement unknown';
  return 'not inferred (may be public or gated elsewhere)';
}

const joinPath = (...parts) => `/${parts.join('/').split('/').filter(Boolean).join('/')}`;

export function staticMounts(repoRoot, extracted, files) {
  const parsed = new Map(
    files.map((file) => [
      file,
      ts.createSourceFile(
        file,
        readFileSync(path.join(repoRoot, file), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      ),
    ]),
  );
  const imports = new Map();
  for (const record of extracted.imports) {
    if (record.targetPath && record.localName)
      imports.set(`${record.sourcePath}::${record.localName}`, record);
  }
  const exported = new Map();
  for (const [file, sf] of parsed) {
    for (const statement of sf.statements) {
      if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
        exported.set(`${file}::default`, statement.expression.text);
      if (
        ts.isExportDeclaration(statement) &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      ) {
        for (const element of statement.exportClause.elements)
          exported.set(
            `${file}::${element.name.text}`,
            element.propertyName?.text ?? element.name.text,
          );
      }
      if (
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        for (const d of statement.declarationList.declarations)
          if (ts.isIdentifier(d.name)) exported.set(`${file}::${d.name.text}`, d.name.text);
      }
    }
  }
  const bases = new Map();
  const addBase = (file, receiver, prefix) => {
    const key = `${file}::${receiver}`;
    const values = bases.get(key) ?? new Set();
    values.add(joinPath(prefix));
    bases.set(key, values);
  };
  for (const route of extracted.routes)
    if (route.mountedPath !== null) {
      const prefix =
        route.routerPath === '/'
          ? route.mountedPath
          : route.mountedPath.slice(
              0,
              Math.max(0, route.mountedPath.length - route.routerPath.length),
            );
      addBase(route.sourcePath, route.routerSymbol, prefix || '/');
    }
  const walkCalls = (sf, fn) => {
    const visit = (node) => {
      if (ts.isCallExpression(node)) fn(node);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  };
  // App mounts that invoke router factories (for example createToolRouter(...)).
  for (const [file, sf] of parsed)
    walkCalls(sf, (call) => {
      if (!ts.isPropertyAccessExpression(call.expression)) return;
      if (
        call.expression.name.text !== 'use' ||
        call.expression.expression.getText(sf) !== 'app' ||
        call.arguments.length < 2
      )
        return;
      const prefix = call.arguments[0];
      const target = call.arguments[1];
      if (
        !ts.isStringLiteralLike(prefix) ||
        !ts.isCallExpression(target) ||
        !ts.isIdentifier(target.expression)
      )
        return;
      const imported = imports.get(`${file}::${target.expression.text}`);
      if (!imported) return;
      addBase(imported.targetPath, '*', prefix.text);
    });
  // Resolve nested imported routers and called route-registration helpers to a fixed point.
  let changed = true;
  for (let pass = 0; changed && pass < files.length + 2; pass++) {
    changed = false;
    for (const [file, sf] of parsed)
      walkCalls(sf, (call) => {
        if (!ts.isPropertyAccessExpression(call.expression)) return;
        if (call.expression.name.text !== 'use' || call.arguments.length < 1) return;
        const receiver = call.expression.expression.getText(sf);
        const parentBases = [
          ...(bases.get(`${file}::${receiver}`) ?? bases.get(`${file}::*`) ?? []),
        ];
        if (!parentBases.length) return;
        let mount = '';
        let child;
        if (
          call.arguments.length >= 2 &&
          ts.isStringLiteralLike(call.arguments[0]) &&
          ts.isCallExpression(call.arguments[1]) &&
          ts.isIdentifier(call.arguments[1].expression)
        ) {
          const importedFactory = imports.get(`${file}::${call.arguments[1].expression.text}`);
          if (!importedFactory) return;
          for (const base of parentBases) {
            const key = `${importedFactory.targetPath}::*`;
            const before = bases.get(key)?.size ?? 0;
            addBase(importedFactory.targetPath, '*', joinPath(base, call.arguments[0].text));
            if ((bases.get(key)?.size ?? 0) > before) changed = true;
          }
          return;
        }
        if (
          call.arguments.length >= 2 &&
          ts.isStringLiteralLike(call.arguments[0]) &&
          ts.isIdentifier(call.arguments[1])
        ) {
          mount = call.arguments[0].text;
          child = call.arguments[1].text;
        } else if (ts.isIdentifier(call.arguments[0])) child = call.arguments[0].text;
        if (!child) return;
        const imported = imports.get(`${file}::${child}`);
        if (!imported) return;
        const local = exported.get(`${imported.targetPath}::${imported.importedName}`);
        if (!local) return;
        for (const base of parentBases) {
          const key = `${imported.targetPath}::${local}`;
          const before = bases.get(key)?.size ?? 0;
          addBase(imported.targetPath, local, joinPath(base, mount));
          if ((bases.get(key)?.size ?? 0) > before) changed = true;
        }
      });
    // Imported registration helpers attach endpoints to a router argument passed by the caller.
    for (const [file, sf] of parsed)
      walkCalls(sf, (call) => {
        if (
          !ts.isIdentifier(call.expression) ||
          !/^register.*Routes$/i.test(call.expression.text) ||
          !ts.isIdentifier(call.arguments[0])
        )
          return;
        const imported = imports.get(`${file}::${call.expression.text}`);
        if (!imported) return;
        const parent = [
          ...(bases.get(`${file}::${call.arguments[0].text}`) ?? bases.get(`${file}::*`) ?? []),
        ];
        for (const base of parent) {
          const key = `${imported.targetPath}::*`;
          const before = bases.get(key)?.size ?? 0;
          addBase(imported.targetPath, '*', base);
          if ((bases.get(key)?.size ?? 0) > before) changed = true;
        }
      });
  }
  return { bases, exported };
}

export function buildApiInventory(repoRoot = root) {
  const files = sourceFiles(path.join(repoRoot, 'backend/src'));
  const extracted = extractTypeScript(repoRoot, files);
  const { bases } = staticMounts(repoRoot, extracted, files);
  const rows = extracted.routes.flatMap((route) => {
    const source = readFileSync(path.join(repoRoot, route.sourcePath), 'utf8');
    const prefixes =
      route.mountedPath !== null
        ? [
            route.mountedPath.slice(
              0,
              Math.max(0, route.mountedPath.length - route.routerPath.length),
            ) || '/',
          ]
        : [
            ...(bases.get(`${route.sourcePath}::${route.routerSymbol}`) ??
              bases.get(`${route.sourcePath}::*`) ??
              []),
          ];
    if (prefixes.length === 0) return [];
    return prefixes.map((prefix) => ({
      method: route.method,
      path: joinPath(prefix, route.routerPath).replace(/\/+$/, '') || '/',
      module: route.sourcePath.replace(/^backend\/src\//, '').replace(/\.ts$/, ''),
      auth: authHint(source, route.middleware),
      middleware: route.middleware,
      source: route.sourcePath,
      line: route.lineStart,
      mountResolved: true,
    }));
  });
  rows.sort((a, b) =>
    `${a.path}\0${a.method}\0${a.source}\0${a.line}`.localeCompare(
      `${b.path}\0${b.method}\0${b.source}\0${b.line}`,
      'en',
    ),
  );
  return {
    generatedFrom: 'backend/src TypeScript source (static AST extraction)',
    count: rows.length,
    unmatchedSourceRoutes: extracted.routes
      .filter(
        (route) =>
          route.mountedPath === null &&
          !(
            bases.get(`${route.sourcePath}::${route.routerSymbol}`)?.size ||
            bases.get(`${route.sourcePath}::*`)?.size
          ),
      )
      .map((route) => ({
        method: route.method,
        path: route.routerPath,
        module: route.sourcePath,
        line: route.lineStart,
        reason:
          'No static app mount, nested router mount, or imported route helper registration was found.',
      })),
    coverage:
      'Literal HTTP route declarations and statically resolved app mounts; no server startup or network/DB access.',
    caveats: [
      'Dynamic/computed paths, routes created inside factories, and non-HTTP middleware endpoints may be omitted.',
      'A route declaration is included only when a static app mount, nested router mount, or imported registration helper reaches it; unmatchedSourceRoutes records remaining declarations.',
      'Auth is a source-level hint, not a proof of effective authorization. Global gates and route-specific behavior may compose.',
    ],
    routes: rows,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inventory = buildApiInventory();
  process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
}
