/** Extrai a primeira versão semântica de um texto (ex.: "codex-cli 0.172.0" → "0.172.0"). */
export function parseVersion(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?/.exec(text);
  return m ? m[0] : null;
}

/** Compara versões semânticas simples. Retorna -1, 0 ou 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isOutdated(version: string | null, minimum: string | null): boolean {
  if (!version || !minimum) return false;
  return compareVersions(version, minimum) < 0;
}
