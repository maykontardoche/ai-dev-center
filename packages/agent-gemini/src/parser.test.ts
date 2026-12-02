import type { AgentEvent } from '@adc/contracts';
import { describe, expect, it } from 'vitest';
import { GeminiStreamParser } from './index';

describe('GeminiStreamParser', () => {
  it('junta deltas da resposta e normaliza ferramentas', () => {
    const events: AgentEvent[] = [];
    const p = new GeminiStreamParser((e) => events.push(e));
    for (const l of [
      '{"type":"init","session_id":"s","model":"gemini-2.5-pro"}',
      '{"type":"message","role":"user","content":"oi"}',
      '{"type":"tool_use","tool_name":"read_file","tool_id":"t1","parameters":{"file_path":"src/a.ts"}}',
      '{"type":"tool_result","tool_id":"t1","status":"success","output":"conteudo privado"}',
      '{"type":"message","role":"assistant","content":"Pron","delta":true}',
      '{"type":"message","role":"assistant","content":"to.","delta":true}',
      '{"type":"result","status":"success","stats":{"total_tokens":10}}',
    ])
      p.onLine(l);
    expect(p.finish(0)).toMatchObject({ finalText: 'Pronto.', isError: false });
    expect(events.map((e) => e.kind)).toEqual(['status', 'tool', 'message', 'result']);
    expect(JSON.stringify(events)).not.toContain('conteudo privado');
  });
});
