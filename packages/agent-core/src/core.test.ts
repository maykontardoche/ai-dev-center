import { describe, expect, it } from 'vitest';
import { compareVersions, extractJsonObject, isOutdated, parseVersion, which } from './index';

describe('versões', () => {
  it('extrai versões de saídas reais de CLIs', () => {
    expect(parseVersion('2.1.333 (Claude Code)')).toBe('2.1.333');
    expect(parseVersion('codex-cli 0.172.0')).toBe('0.172.0');
    expect(parseVersion('sem versão')).toBeNull();
  });

  it('compara versões', () => {
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(isOutdated('0.9.0', '1.0.0')).toBe(true);
    expect(isOutdated(null, '1.0.0')).toBe(false);
  });
});

describe('extração de JSON', () => {
  it('lê bloco cercado', () => {
    expect(extractJsonObject('Plano:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it('lê primeiro objeto balanceado com chaves em strings', () => {
    expect(extractJsonObject('texto {"s":"x } y","n":{"k":2}} fim')).toEqual({ s: 'x } y', n: { k: 2 } });
  });
  it('retorna null quando não há JSON', () => {
    expect(extractJsonObject('nada aqui')).toBeNull();
  });
});

describe('which', () => {
  it('rejeita nomes com caracteres de shell', () => {
    expect(which('node; rm -rf /')).toBeNull();
  });
  it('encontra o node', () => {
    expect(which('node')).not.toBeNull();
  });
});
