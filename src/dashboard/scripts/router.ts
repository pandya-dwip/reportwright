/** Hash-based routing (`#/tests?status=failed`), which works when opened through `file://`. */

export interface Route {
  readonly path: readonly string[];
  readonly query: URLSearchParams;
}

export type QueryValues = Readonly<Record<string, string | number | undefined>>;

export function currentRoute(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const separator = raw.indexOf('?');
  const pathPart = separator === -1 ? raw : raw.slice(0, separator);
  const queryPart = separator === -1 ? '' : raw.slice(separator + 1);
  const path = pathPart
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  return { path, query: new URLSearchParams(queryPart) };
}

export function hrefFor(path: readonly string[], query: QueryValues = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  }
  const search = params.toString();
  return `#/${path.map(encodeURIComponent).join('/')}${search.length > 0 ? `?${search}` : ''}`;
}

/** Updates the address without re-rendering (keeps input focus while filtering). */
export function replaceQuery(path: readonly string[], query: QueryValues): void {
  try {
    history.replaceState(null, '', hrefFor(path, query));
  } catch {
    // Some browsers restrict history updates on file:// pages; filtering still works without it.
  }
}
