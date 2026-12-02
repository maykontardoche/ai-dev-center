// Seed idempotente: cria a política organizacional padrão.
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const DEFAULT_POLICY = {
  allowedAgents: ['claude-code', 'codex', 'copilot', 'gemini', 'cursor'],
  knownAgents: ['claude-code', 'codex', 'copilot', 'gemini', 'cursor'],
  allowAutonomousMode: false,
  defaultMode: 'HYBRID',
  maxTaskDurationMinutes: 45,
  maxParallelTasksPerDevice: 4,
  maxTaskAttempts: 2,
  allowRemoteTerminal: true,
  auditRetentionDays: 365,
  requireApprovalForCritical: true,
};

async function main() {
  await prisma.orgPolicy.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default', data: DEFAULT_POLICY },
  });
  console.log('✔ Política organizacional padrão garantida.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
