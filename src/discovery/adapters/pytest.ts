import path from 'node:path';
import type * as LezerPython from '@lezer/python';

import type { TestLanguage } from '../../core/models/common.js';
import type {
  FileDiagnostic,
  FileDiscoveryInput,
  FileDiscoveryOutput,
  StaticDiscoveryAdapter,
  StaticSuiteDefinition,
  StaticTestDefinition,
} from '../types.js';

type Parser = typeof LezerPython.parser;
type SyntaxNode = ReturnType<Parser['parse']>['topNode'];

let parserPromise: Promise<Parser> | undefined;

/** Loaded on first use so importing ReportWright does not load the parser. */
function loadParser(): Promise<Parser> {
  parserPromise ??= import('@lezer/python').then((module) => module.parser);
  return parserPromise;
}

/** pytest's default `python_files`. */
const TEST_FILE = /^(?:test_.*|.*_test)\.py$/;
/** Built-in markers that change how a test runs; other markers become tags. */
const MODIFIER_MARKERS = new Set(['skip', 'skipif', 'xfail', 'parametrize']);
const IGNORED_MARKERS = new Set(['usefixtures', 'filterwarnings']);
const UNITTEST_BASES = new Set(['TestCase', 'IsolatedAsyncioTestCase']);
const BLOCK_STATEMENTS = new Set([
  'IfStatement',
  'ForStatement',
  'WhileStatement',
  'TryStatement',
  'WithStatement',
  'MatchStatement',
]);

interface Markers {
  readonly tags: readonly string[];
  readonly modifiers: readonly string[];
}

const NO_MARKERS: Markers = { tags: [], modifiers: [] };

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function combine(a: Markers, b: Markers): Markers {
  return {
    tags: unique([...a.tags, ...b.tags]),
    modifiers: unique([...a.modifiers, ...b.modifiers]),
  };
}

class PytestFileAnalyzer {
  readonly diagnostics: FileDiagnostic[] = [];
  /** Local names bound to the `pytest` module and to `pytest.mark`. */
  private readonly pytestNames = new Set<string>();
  private readonly markNames = new Set<string>();
  private readonly lineStarts: number[] = [0];
  /** Top-level test classes by name, for tests inherited from a class in the same module. */
  private readonly classes = new Map<string, StaticSuiteDefinition>();

  constructor(private readonly source: string) {
    for (let index = source.indexOf('\n'); index !== -1; index = source.indexOf('\n', index + 1)) {
      this.lineStarts.push(index + 1);
    }
  }

  text(node: SyntaxNode): string {
    return this.source.slice(node.from, node.to);
  }

  location(offset: number): { line: number; column: number } {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((this.lineStarts[middle] ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low + 1, column: offset - (this.lineStarts[low] ?? 0) + 1 };
  }

  private warn(code: string, message: string, node: SyntaxNode): void {
    this.diagnostics.push({
      code,
      severity: 'warning',
      message,
      location: this.location(node.from),
    });
  }

  private nameOf(node: SyntaxNode): string {
    const name = node.getChild('VariableName');
    return name !== null ? this.text(name) : '';
  }

  private children(node: SyntaxNode): SyntaxNode[] {
    const out: SyntaxNode[] = [];
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      out.push(child);
    }
    return out;
  }

  /** Records names bound to `pytest` and `pytest.mark` by import statements. */
  private readImport(node: SyntaxNode): void {
    const parts = this.children(node).map((child) => ({
      kind: child.name,
      text: this.text(child),
    }));
    const isFrom = parts[0]?.kind === 'from';
    const importAt = parts.findIndex((part) => part.kind === 'import');
    const module = isFrom
      ? parts
          .slice(1, importAt)
          .map((part) => part.text)
          .join('')
      : undefined;
    // Split the imported names on commas: `a as b, c`.
    const names: string[][] = [[]];
    for (const part of parts.slice(importAt + 1)) {
      if (part.kind === ',') {
        names.push([]);
      } else if (part.kind === 'VariableName' || part.kind === '.') {
        names.at(-1)?.push(part.kind === '.' ? '.' : part.text);
      } else if (part.kind === 'as') {
        names.at(-1)?.push(' as ');
      }
    }
    for (const entry of names) {
      const [imported = '', alias] = entry.join('').split(' as ');
      const local = alias ?? imported;
      if (module === undefined) {
        if (imported === 'pytest') {
          this.pytestNames.add(local);
        }
      } else if (module === 'pytest' && imported === 'mark') {
        this.markNames.add(local);
      }
    }
  }

  /** `pytest.mark.slow(...)` → `slow`; anything else → `undefined`. */
  private markerName(expression: string): string | undefined {
    const chain = /^\s*@?\s*([\w.]+)/.exec(expression)?.[1]?.split('.') ?? [];
    const [first = '', second, third] = chain;
    if (
      this.pytestNames.has(first) &&
      second === 'mark' &&
      third !== undefined &&
      chain.length === 3
    ) {
      return third;
    }
    if (this.markNames.has(first) && second !== undefined && chain.length === 2) {
      return second;
    }
    return undefined;
  }

  private markersOf(expressions: readonly string[]): Markers {
    const tags: string[] = [];
    const modifiers: string[] = [];
    for (const expression of expressions) {
      const marker = this.markerName(expression);
      if (marker === undefined || IGNORED_MARKERS.has(marker)) {
        continue;
      }
      (MODIFIER_MARKERS.has(marker) ? modifiers : tags).push(marker);
    }
    return { tags: unique(tags), modifiers: unique(modifiers) };
  }

  private isFixture(decorators: readonly SyntaxNode[]): boolean {
    return decorators.some((decorator) => {
      const chain = /^@\s*([\w.]+)/.exec(this.text(decorator))?.[1]?.split('.') ?? [];
      return chain.length === 2 && this.pytestNames.has(chain[0] ?? '') && chain[1] === 'fixture';
    });
  }

  /** `pytestmark = pytest.mark.x` or `pytestmark = [pytest.mark.x, pytest.mark.y(...)]`. */
  private pytestmark(statements: readonly SyntaxNode[]): Markers {
    let markers = NO_MARKERS;
    for (const statement of statements) {
      if (statement.name !== 'AssignStatement' || this.nameOf(statement) !== 'pytestmark') {
        continue;
      }
      const value = statement.lastChild;
      if (value === null) {
        continue;
      }
      const items =
        value.name === 'ArrayExpression' || value.name === 'TupleExpression'
          ? this.children(value).filter(
              (child) =>
                child.name !== '[' &&
                child.name !== ']' &&
                child.name !== '(' &&
                child.name !== ')' &&
                child.name !== ',',
            )
          : [value];
      markers = combine(markers, this.markersOf(items.map((item) => this.text(item))));
    }
    return markers;
  }

  private disablesCollection(statements: readonly SyntaxNode[]): boolean {
    return statements.some(
      (statement) =>
        statement.name === 'AssignStatement' &&
        this.nameOf(statement) === '__test__' &&
        statement.lastChild?.name === 'Boolean' &&
        this.text(statement.lastChild) === 'False',
    );
  }

  /** Finds `def test*` / `class Test*` nested in a block, which pytest only sees at runtime. */
  private hasNestedDeclaration(node: SyntaxNode): boolean {
    const cursor = node.cursor();
    while (cursor.next() && cursor.from < node.to) {
      if (cursor.name === 'FunctionDefinition' || cursor.name === 'ClassDefinition') {
        const name = this.nameOf(cursor.node);
        if (
          cursor.name === 'FunctionDefinition' ? name.startsWith('test') : name.startsWith('Test')
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Collects tests and test classes from one block (the module or a class body), following
   * pytest's defaults: `test*` functions and methods, and `Test*` classes without `__init__`.
   */
  collect(
    statements: readonly SyntaxNode[],
    inClass: boolean,
    inherited: Markers,
  ): { tests: StaticTestDefinition[]; suites: StaticSuiteDefinition[] } {
    statements
      .filter((statement) => statement.name === 'ImportStatement')
      .forEach((statement) => {
        this.readImport(statement);
      });
    const scope = combine(inherited, this.pytestmark(statements));
    const tests = new Map<string, StaticTestDefinition>();
    const suites = new Map<string, StaticSuiteDefinition>();
    const firstLine = new Map<string, number>();

    for (const statement of statements) {
      if (BLOCK_STATEMENTS.has(statement.name)) {
        if (this.hasNestedDeclaration(statement)) {
          this.warn(
            'DYNAMIC_DECLARATION',
            'Tests are defined inside a conditional, loop, or other block; pytest decides at import time whether they exist, so they were not discovered.',
            statement,
          );
        }
        continue;
      }
      if (statement.name === 'AssignStatement' && this.nameOf(statement).startsWith('test')) {
        this.warn(
          'DYNAMIC_DECLARATION',
          `"${this.nameOf(statement)}" is assigned rather than defined with def; pytest may collect it at runtime, but it was not discovered.`,
          statement,
        );
        continue;
      }

      const decorated = statement.name === 'DecoratedStatement';
      const definition = decorated ? statement.lastChild : statement;
      if (
        definition === null ||
        (definition.name !== 'FunctionDefinition' && definition.name !== 'ClassDefinition')
      ) {
        continue;
      }
      const decorators = decorated ? statement.getChildren('Decorator') : [];
      const name = this.nameOf(definition);
      const location = this.location(statement.from); // first decorator, like pytest
      const markers = combine(
        scope,
        this.markersOf(decorators.map((decorator) => this.text(decorator))),
      );
      const register = (): void => {
        const previous = firstLine.get(name);
        if (previous !== undefined) {
          this.warn(
            'SHADOWED_TEST_DEFINITION',
            `"${name}" is defined again (first at line ${String(previous)}); pytest only collects the last definition.`,
            statement,
          );
          tests.delete(name);
          suites.delete(name);
        }
        firstLine.set(name, location.line);
      };

      if (definition.name === 'FunctionDefinition') {
        if (!name.startsWith('test') || this.isFixture(decorators)) {
          continue;
        }
        register();
        tests.set(name, {
          title: name,
          location,
          tags: markers.tags,
          modifiers: markers.modifiers,
        });
        continue;
      }

      // Classes: top-level `Test*` (or unittest.TestCase subclasses), and `Test*` nested in them.
      const argList = definition.getChild('ArgList');
      const bases = (argList !== null ? this.children(argList) : [])
        .filter((child) => child.name === 'VariableName' || child.name === 'MemberExpression')
        .map((child) => this.text(child));
      const isUnittest = bases.some((base) => UNITTEST_BASES.has(base.split('.').at(-1) ?? ''));
      const body = definition.getChild('Body');
      const bodyStatements =
        body !== null ? this.children(body).filter((child) => child.name !== ':') : [];
      if (!(name.startsWith('Test') || isUnittest) || this.disablesCollection(bodyStatements)) {
        continue;
      }
      const hasInit = bodyStatements.some((child) => {
        const inner = child.name === 'DecoratedStatement' ? child.lastChild : child;
        return inner?.name === 'FunctionDefinition' && this.nameOf(inner) === '__init__';
      });
      if (hasInit && !isUnittest) {
        this.warn(
          'PYTEST_CLASS_NOT_COLLECTED',
          `Class "${name}" defines __init__, so pytest does not collect it.`,
          statement,
        );
        continue;
      }
      const own = this.collect(bodyStatements, true, markers);
      const inheritedTests: StaticTestDefinition[] = [];
      for (const base of bases) {
        const local = this.classes.get(base);
        if (local !== undefined) {
          inheritedTests.push(
            ...local.tests.filter((test) => !own.tests.some((mine) => mine.title === test.title)),
          );
        } else if (!UNITTEST_BASES.has(base.split('.').at(-1) ?? '') && base !== 'object') {
          this.diagnostics.push({
            code: 'INHERITED_TESTS_UNRESOLVED',
            severity: 'info',
            message: `Class "${name}" inherits from "${base}", which is not a test class in this file; tests it may inherit were not discovered.`,
            location: this.location(statement.from),
          });
        }
      }
      const suite: StaticSuiteDefinition = {
        title: name,
        location,
        modifiers: markers.modifiers,
        suites: own.suites,
        // Inherited tests keep the base class's location; pytest reports them under this class.
        tests: [...inheritedTests, ...own.tests],
      };
      if (!inClass) {
        this.classes.set(name, suite);
      }
      register();
      suites.set(name, suite);
    }
    return { tests: [...tests.values()], suites: [...suites.values()] };
  }
}

async function discoverPytestFile(input: FileDiscoveryInput): Promise<FileDiscoveryOutput> {
  const empty = { suites: [], tests: [] };
  if (!TEST_FILE.test(path.posix.basename(input.relativeFilePath))) {
    return { status: 'not-applicable', ...empty, diagnostics: [] };
  }
  const parser = await loadParser();
  const tree = parser.parse(input.source);
  const analyzer = new PytestFileAnalyzer(input.source);
  let errorAt: number | undefined;
  tree.iterate({
    enter: (node) => {
      if (errorAt === undefined && node.type.isError) {
        errorAt = node.from;
      }
      return errorAt === undefined;
    },
  });
  if (errorAt !== undefined) {
    return {
      status: 'parse-error',
      ...empty,
      diagnostics: [
        {
          code: 'PARSE_ERROR',
          severity: 'warning',
          message:
            'The file has a Python syntax error (or syntax the parser does not support) and was not analysed.',
          location: analyzer.location(errorAt),
        },
      ],
    };
  }
  const statements: SyntaxNode[] = [];
  for (let child = tree.topNode.firstChild; child !== null; child = child.nextSibling) {
    statements.push(child);
  }
  const moduleDisabled = statements.some(
    (statement) =>
      statement.name === 'AssignStatement' &&
      analyzer.text(statement).replace(/\s/g, '') === '__test__=False',
  );
  if (moduleDisabled) {
    return { status: 'parsed', ...empty, diagnostics: [] };
  }
  const { tests, suites } = analyzer.collect(statements, false, NO_MARKERS);
  return { status: 'parsed', tests, suites, diagnostics: analyzer.diagnostics };
}

function languageOf(relativeFilePath: string): TestLanguage | undefined {
  // Every Python file is claimed so helpers and conftest.py are not reported as unsupported;
  // only pytest test modules are parsed.
  return path.posix.extname(relativeFilePath).toLowerCase() === '.py' ? 'python' : undefined;
}

/**
 * Static discovery of pytest tests in Python files (`test_*.py`, `*_test.py`): `test*` functions,
 * `Test*` classes (nested too) and their `test*` methods, unittest.TestCase subclasses, and
 * `pytest.mark` markers. Files are parsed with @lezer/python, never imported or executed.
 */
export const pytestDiscoveryAdapter: StaticDiscoveryAdapter = Object.freeze({
  id: 'pytest',
  name: 'pytest (Python)',
  framework: 'pytest',
  languages: Object.freeze(['python'] as const),
  languageOf,
  discoverFile: discoverPytestFile,
});
