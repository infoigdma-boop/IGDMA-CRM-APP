import { useCallback, useEffect, useState } from 'react';

const QUERY_EVENT = 'iclient:querychange';

function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function splitHashParts(hash?: string): { pathPart: string; queryPart: string } {
  const raw = (hash ?? (typeof window !== 'undefined' ? window.location.hash : '')).replace(/^#/, '');
  const qIdx = raw.indexOf('?');
  if (qIdx === -1) {
    return { pathPart: raw.trim(), queryPart: '' };
  }
  return {
    pathPart: raw.slice(0, qIdx).trim(),
    queryPart: raw.slice(qIdx + 1),
  };
}

export function getCurrentRouteParts(): { pathPart: string; queryPart: string } {
  if (typeof window === 'undefined') return { pathPart: '', queryPart: '' };
  if (isFileProtocol()) {
    return splitHashParts(window.location.hash);
  }
  // If an older hash route link (e.g. /#/feed?post=123) is open before migration, read from it seamlessly
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    return splitHashParts(hash);
  }
  return {
    pathPart: window.location.pathname || '/',
    queryPart: (window.location.search || '').replace(/^\?/, ''),
  };
}

export function getHashQueryParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  if (isFileProtocol()) {
    return new URLSearchParams(splitHashParts(window.location.hash).queryPart);
  }
  const params = new URLSearchParams(window.location.search || '');
  // Include any legacy hash query params if still present
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    const legacy = new URLSearchParams(splitHashParts(hash).queryPart);
    legacy.forEach((v, k) => {
      if (!params.has(k)) params.set(k, v);
    });
  }
  return params;
}

export function getHashQueryParam(key: string): string | null {
  return getHashQueryParams().get(key);
}

export function serializeHashWithQuery(pathPart: string, params: URLSearchParams): string {
  const cleanPath = pathPart.replace(/^\/+/, '');
  const qs = params.toString();
  if (isFileProtocol()) {
    return `#/${cleanPath}${qs ? `?${qs}` : ''}`;
  }
  return `/${cleanPath}${qs ? `?${qs}` : ''}`;
}

export function navigateToRealUrl(
  targetPath: string,
  options: { replace?: boolean } = {},
): void {
  if (typeof window === 'undefined') return;
  if (isFileProtocol()) {
    const clean = targetPath.startsWith('#')
      ? targetPath
      : `#/${targetPath.replace(/^\/+/, '')}`;
    if (window.location.hash !== clean) {
      if (options.replace) {
        window.history.replaceState(null, '', clean);
      } else {
        window.history.pushState(null, '', clean);
      }
      window.dispatchEvent(new CustomEvent(QUERY_EVENT));
    }
    return;
  }

  const normalized = targetPath.startsWith('/') ? targetPath : `/${targetPath.replace(/^#?\/*/, '')}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === normalized && !window.location.hash.startsWith('#/')) {
    return;
  }
  if (options.replace) {
    window.history.replaceState(null, '', normalized);
  } else {
    window.history.pushState(null, '', normalized);
  }
  window.dispatchEvent(new CustomEvent(QUERY_EVENT));
}

/**
 * Updates one or more query parameters on the real URL (`/tab/sub?k=v`).
 * Empty/null/undefined values delete the parameter cleanly.
 */
export function updateHashQuery(
  updates: Record<string, string | null | undefined>,
  options: { push?: boolean } = {},
): void {
  if (typeof window === 'undefined') return;
  const { pathPart, queryPart } = getCurrentRouteParts();
  const params = new URLSearchParams(queryPart);

  let changed = false;
  for (const [key, rawVal] of Object.entries(updates)) {
    const prevVal = params.get(key);
    const nextVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();
    if (!nextVal) {
      if (prevVal !== null) {
        params.delete(key);
        changed = true;
      }
    } else if (prevVal !== nextVal) {
      params.set(key, nextVal);
      changed = true;
    }
  }

  if (!changed) return;

  const basePath = pathPart.replace(/^\/+/, '') || 'feed';
  const nextUrl = serializeHashWithQuery(basePath, params);
  if (options.push) {
    window.history.pushState(null, '', nextUrl);
  } else {
    window.history.replaceState(null, '', nextUrl);
  }
  window.dispatchEvent(new CustomEvent(QUERY_EVENT));
}

/**
 * Reactive React hook binding a UI state value directly to a real URL query parameter.
 * Defaults (e.g. 'All' or '') are omitted from the URL to keep links clean.
 */
export function useUrlQueryState<T extends string = string>(
  key: string,
  defaultValue: string,
  options: { omitDefault?: boolean; push?: boolean } = {},
): [T, (nextValue: T, callOpts?: { push?: boolean }) => void] {
  const { omitDefault = true, push = false } = options;

  const readCurrent = useCallback((): T => {
    const v = getHashQueryParam(key);
    return (v !== null && v !== '' ? v : defaultValue) as T;
  }, [key, defaultValue]);

  const [value, setValue] = useState<T>(readCurrent);

  useEffect(() => {
    const sync = () => {
      const next = readCurrent();
      setValue((prev) => (prev === next ? prev : next));
    };
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    window.addEventListener(QUERY_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
      window.removeEventListener(QUERY_EVENT, sync);
    };
  }, [readCurrent]);

  const updateValue = useCallback(
    (nextValue: T, callOpts?: { push?: boolean }) => {
      const normalized = nextValue;
      setValue(normalized);
      const shouldOmit = omitDefault && normalized === defaultValue;
      updateHashQuery(
        { [key]: shouldOmit ? null : normalized },
        { push: callOpts?.push ?? push },
      );
    },
    [key, defaultValue, omitDefault, push],
  );

  return [value, updateValue];
}
