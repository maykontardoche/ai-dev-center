import type { AgentInstallationReport, AgentType } from '@adc/contracts';
import { isAgentUsable } from '@adc/contracts';
import { ClaudeCodeAdapter } from '@adc/agent-claude';
import { CodexAdapter } from '@adc/agent-codex';
import type { BaseCliAdapter } from '@adc/agent-core';
import { CopilotAdapter } from '@adc/agent-copilot';
import { CursorAdapter } from '@adc/agent-cursor';
import { GeminiAdapter } from '@adc/agent-gemini';

/** Registro dos adaptadores e cache da última detecção. */
export class AgentRegistry {
  readonly adapters: Record<AgentType, BaseCliAdapter> = {
    'claude-code': new ClaudeCodeAdapter(),
    codex: new CodexAdapter(),
    copilot: new CopilotAdapter(),
    gemini: new GeminiAdapter(),
    cursor: new CursorAdapter(),
  };
  private reports = new Map<AgentType, AgentInstallationReport>();
  private detecting: Promise<AgentInstallationReport[]> | null = null;
  lastDetectedAt: Date | null = null;

  get(type: AgentType): BaseCliAdapter {
    return this.adapters[type];
  }

  list(): AgentInstallationReport[] {
    return [...this.reports.values()].map((r) => ({ ...r, busy: this.adapters[r.agentType].activeRunCount() > 0 }));
  }

  report(type: AgentType): AgentInstallationReport | undefined {
    return this.reports.get(type);
  }

  isUsable(type: AgentType): boolean {
    const r = this.reports.get(type);
    return Boolean(r && isAgentUsable({ ...r, deviceOnline: true }));
  }

  detectAll(): Promise<AgentInstallationReport[]> {
    if (!this.detecting) {
      this.detecting = Promise.all(Object.values(this.adapters).map((a) => a.detectInstallation()))
        .then((reports) => {
          this.reports = new Map(reports.map((r) => [r.agentType, r]));
          this.lastDetectedAt = new Date();
          return this.list();
        })
        .finally(() => {
          this.detecting = null;
        });
    }
    return this.detecting;
  }

  async stopAll(reason: string): Promise<void> {
    await Promise.all(Object.values(this.adapters).map((a) => a.stopAll(reason)));
  }
}
