import path from 'node:path';
import type * as BabelParser from '@babel/parser';
import type { ParserPlugin } from '@babel/parser';
import type * as t from '@babel/types';

import type { TestLanguage } from '../../core/models/common.js';
import type {
  FileDiagnostic,
  FileDiscoveryContext,
  FileDiscoveryInput,
  FileDiscoveryOutput,
  StaticDiscoveryAdapter,
  StaticTestDefinition,
} from '../types.js';

const EXTENSION_LANGUAGE: Readonly<Record<string, TestLanguage>> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
};
const RESOLVE_EXTENSIONS = Object.keys(EXTENSION_LANGUAGE);
/** TypeScript ESM imports name the emitted file: `./fixtures.js` may refer to `./fixtures.ts`. */
const EMITTED_EXTENSION_SOURCES: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
/** Bare modules whose `test` is not Playwright's; calls through them are ignored silently. */
const OTHER_TEST_MODULES = new Set(['vitest', '@jest/globals', 'node:test', 'bun:test', 'mocha']);
const MAX_RESOLVE_DEPTH = 8;
/** AST keys that never contain test declarations (types, positions, comments). */
const SKIPPED_KEYS = new Set([
  'type',
  'start',
  'end',
  'loc',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'typeAnnotation',
  'returnType',
  'typeParameters',
  'typeArguments',
  'decorators',
]);
const DESCRIBE_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  '': [],
  only: ['only'],
  skip: ['skip'],
  fixme: ['fixme'],
  serial: ['serial'],
  parallel: ['parallel'],
  'serial.only': ['serial', 'only'],
  'parallel.only': ['parallel', 'only'],
};
/** `test.<name>` members that are neither declarations nor able to contain them. */
const TEST_TYPE_MEMBERS = new Set([
  'beforeEach',
  'afterEach',
  'beforeAll',
  'afterAll',
  'use',
  'step',
  'slow',
  'setTimeout',
  'info',
  'extend',
  'expect',
  'abort',
]);

function isPlaywrightModule(source: string): boolean {
  return source === '@playwright/test' || source.startsWith('@playwright/experimental-ct-');
}

// ---------------------------------------------------------------------------------------------
// Parsing

type BabelParse = typeof BabelParser.parse;
let parserPromise: Promise<BabelParse> | undefined;

/** Loaded on first use so importing ReportWright does not load the parser. */
function loadParser(): Promise<BabelParse> {
  parserPromise ??= import('@babel/parser').then((module) => module.parse);
  return parserPromise;
}

function parserPlugins(filePath: string): ParserPlugin[] {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.tsx') {
    return ['typescript', 'jsx', 'decorators-legacy'];
  }
  if (extension === '.ts' || extension === '.mts' || extension === '.cts') {
    return ['typescript', 'decorators-legacy'];
  }
  return ['jsx', 'decorators-legacy'];
}

async function parseSource(filePath: string, source: string): Promise<t.File> {
  const parse = await loadParser();
  return parse(source, {
    sourceType: 'unambiguous',
    sourceFilename: filePath,
    plugins: parserPlugins(filePath),
    attachComment: false,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowImportExportEverywhere: true,
    allowUndeclaredExports: true,
  });
}

// ---------------------------------------------------------------------------------------------
// AST helpers

function isNode(value: unknown): value is t.Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

function childNodes(node: t.Node): t.Node[] {
  const children: t.Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key)) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          children.push(item);
        }
      }
    } else if (isNode(value)) {
      children.push(value);
    }
  }
  return children;
}

function unwrap(node: t.Node): t.Node {
  let current = node;
  while (
    current.type === 'TSAsExpression' ||
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'TSNonNullExpression' ||
    current.type === 'TSTypeAssertion' ||
    current.type === 'ParenthesizedExpression'
  ) {
    current = current.expression;
  }
  return current;
}

function isFunctionNode(
  node: t.Node | undefined,
): node is t.ArrowFunctionExpression | t.FunctionExpression {
  return (
    node !== undefined &&
    (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')
  );
}

/** Literal text of a string expression, or `undefined` when it depends on runtime values. */
function staticString(node: t.Node | undefined): string | undefined {
  if (node === undefined) {
    return undefined;
  }
  const value = unwrap(node);
  if (value.type === 'StringLiteral') {
    return value.value;
  }
  if (value.type === 'TemplateLiteral' && value.expressions.length === 0) {
    return value.quasis[0]?.value.cooked ?? undefined;
  }
  if (value.type === 'BinaryExpression' && value.operator === '+') {
    const left = staticString(value.left);
    const right = staticString(value.right);
    return left !== undefined && right !== undefined ? left + right : undefined;
  }
  return undefined;
}

function propertyName(node: t.Node, computed: boolean): string | undefined {
  if (!computed && node.type === 'Identifier') {
    return node.name;
  }
  return node.type === 'StringLiteral' ? node.value : undefined;
}

function moduleExportName(node: t.Identifier | t.StringLiteral): string {
  return node.type === 'Identifier' ? node.name : node.value;
}

/** `a.b.c` callee as root identifier plus member names; `undefined` for other shapes. */
function memberChain(node: t.Node): { root: string; props: string[] } | undefined {
  const value = unwrap(node);
  if (value.type === 'Identifier') {
    return { root: value.name, props: [] };
  }
  if (value.type === 'MemberExpression') {
    const name = propertyName(value.property, value.computed);
    const base = name !== undefined ? memberChain(value.object) : undefined;
    return base !== undefined && name !== undefined
      ? { root: base.root, props: [...base.props, name] }
      : undefined;
  }
  return undefined;
}

function requireSpecifier(node: t.Node): string | undefined {
  const value = unwrap(node);
  if (
    value.type === 'CallExpression' &&
    value.callee.type === 'Identifier' &&
    value.callee.name === 'require' &&
    value.arguments.length === 1
  ) {
    return staticString(value.arguments[0]);
  }
  return undefined;
}

/** Names bound by a declaration pattern (`a`, `{ a, b: c }`, `[d, ...e]`, `f = 1`). */
function patternNames(node: t.Node | null | undefined, names: Set<string>): void {
  if (node === null || node === undefined) {
    return;
  }
  switch (node.type) {
    case 'Identifier':
      names.add(node.name);
      break;
    case 'ObjectPattern':
      for (const property of node.properties) {
        patternNames(property.type === 'RestElement' ? property.argument : property.value, names);
      }
      break;
    case 'ArrayPattern':
      for (const element of node.elements) {
        patternNames(element, names);
      }
      break;
    case 'AssignmentPattern':
      patternNames(node.left, names);
      break;
    case 'RestElement':
      patternNames(node.argument, names);
      break;
    case 'TSParameterProperty':
      patternNames(node.parameter, names);
      break;
    default:
      break;
  }
}

/** Names declared directly in a list of statements (block-level scope). */
function declaredNames(statements: readonly t.Node[], names = new Set<string>()): Set<string> {
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        patternNames(declarator.id, names);
      }
    } else if (
      (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') &&
      statement.id
    ) {
      names.add(statement.id.name);
    }
  }
  return names;
}

function location(node: t.Node): { line: number; column: number } {
  return { line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1 };
}

/** Position Playwright reports for a call: the last member name, or the callee itself. */
function callLocation(call: t.CallExpression): { line: number; column: number } {
  const callee = unwrap(call.callee);
  return location(callee.type === 'MemberExpression' ? callee.property : callee);
}

// ---------------------------------------------------------------------------------------------
// Module analysis: which bindings are Playwright `test` objects

type Resolved =
  | { readonly kind: 'test' }
  | { readonly kind: 'mergeTests' }
  | { readonly kind: 'playwrightNamespace' }
  | { readonly kind: 'moduleNamespace'; readonly filePath: string }
  | { readonly kind: 'unverified'; readonly source: string }
  | { readonly kind: 'none' };

const NONE: Resolved = { kind: 'none' };
const TEST: Resolved = { kind: 'test' };

type BindingSource =
  | { readonly kind: 'import'; readonly source: string; readonly imported: string }
  | { readonly kind: 'expr'; readonly node: t.Node }
  | { readonly kind: 'local' };

type ExportSource =
  | { readonly kind: 'local'; readonly name: string }
  | { readonly kind: 'reexport'; readonly source: string; readonly imported: string }
  | { readonly kind: 'expr'; readonly node: t.Node };

interface ModuleInfo {
  readonly filePath: string;
  readonly bindings: ReadonlyMap<string, BindingSource>;
  readonly exports: ReadonlyMap<string, ExportSource>;
  readonly starExports: readonly string[];
  readonly resolved: Map<string, Promise<Resolved>>;
}

function bindRequire(id: t.Node, source: string, bindings: Map<string, BindingSource>): void {
  if (id.type === 'Identifier') {
    bindings.set(id.name, { kind: 'import', source, imported: '*' });
  } else if (id.type === 'ObjectPattern') {
    for (const property of id.properties) {
      if (property.type === 'ObjectProperty' && property.value.type === 'Identifier') {
        const imported = propertyName(property.key, property.computed);
        if (imported !== undefined) {
          bindings.set(property.value.name, { kind: 'import', source, imported });
        }
      }
    }
  }
}

function addDeclaration(
  declaration: t.Node,
  bindings: Map<string, BindingSource>,
  exported?: Map<string, ExportSource>,
): void {
  if (declaration.type === 'VariableDeclaration') {
    for (const declarator of declaration.declarations) {
      const init = declarator.init;
      const required = init ? requireSpecifier(init) : undefined;
      const initValue = init ? unwrap(init) : undefined;
      if (required !== undefined) {
        bindRequire(declarator.id, required, bindings);
      } else if (
        initValue?.type === 'MemberExpression' &&
        declarator.id.type === 'Identifier' &&
        requireSpecifier(initValue.object) !== undefined
      ) {
        const imported = propertyName(initValue.property, initValue.computed);
        bindings.set(
          declarator.id.name,
          imported !== undefined
            ? { kind: 'import', source: requireSpecifier(initValue.object) ?? '', imported }
            : { kind: 'local' },
        );
      } else if (declarator.id.type === 'Identifier' && init) {
        bindings.set(declarator.id.name, { kind: 'expr', node: init });
      } else {
        const names = new Set<string>();
        patternNames(declarator.id, names);
        for (const name of names) {
          bindings.set(name, { kind: 'local' });
        }
      }
      if (exported !== undefined && declarator.id.type === 'Identifier') {
        exported.set(declarator.id.name, { kind: 'local', name: declarator.id.name });
      }
    }
  } else if (
    (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') &&
    declaration.id
  ) {
    bindings.set(declaration.id.name, { kind: 'local' });
    exported?.set(declaration.id.name, { kind: 'local', name: declaration.id.name });
  }
}

/** CommonJS `exports.x = ...`, `module.exports.x = ...`, and `module.exports = { ... }`. */
function addCommonJsExport(expression: t.Node, exported: Map<string, ExportSource>): void {
  if (expression.type !== 'AssignmentExpression' || expression.operator !== '=') {
    return;
  }
  const target = memberChain(expression.left);
  if (target === undefined) {
    return;
  }
  const isModuleExports =
    target.root === 'module' && target.props.length === 1 && target.props[0] === 'exports';
  const name =
    target.root === 'exports' && target.props.length === 1
      ? target.props[0]
      : target.root === 'module' && target.props.length === 2 && target.props[0] === 'exports'
        ? target.props[1]
        : undefined;
  if (name !== undefined) {
    exported.set(name, { kind: 'expr', node: expression.right });
  } else if (isModuleExports) {
    const value = unwrap(expression.right);
    if (value.type === 'ObjectExpression') {
      for (const property of value.properties) {
        if (property.type === 'ObjectProperty') {
          const key = propertyName(property.key, property.computed);
          if (key !== undefined) {
            exported.set(key, { kind: 'expr', node: property.value });
          }
        }
      }
    } else {
      exported.set('default', { kind: 'expr', node: value });
    }
  }
}

function analyzeModule(filePath: string, ast: t.File): ModuleInfo {
  const bindings = new Map<string, BindingSource>();
  const exported = new Map<string, ExportSource>();
  const starExports: string[] = [];
  for (const statement of ast.program.body) {
    switch (statement.type) {
      case 'ImportDeclaration':
        if (statement.importKind === 'type') {
          break;
        }
        for (const specifier of statement.specifiers) {
          if (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type') {
            continue;
          }
          bindings.set(specifier.local.name, {
            kind: 'import',
            source: statement.source.value,
            imported:
              specifier.type === 'ImportSpecifier'
                ? moduleExportName(specifier.imported)
                : specifier.type === 'ImportDefaultSpecifier'
                  ? 'default'
                  : '*',
          });
        }
        break;
      case 'VariableDeclaration':
      case 'FunctionDeclaration':
      case 'ClassDeclaration':
        addDeclaration(statement, bindings);
        break;
      case 'ExportNamedDeclaration':
        if (statement.exportKind === 'type') {
          break;
        }
        if (statement.declaration) {
          addDeclaration(statement.declaration, bindings, exported);
        }
        for (const specifier of statement.specifiers) {
          if (specifier.type !== 'ExportSpecifier' || specifier.exportKind === 'type') {
            continue;
          }
          const name = moduleExportName(specifier.exported);
          exported.set(
            name,
            statement.source
              ? {
                  kind: 'reexport',
                  source: statement.source.value,
                  imported: specifier.local.name,
                }
              : { kind: 'local', name: specifier.local.name },
          );
        }
        break;
      case 'ExportDefaultDeclaration': {
        const declaration = statement.declaration;
        if (declaration.type === 'Identifier') {
          exported.set('default', { kind: 'local', name: declaration.name });
        } else if (
          declaration.type !== 'FunctionDeclaration' &&
          declaration.type !== 'ClassDeclaration' &&
          declaration.type !== 'TSDeclareFunction'
        ) {
          exported.set('default', { kind: 'expr', node: declaration });
        }
        break;
      }
      case 'ExportAllDeclaration':
        if (statement.exportKind !== 'type') {
          starExports.push(statement.source.value);
        }
        break;
      case 'ExpressionStatement':
        addCommonJsExport(statement.expression, exported);
        break;
      default:
        break;
    }
  }
  return { filePath, bindings, exports: exported, starExports, resolved: new Map() };
}

/** Resolves a relative import the way Node and TypeScript bundlers do, without executing anything. */
async function resolveModuleFile(
  specifier: string,
  fromFilePath: string,
  context: FileDiscoveryContext,
): Promise<{ readonly filePath: string; readonly source: string } | undefined> {
  const base = path.resolve(path.dirname(fromFilePath), specifier);
  const extension = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - extension.length);
  const candidates = [
    ...(EXTENSION_LANGUAGE[extension] !== undefined ? [base] : []),
    ...(EMITTED_EXTENSION_SOURCES[extension] ?? []).map((source) => stem + source),
    ...RESOLVE_EXTENSIONS.map((candidate) => base + candidate),
    ...RESOLVE_EXTENSIONS.map((candidate) => path.join(base, `index${candidate}`)),
  ];
  for (const candidate of candidates) {
    const file = await context.readFile(candidate);
    if (file !== undefined) {
      return file;
    }
  }
  return undefined;
}

class ModuleResolver {
  constructor(private readonly context: FileDiscoveryContext) {}

  /** Parses and analyzes an imported module once per discovery run (cached). */
  loadModule(specifier: string, fromFilePath: string): Promise<ModuleInfo | undefined> {
    return resolveModuleFile(specifier, fromFilePath, this.context).then((resolved) => {
      if (resolved === undefined) {
        return undefined;
      }
      const key = `module:${resolved.filePath}`;
      let cached = this.context.cache.get(key) as Promise<ModuleInfo | undefined> | undefined;
      if (cached === undefined) {
        cached = parseSource(resolved.filePath, resolved.source).then(
          (ast) => analyzeModule(resolved.filePath, ast),
          () => undefined,
        );
        this.context.cache.set(key, cached);
      }
      return cached;
    });
  }

  async resolveImport(
    module: ModuleInfo,
    source: string,
    imported: string,
    depth: number,
  ): Promise<Resolved> {
    if (isPlaywrightModule(source)) {
      if (imported === 'test' || imported === 'default') {
        return TEST;
      }
      if (imported === 'mergeTests') {
        return { kind: 'mergeTests' };
      }
      return imported === '*' ? { kind: 'playwrightNamespace' } : NONE;
    }
    if (source.startsWith('.')) {
      const target = await this.loadModule(source, module.filePath);
      if (target === undefined) {
        return imported === 'test' ? { kind: 'unverified', source } : NONE;
      }
      return imported === '*'
        ? { kind: 'moduleNamespace', filePath: target.filePath }
        : this.resolveExport(target, imported, depth + 1);
    }
    // Path aliases and packages are not followed; only a binding literally named `test` from them
    // is reported, so unrelated default exports (`axios(url, options)`) never raise warnings.
    return imported === 'test' && !OTHER_TEST_MODULES.has(source)
      ? { kind: 'unverified', source }
      : NONE;
  }

  async resolveExport(module: ModuleInfo, name: string, depth: number): Promise<Resolved> {
    if (depth > MAX_RESOLVE_DEPTH) {
      return NONE;
    }
    const entry = module.exports.get(name);
    if (entry !== undefined) {
      switch (entry.kind) {
        case 'local':
          return this.resolveBinding(module, entry.name, depth);
        case 'reexport':
          return this.resolveImport(module, entry.source, entry.imported, depth);
        case 'expr':
          return this.resolveExpression(module, entry.node, depth);
      }
    }
    if (name !== 'default') {
      for (const source of module.starExports) {
        const resolved = await this.resolveImport(module, source, name, depth);
        if (resolved.kind !== 'none') {
          return resolved;
        }
      }
    }
    return NONE;
  }

  resolveBinding(module: ModuleInfo, name: string, depth: number): Promise<Resolved> {
    let cached = module.resolved.get(name);
    if (cached === undefined) {
      // Guard against `const a = b; const b = a;` while the first lookup is in flight.
      module.resolved.set(name, Promise.resolve(NONE));
      cached = this.computeBinding(module, name, depth);
      module.resolved.set(name, cached);
    }
    return cached;
  }

  private computeBinding(module: ModuleInfo, name: string, depth: number): Promise<Resolved> {
    const binding = module.bindings.get(name);
    if (binding === undefined || binding.kind === 'local' || depth > MAX_RESOLVE_DEPTH) {
      return Promise.resolve(NONE);
    }
    return binding.kind === 'import'
      ? this.resolveImport(module, binding.source, binding.imported, depth)
      : this.resolveExpression(module, binding.node, depth + 1);
  }

  async resolveExpression(module: ModuleInfo, node: t.Node, depth: number): Promise<Resolved> {
    const value = unwrap(node);
    if (value.type === 'Identifier') {
      return this.resolveBinding(module, value.name, depth);
    }
    if (value.type === 'MemberExpression') {
      const name = propertyName(value.property, value.computed);
      const required = requireSpecifier(value.object);
      if (name === undefined) {
        return NONE;
      }
      if (required !== undefined) {
        return this.resolveImport(module, required, name, depth);
      }
      return this.resolveMember(
        await this.resolveExpression(module, value.object, depth),
        name,
        depth,
      );
    }
    if (value.type === 'CallExpression') {
      const required = requireSpecifier(value);
      if (required !== undefined) {
        return this.resolveImport(module, required, '*', depth);
      }
      const callee = unwrap(value.callee);
      if (
        callee.type === 'MemberExpression' &&
        propertyName(callee.property, callee.computed) === 'extend'
      ) {
        const base = await this.resolveExpression(module, callee.object, depth);
        return base.kind === 'test' ? TEST : NONE;
      }
      const target = await this.resolveExpression(module, callee, depth);
      return target.kind === 'mergeTests' ? TEST : NONE;
    }
    return NONE;
  }

  async resolveMember(object: Resolved, name: string, depth: number): Promise<Resolved> {
    if (object.kind === 'playwrightNamespace') {
      return name === 'test' ? TEST : name === 'mergeTests' ? { kind: 'mergeTests' } : NONE;
    }
    if (object.kind === 'moduleNamespace') {
      const key = `module:${object.filePath}`;
      const target = await (this.context.cache.get(key) as Promise<ModuleInfo | undefined>);
      return target !== undefined ? this.resolveExport(target, name, depth + 1) : NONE;
    }
    return NONE;
  }
}

// ---------------------------------------------------------------------------------------------
// Declaration walk

interface MutableSuite {
  title: string;
  location: { line: number; column: number };
  modifiers: string[];
  suites: MutableSuite[];
  tests: StaticTestDefinition[];
}

interface WalkState {
  readonly container: { suites: MutableSuite[]; tests: StaticTestDefinition[] };
  /** Titles and tags of enclosing suites, in the order Playwright reads tags from. */
  readonly tagPath: readonly string[];
  readonly modifiers: readonly string[];
  /** Why declarations here cannot be resolved statically (inside a loop or a helper function). */
  readonly dynamic: 'loop' | 'function' | undefined;
  readonly scopes: readonly ReadonlySet<string>[];
}

type Classified =
  | { readonly kind: 'test'; readonly modifiers: readonly string[]; readonly strict: boolean }
  | { readonly kind: 'describe'; readonly modifiers: readonly string[] }
  | { readonly kind: 'other' };

function classifyMember(props: readonly string[]): Classified {
  const joined = props.join('.');
  if (joined === '' || joined === 'only') {
    return { kind: 'test', modifiers: props, strict: false };
  }
  if (joined === 'skip' || joined === 'fixme' || joined === 'fail') {
    // These are declarations only when called as (title, body) or (title, details, body).
    return { kind: 'test', modifiers: props, strict: true };
  }
  if (joined === 'fail.only') {
    return { kind: 'test', modifiers: ['fail', 'only'], strict: false };
  }
  if (props[0] === 'describe') {
    const variant = DESCRIBE_VARIANTS[props.slice(1).join('.')];
    if (variant !== undefined) {
      return { kind: 'describe', modifiers: variant };
    }
  }
  return { kind: 'other' };
}

function detailTags(details: t.Node | undefined): string[] {
  const value = details !== undefined ? unwrap(details) : undefined;
  if (value?.type !== 'ObjectExpression') {
    return [];
  }
  for (const property of value.properties) {
    if (
      property.type === 'ObjectProperty' &&
      propertyName(property.key, property.computed) === 'tag'
    ) {
      const tag = unwrap(property.value);
      if (tag.type === 'ArrayExpression') {
        return tag.elements.flatMap((element) => {
          const text = element !== null ? staticString(element) : undefined;
          return text !== undefined ? [text] : [];
        });
      }
      const text = staticString(tag);
      return text !== undefined ? [text] : [];
    }
  }
  return [];
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function functionScope(fn: t.Function): Set<string> {
  const names = new Set<string>();
  for (const parameter of fn.params) {
    patternNames(parameter, names);
  }
  if (fn.body.type === 'BlockStatement') {
    declaredNames(fn.body.body, names);
  }
  return names;
}

class DeclarationWalker {
  readonly root = { suites: [] as MutableSuite[], tests: [] as StaticTestDefinition[] };
  readonly diagnostics: FileDiagnostic[] = [];
  private readonly reportedSources = new Set<string>();

  constructor(
    private readonly resolvedRoots: ReadonlyMap<string, Resolved>,
    private readonly topLevelNames: ReadonlySet<string>,
  ) {}

  run(program: t.Program): void {
    this.visitAll(program.body, {
      container: this.root,
      tagPath: [],
      modifiers: [],
      dynamic: undefined,
      scopes: [],
    });
  }

  private visitAll(nodes: readonly t.Node[], state: WalkState): void {
    for (const node of nodes) {
      this.visit(node, state);
    }
  }

  private visit(node: t.Node, state: WalkState): void {
    switch (node.type) {
      case 'CallExpression':
        if (this.handleCall(node, state)) {
          return;
        }
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
      case 'ObjectMethod':
      case 'ClassMethod':
      case 'ClassPrivateMethod':
        this.visitFunctionBody(node, { ...state, dynamic: 'function' });
        return;
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
        state = { ...state, dynamic: 'loop' };
        if (node.type !== 'WhileStatement' && node.type !== 'DoWhileStatement') {
          const declaration = node.type === 'ForStatement' ? node.init : node.left;
          if (declaration?.type === 'VariableDeclaration') {
            state = { ...state, scopes: [...state.scopes, declaredNames([declaration])] };
          }
        }
        break;
      case 'BlockStatement':
        state = { ...state, scopes: [...state.scopes, declaredNames(node.body)] };
        this.visitAll(node.body, state);
        return;
      case 'CatchClause': {
        const names = new Set<string>();
        patternNames(node.param, names);
        state = { ...state, scopes: [...state.scopes, names] };
        break;
      }
      default:
        break;
    }
    this.visitAll(childNodes(node), state);
  }

  private visitFunctionBody(fn: t.Function, state: WalkState): void {
    const inner = { ...state, scopes: [...state.scopes, functionScope(fn)] };
    if (fn.body.type === 'BlockStatement') {
      this.visitAll(fn.body.body, inner);
    } else {
      this.visit(fn.body, inner);
    }
  }

  private resolveCallee(callee: t.Node, state: WalkState): { resolved: Resolved; props: string[] } {
    const chain = memberChain(callee);
    if (
      chain === undefined ||
      !this.topLevelNames.has(chain.root) ||
      state.scopes.some((scope) => scope.has(chain.root))
    ) {
      return { resolved: NONE, props: [] };
    }
    const root = this.resolvedRoots.get(chain.root) ?? NONE;
    if (
      (root.kind === 'playwrightNamespace' || root.kind === 'moduleNamespace') &&
      chain.props.length > 0
    ) {
      return {
        resolved: this.resolvedRoots.get(`${chain.root}.${chain.props[0] ?? ''}`) ?? NONE,
        props: chain.props.slice(1),
      };
    }
    return { resolved: root, props: chain.props };
  }

  /** Returns `true` when the call was fully handled and its arguments must not be visited. */
  private handleCall(call: t.CallExpression, state: WalkState): boolean {
    const { resolved, props } = this.resolveCallee(call.callee, state);
    if (resolved.kind === 'unverified') {
      const classified = classifyMember(props);
      if (classified.kind !== 'other' && call.arguments.length >= 2) {
        if (!this.reportedSources.has(resolved.source)) {
          this.reportedSources.add(resolved.source);
          this.diagnostics.push({
            code: 'UNRESOLVED_TEST_IMPORT',
            severity: 'warning',
            message: `Tests use a "test" imported from "${resolved.source}", which could not be traced to @playwright/test without running module resolution (path aliases and packages are not followed). Tests declared with it were not discovered.`,
            location: callLocation(call),
          });
        }
        return true;
      }
      return false;
    }
    if (resolved.kind !== 'test') {
      return false;
    }
    const classified = classifyMember(props);
    if (classified.kind === 'test') {
      this.handleTest(call, classified.modifiers, classified.strict, state);
      return true;
    }
    if (classified.kind === 'describe') {
      this.handleDescribe(call, classified.modifiers, state);
      return true;
    }
    // Hooks, fixtures, modifiers, and `describe.configure` cannot declare tests.
    return props.length > 0 && (TEST_TYPE_MEMBERS.has(props[0] ?? '') || props[0] === 'describe');
  }

  private handleTest(
    call: t.CallExpression,
    modifiers: readonly string[],
    strict: boolean,
    state: WalkState,
  ): void {
    const args = call.arguments;
    const [titleArg, second, third] = args;
    if (titleArg === undefined || second === undefined) {
      return; // `test.skip()` and similar modifier calls
    }
    if (
      strict &&
      (isFunctionNode(titleArg) ||
        !(isFunctionNode(second) || (isFunctionNode(third) && second.type === 'ObjectExpression')))
    ) {
      return; // `test.skip(condition, description)` and other modifier forms
    }
    const where = callLocation(call);
    const title = staticString(titleArg);
    if (state.dynamic !== undefined) {
      this.diagnostics.push({
        code: 'DYNAMIC_DECLARATION',
        severity: 'warning',
        message: `Test ${title !== undefined ? `"${title}" ` : ''}is declared inside a ${state.dynamic === 'loop' ? 'loop' : 'function'}; how many tests it creates and their titles depend on runtime values, so it was not discovered.`,
        location: where,
      });
      return;
    }
    if (title === undefined) {
      this.diagnostics.push({
        code: 'DYNAMIC_TEST_TITLE',
        severity: 'warning',
        message:
          'Test title is computed at runtime (variables, function calls, or template expressions), so the test was not discovered.',
        location: where,
      });
      return;
    }
    if (title.trim().length === 0) {
      this.diagnostics.push({
        code: 'INVALID_TEST_TITLE',
        severity: 'warning',
        message: 'Test has an empty title and was not discovered.',
        location: where,
      });
      return;
    }
    const details = third !== undefined ? second : undefined;
    const titleTags = [...state.tagPath, title].join(' ').match(/@\S+/g) ?? [];
    state.container.tests.push({
      title,
      location: where,
      tags: unique([...titleTags, ...detailTags(details)]),
      modifiers: unique([...state.modifiers, ...modifiers]),
    });
  }

  private handleDescribe(
    call: t.CallExpression,
    modifiers: readonly string[],
    state: WalkState,
  ): void {
    const args = call.arguments;
    const [first, second, third] = args;
    if (first === undefined) {
      return;
    }
    const anonymous = isFunctionNode(first);
    const body = anonymous ? first : (third ?? second);
    const details = !anonymous && third !== undefined ? second : undefined;
    const title = anonymous ? '' : staticString(first);
    const where = callLocation(call);
    if (state.dynamic !== undefined) {
      this.diagnostics.push({
        code: 'DYNAMIC_DECLARATION',
        severity: 'warning',
        message: `Suite ${title ? `"${title}" ` : ''}is declared inside a ${state.dynamic === 'loop' ? 'loop' : 'function'}; its tests were not discovered.`,
        location: where,
      });
      return;
    }
    if (title === undefined) {
      this.diagnostics.push({
        code: 'DYNAMIC_SUITE_TITLE',
        severity: 'warning',
        message:
          'Suite title is computed at runtime, so the suite and the tests inside it were not discovered.',
        location: where,
      });
      return;
    }
    if (!isFunctionNode(body)) {
      this.diagnostics.push({
        code: 'UNSUPPORTED_DECLARATION',
        severity: 'warning',
        message: `Suite ${title ? `"${title}" ` : ''}has a body that is not an inline function; its tests were not discovered.`,
        location: where,
      });
      return;
    }
    const tags = detailTags(details);
    const allModifiers = unique([...state.modifiers, ...modifiers]);
    if (title.length === 0) {
      // Untitled groups add no title level, matching Playwright's title path.
      this.visitFunctionBody(body, {
        ...state,
        tagPath: [...state.tagPath, ...tags],
        modifiers: allModifiers,
      });
      return;
    }
    const suite: MutableSuite = {
      title,
      location: where,
      modifiers: unique([...modifiers]),
      suites: [],
      tests: [],
    };
    state.container.suites.push(suite);
    this.visitFunctionBody(body, {
      ...state,
      container: suite,
      tagPath: [...state.tagPath, title, ...tags],
      modifiers: allModifiers,
    });
  }
}

/** Collects `root` and `root.member` callee prefixes so they can be resolved before the walk. */
function calleeRoots(program: t.Program): Set<string> {
  const roots = new Set<string>();
  const stack: t.Node[] = [program];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'CallExpression') {
      const chain = memberChain(node.callee);
      if (chain !== undefined) {
        roots.add(chain.root);
        if (chain.props[0] !== undefined) {
          roots.add(`${chain.root}.${chain.props[0]}`);
        }
      }
    }
    stack.push(...childNodes(node));
  }
  return roots;
}

async function discoverPlaywrightFile(
  input: FileDiscoveryInput,
  context: FileDiscoveryContext,
): Promise<FileDiscoveryOutput> {
  const empty = { suites: [], tests: [] };
  // A file that never mentions `test` or a Playwright module cannot bind Playwright's `test`.
  if (!/\btest\b/.test(input.source) && !input.source.includes('@playwright/')) {
    return { status: 'not-applicable', ...empty, diagnostics: [] };
  }
  let ast: t.File;
  try {
    ast = await parseSource(input.filePath, input.source);
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc;
    return {
      status: 'parse-error',
      ...empty,
      diagnostics: [
        {
          code: 'PARSE_ERROR',
          severity: 'warning',
          message: `File could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
          ...(loc !== undefined ? { location: { line: loc.line, column: loc.column + 1 } } : {}),
        },
      ],
    };
  }

  try {
    const module = analyzeModule(input.filePath, ast);
    context.cache.set(`module:${input.filePath}`, Promise.resolve(module));
    const resolver = new ModuleResolver(context);
    const resolvedRoots = new Map<string, Resolved>();
    for (const key of calleeRoots(ast.program)) {
      const [root = '', member] = key.split('.');
      if (!module.bindings.has(root)) {
        continue;
      }
      const base = await resolver.resolveBinding(module, root, 0);
      resolvedRoots.set(
        key,
        member === undefined ? base : await resolver.resolveMember(base, member, 0),
      );
    }
    if (![...resolvedRoots.values()].some((value) => value.kind !== 'none')) {
      return { status: 'parsed', ...empty, diagnostics: [] };
    }
    const walker = new DeclarationWalker(resolvedRoots, new Set(module.bindings.keys()));
    walker.run(ast.program);
    return {
      status: 'parsed',
      suites: walker.root.suites,
      tests: walker.root.tests,
      diagnostics: walker.diagnostics,
    };
  } catch (error) {
    // Pathological input (for example extremely deep nesting) must not stop the scan.
    return {
      status: 'parse-error',
      ...empty,
      diagnostics: [
        {
          code: 'ANALYSIS_FAILED',
          severity: 'warning',
          message: `File could not be analyzed: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
}

function languageOf(relativeFilePath: string): TestLanguage | undefined {
  if (/\.d\.[cm]?ts$/i.test(relativeFilePath)) {
    return undefined; // declaration files contain no tests
  }
  return EXTENSION_LANGUAGE[path.posix.extname(relativeFilePath).toLowerCase()];
}

/**
 * Static discovery of Playwright Test declarations in JavaScript and TypeScript files.
 * Only calls that resolve to `test` from `@playwright/test` (directly, through aliases, namespace
 * imports, `require`, `test.extend()`, `mergeTests()`, or relative fixture modules) are recognized.
 */
export const playwrightDiscoveryAdapter: StaticDiscoveryAdapter = Object.freeze({
  id: 'playwright',
  name: 'Playwright Test (JavaScript/TypeScript)',
  framework: 'playwright',
  languages: Object.freeze(['typescript', 'javascript'] as const),
  languageOf,
  discoverFile: discoverPlaywrightFile,
});
