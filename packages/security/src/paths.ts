import * as fs from 'node:fs';
import * as path from 'node:path';

export class PathPolicyError extends Error {
  constructor(
    message: string,
    public readonly code: 'INVALID_PATH' | 'OUTSIDE_ROOTS' | 'NOT_FOUND' | 'FORBIDDEN_LOCATION',
  ) {
    super(message);
    this.name = 'PathPolicyError';
  }
}

const isWindows = process.platform === 'win32';

function normalizeForCompare(p: string): string {
  const n = path.resolve(p);
  return isWindows ? n.toLowerCase() : n;
}

/** true se `child` é igual a `parent` ou está dentro dele (após normalização). */
export function isPathInside(child: string, parent: string): boolean {
  const c = normalizeForCompare(child);
  const p = normalizeForCompare(parent);
  if (c === p) return true;
  const rel = path.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function realpathOrThrow(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    throw new PathPolicyError(`Caminho não encontrado: ${p}`, 'NOT_FOUND');
  }
}

/** Rejeita formas de caminho perigosas antes de qualquer resolução. */
export function assertSafePathSyntax(candidate: string): void {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 1024) {
    throw new PathPolicyError('Caminho vazio ou longo demais', 'INVALID_PATH');
  }
  if (candidate.includes('\0')) throw new PathPolicyError('Caminho contém byte nulo', 'INVALID_PATH');
  if (/^\\\\[?.]\\/.test(candidate)) {
    throw new PathPolicyError('Caminhos de dispositivo (\\\\?\\ ou \\\\.\\) não são permitidos', 'INVALID_PATH');
  }
  if (isWindows && /^\\\\/.test(candidate)) {
    throw new PathPolicyError('Caminhos de rede UNC não são permitidos', 'INVALID_PATH');
  }
  if (isWindows && /:[^\\/]*:/.test(candidate.slice(2))) {
    throw new PathPolicyError('Alternate Data Streams não são permitidos', 'INVALID_PATH');
  }
}

/**
 * Resolve `candidate` (absoluto ou relativo a `base`) seguindo symlinks/junctions
 * e garante que o destino real esteja dentro de algum diretório autorizado.
 * Protege contra `..`, symlinks e junctions que escapam da raiz.
 */
export function resolveWithinRoots(candidate: string, roots: string[], base?: string): string {
  assertSafePathSyntax(candidate);
  if (roots.length === 0) throw new PathPolicyError('Nenhum diretório autorizado configurado', 'OUTSIDE_ROOTS');
  const absolute = path.isAbsolute(candidate) ? candidate : path.resolve(base ?? roots[0], candidate);
  const real = realpathOrThrow(absolute);
  const realRoots = roots.map((r) => realpathOrThrow(r));
  if (!realRoots.some((root) => isPathInside(real, root))) {
    throw new PathPolicyError('Caminho fora dos diretórios autorizados', 'OUTSIDE_ROOTS');
  }
  return real;
}

/** Diretórios que nunca podem ser autorizados como raiz de projeto. */
export function assertAuthorizableRoot(dir: string): string {
  assertSafePathSyntax(dir);
  const real = realpathOrThrow(dir);
  const stat = fs.statSync(real);
  if (!stat.isDirectory()) throw new PathPolicyError('O caminho não é um diretório', 'INVALID_PATH');

  const parsed = path.parse(real);
  if (normalizeForCompare(real) === normalizeForCompare(parsed.root)) {
    throw new PathPolicyError('Não é permitido autorizar a raiz de um disco', 'FORBIDDEN_LOCATION');
  }
  const home = process.env.USERPROFILE || process.env.HOME;
  if (home && normalizeForCompare(real) === normalizeForCompare(home)) {
    throw new PathPolicyError('Não é permitido autorizar a pasta pessoal inteira; escolha a pasta do projeto', 'FORBIDDEN_LOCATION');
  }
  const forbidden = [
    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramData,
    home && path.join(home, '.ssh'),
    home && path.join(home, '.aws'),
    home && path.join(home, '.claude'),
    home && path.join(home, '.codex'),
    home && path.join(home, '.cursor'),
    home && path.join(home, 'AppData'),
    '/etc',
    '/usr',
    '/bin',
    '/System',
  ].filter((p): p is string => Boolean(p));
  for (const f of forbidden) {
    if (fs.existsSync(f) && isPathInside(real, f)) {
      throw new PathPolicyError(`Local protegido não pode ser autorizado: ${f}`, 'FORBIDDEN_LOCATION');
    }
  }
  return real;
}
