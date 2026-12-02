import type { AgentEvent } from '@adc/contracts';
import { describe, expect, it } from 'vitest';
import { ClaudeStreamParser } from './index';

describe('ClaudeStreamParser', () => {
  it('normaliza eventos de stream-json', () => {
    const events: AgentEvent[] = [];
    const p = new ClaudeStreamParser((e) => events.push(e));
    p.onLine(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x' }));
    p.onLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Analisando' }, { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } }));
    p.onLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'conteúdo de arquivo' }] } }));
    p.onLine(JSON.stringify({ type: 'result', subtype: 'success', result: 'Pronto', total_cost_usd: 0.12, is_error: false }));
    const r = p.finish(0);
    expect(r.finalText).toBe('Pronto');
    expect(r.costUsd).toBe(0.12);
    expect(r.isError).toBe(false);
    expect(events.map((e) => e.kind)).toEqual(['status', 'message', 'command', 'result']);
    expect(events.some((e) => e.text.includes('conteúdo de arquivo'))).toBe(false);
  });

  it('marca erro', () => {
    const p = new ClaudeStreamParser(() => undefined);
    p.onLine(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true }));
    expect(p.finish(1).isError).toBe(true);
  });
});
