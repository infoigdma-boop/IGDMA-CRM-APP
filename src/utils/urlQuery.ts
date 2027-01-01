import { useCallback, useEffect, useState } from 'react';

const QUERY_EVENT = 'iclient:querychange';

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

export function getHashQueryParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  const { queryPart } = splitHashParts(window.location.hash);
  return new URLSearchParams(queryPart);
}

export function getHashQueryParam(key: string): string | null {
  return getHashQueryParams().get(key);
}

export function serializeHashWithQuery(pathPart: string, params: URLSearchParams): string {
  const cleanPath = pathPart.replace(/^\/+/, '');
  const qs = params.toString();
  return `#/${cleanPath}${qs ? `?${qs}` : ''}`;
}

/**
 * Updates one or more URL query parameters inside the current hash route (`#/tab/sub?k=v`).
 * Empty/null/undefined values delete the parameter cleanly.
 */
export function updateHashQuery(
  updates: Record<string, string | null | undefined>,
  options: { push?: boolean } = {},
): void {
  if (typeof window === 'undefined') return;
  const { pathPart, queryPart } = splitHashParts(window.location.hash);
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

  const basePath = pathPart || 'feed';
  const nextHash = serializeHashWithQuery(basePath, params);
  if (options.push) {
    window.history.pushState(null, '', nextHash);
  } else {
    window.history.replaceState(null, '', nextHash);
  }
  window.dispatchEvent(new CustomEvent(QUERY_EVENT));
}

/**
 * Reactive React hook binding a UI state value directly to a URL hash query key.
 * Defaults (e.g. 'All' or '') are omitted from the URL to keep links concise unless stored.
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
    window.addEventListener('hashchange', sync);
    window.addEventListener(QUERY_EVENT, sync);
    return () => {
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
