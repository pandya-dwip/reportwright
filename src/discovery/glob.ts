// ponytail: small glob subset (`**`, `*`, `?`, `{a,b}`, `[...]`); switch to path.matchesGlob once it is stable in every supported Node release (it was added as experimental in 22.5).

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

/** Converts a POSIX glob into an anchored regular expression. Paths are matched with `/` separators. */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  let braceDepth = 0;
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === '*') {
      if (glob[index + 1] === '*') {
        const atStart = index === 0 || glob[index - 1] === '/';
        const atEnd = index + 2 === glob.length || glob[index + 2] === '/';
        if (atStart && glob[index + 2] === '/') {
          source += '(?:.*/)?'; // `**/` matches zero or more directories
          index += 2;
        } else if (atEnd && index > 0 && glob[index - 1] === '/') {
          source = source.slice(0, -1) + '(?:/.*)?'; // trailing `/**` also matches the directory itself
          index += 1;
        } else {
          source += '.*';
          index += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '{') {
      braceDepth += 1;
      source += '(?:';
    } else if (char === '}' && braceDepth > 0) {
      braceDepth -= 1;
      source += ')';
    } else if (char === ',' && braceDepth > 0) {
      source += '|';
    } else if (char === '[') {
      const close = glob.indexOf(']', index + 1);
      if (close === -1) {
        source += '\\[';
      } else {
        const body = glob
          .slice(index + 1, close)
          .replace(/^!/, '^')
          .replace(/\\/g, '\\\\');
        source += `[${body}]`;
        index = close;
      }
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`);
}

/** Returns a predicate that is `true` when a root-relative POSIX path matches any of `globs`. */
export function createGlobMatcher(globs: readonly string[]): (relativePath: string) => boolean {
  const patterns = globs.map((glob) =>
    globToRegExp(glob.replaceAll('\\', '/').replace(/^\.\//, '')),
  );
  return (relativePath) => patterns.some((pattern) => pattern.test(relativePath));
}
