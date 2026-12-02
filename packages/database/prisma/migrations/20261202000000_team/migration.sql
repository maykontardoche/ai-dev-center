-- Equipe configurável (IA + modelo + função) e escopo de arquivos por tarefa
ALTER TABLE "Mission" ADD COLUMN "team" JSONB;
ALTER TABLE "Mission" ADD COLUMN "orchestratorModel" TEXT;
ALTER TABLE "Task" ADD COLUMN "memberId" TEXT;
ALTER TABLE "Task" ADD COLUMN "model" TEXT;
ALTER TABLE "Task" ADD COLUMN "role" TEXT;
ALTER TABLE "Task" ADD COLUMN "scope" TEXT[] DEFAULT ARRAY[]::TEXT[];
