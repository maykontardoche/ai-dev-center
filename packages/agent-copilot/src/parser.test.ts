import type { AgentEvent } from '@adc/contracts';
import { describe, expect, it } from 'vitest';
import { CopilotStreamParser } from './index';

// Linhas reais (resumidas) de `copilot -p … --output-format json` 1.0.112.
const LINES = [
  '{"type":"session.start","data":{"sessionId":"x","copilotVersion":"1.0.112"},"id":"1"}',
  '{"type":"session.mcp_server_status_changed","data":{"serverName":"a","status":"pending"},"ephemeral":true}',
  '{"type":"session.auto_mode_resolved","data":{"chosenModel":"mai-code-2-flash"}}',
  '{"type":"assistant.message","data":{"content":"","toolRequests":[{"name":"view"}]}}',
  '{"type":"tool.execution_start","data":{"toolName":"view","arguments":{"path":"C:\\\\p\\\\hello.txt"}}}',
  '{"type":"tool.execution_complete","data":{"success":true,"result":{"content":"segredo do arquivo"}}}',
  '{"type":"assistant.message","data":{"content":"42","phase":"final_answer"}}',
  '{"type":"result","exitCode":0,"usage":{"premiumRequests":1}}',
];

describe('CopilotStreamParser', () => {
  it('normaliza eventos e não vaza conteúdo de ferramentas', () => {
    const events: AgentEvent[] = [];
    const p = new CopilotStreamParser((e) => events.push(e));
    for (const l of LINES) p.onLine(l);
    const r = p.finish(0);
    expect(r).toMatchObject({ finalText: '42', isError: false });
    expect(events.map((e) => e.kind)).toEqual(['status', 'status', 'tool', 'message', 'result']);
    expect(events[1].text).toContain('mai-code-2-flash');
    expect(JSON.stringify(events)).not.toContain('segredo do arquivo');
  });

  it('marca erro quando o resultado sai com código diferente de zero', () => {
    const p = new CopilotStreamParser(() => undefined);
    p.onLine('{"type":"result","exitCode":1,"usage":{}}');
    expect(p.finish(1).isError).toBe(true);
  });
});
