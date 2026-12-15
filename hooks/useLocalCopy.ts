import { useEffect, useState } from 'react';
import { getLocalCopy, getLocalCopyVersion, onLocalCopyChange, loadLocalCopy, LocalCopy } from '../lib/localCopy';

/** A cópia local dos dados (ou null se o aparelho ainda não baixou). Atualiza quando a cópia muda. */
export function useLocalCopy(): { copy: LocalCopy | null; version: number } {
  const [, setTick] = useState(0);
  useEffect(() => {
    loadLocalCopy();
    return onLocalCopyChange(() => setTick((t) => t + 1));
  }, []);
  return { copy: getLocalCopy(), version: getLocalCopyVersion() };
}
