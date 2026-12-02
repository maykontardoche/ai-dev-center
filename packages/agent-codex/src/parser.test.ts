import type { AgentEvent } from '@adc/contracts';
import { describe, expect, it } from 'vitest';
import { CodexStreamParser } from './index';

describe('CodexStreamParser', () => {
  it('normaliza eventos JSONL do codex exec', () => {
    const events: AgentEvent[] = [];
    const p = new CodexStreamParser((e) => events.push(e), true);
    p.onLine(JSON.stringify({ type: 'thread.started', thread_id: 't1' }));
    p.onLine(JSON.stringify({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'npm test' } }));
    p.onLine(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'npm test', exit_code: 0 } }));
    p.onLine(JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'file_change', changes: [{ path: 'src/a.ts', kind: 'update' }] } }));
    p.onLine(JSON.stringify({ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: '{"summary":"ok","steps":[]}' } }));
    p.onLine(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10 } }));
    const r = p.finish(0);
    expect(r.isError).toBe(false);
    expect(r.structured).toEqual({ summary: 'ok', steps: [] });
    expect(p.files).toEqual(['src/a.ts']);
    expect(events.map((e) => e.kind)).toEqual(['status', 'command', 'command', 'tool', 'message', 'result']);
  });

  it('registra falha de turno', () => {
    const p = new CodexStreamParser(() => undefined);
    p.onLine(JSON.stringify({ type: 'turn.failed', error: { message: 'limite atingido' } }));
    const r = p.finish(1);
    expect(r.isError).toBe(true);
    expect(r.errorMessage).toBe('limite atingido');
  });
});
