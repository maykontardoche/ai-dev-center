-- Modo orquestrador: uma IA comanda a missão em rodadas e delega aos demais agentes.
ALTER TABLE "Mission" ADD COLUMN "orchestratorAgent" TEXT;
ALTER TABLE "Mission" ADD COLUMN "workerAgents" TEXT[];
ALTER TABLE "Mission" ADD COLUMN "round" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Mission" ADD COLUMN "maxRounds" INTEGER NOT NULL DEFAULT 6;
