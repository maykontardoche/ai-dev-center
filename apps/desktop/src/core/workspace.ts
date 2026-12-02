import * as fs from 'node:fs';
import * as path from 'node:path';
import { PROJECT_NAME_RE, type ProjectTemplate, type WorkspaceListing } from '@adc/contracts';
import { execCapture } from '@adc/agent-core';
import { assertAuthorizableRoot, isPathInside } from '@adc/security';
import type { LocalProject, WorkspaceRoot } from './store';

const IGNORED = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information']);

/** Lista as subpastas das raízes autorizadas (só nomes — nada de conteúdo). */
export function listWorkspace(roots: WorkspaceRoot[], projects: LocalProject[], home: string): WorkspaceListing {
  return {
    roots: roots
      .filter((r) => fs.existsSync(r.path))
      .map((r) => {
        let entries: WorkspaceListing['roots'][number]['entries'] = [];
        try {
          entries = fs
            .readdirSync(r.path, { withFileTypes: true })
            .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORED.has(e.name) && PROJECT_NAME_RE.test(e.name))
            .slice(0, 300)
            .map((e) => {
              const full = path.join(r.path, e.name);
              return {
                name: e.name,
                isGitRepo: fs.existsSync(path.join(full, '.git')),
                authorized: projects.some((p) => p.path.toLowerCase() === full.toLowerCase()),
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
        } catch {
          /* raiz inacessível */
        }
        return { id: r.id, name: path.basename(r.path), pathDisplay: r.path.replace(home, '~'), entries };
      }),
  };
}

/** Resolve "raiz + nome" garantindo que o resultado continua dentro da raiz. */
export function resolveInRoot(root: WorkspaceRoot, name: string): string {
  if (!PROJECT_NAME_RE.test(name) || name === '.' || name === '..') throw new Error('Nome de pasta inválido.');
  const realRoot = assertAuthorizableRoot(root.path);
  const target = path.join(realRoot, name);
  if (!isPathInside(target, realRoot) || path.dirname(target) !== realRoot) throw new Error('Pasta fora da raiz autorizada.');
  return target;
}

const TEMPLATES: Record<ProjectTemplate, (name: string, description: string) => Record<string, string>> = {
  empty: (name, description) => ({
    'README.md': `# ${name}\n\n${description || 'Projeto criado pelo AI Dev Center.'}\n`,
    '.gitignore': '.env\n*.log\n',
  }),
  node: (name, description) => ({
    'README.md': `# ${name}\n\n${description || 'Projeto Node.js criado pelo AI Dev Center.'}\n\n## Comandos\n\n- \`npm test\` — executa os testes\n- \`npm start\` — executa o app\n`,
    'package.json': JSON.stringify({ name: name.toLowerCase(), version: '0.1.0', private: true, type: 'module', scripts: { start: 'node src/index.js', test: 'node --test' } }, null, 2) + '\n',
    'src/index.js': "export function hello(name = 'mundo') {\n  return `Olá, ${name}!`;\n}\n\nif (import.meta.url === `file://${process.argv[1]}`) console.log(hello());\n",
    'test/index.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { hello } from '../src/index.js';\n\ntest('hello', () => {\n  assert.equal(hello('NEXUS'), 'Olá, NEXUS!');\n});\n",
    '.gitignore': 'node_modules/\n.env\ndist/\n*.log\n',
  }),
  python: (name, description) => ({
    'README.md': `# ${name}\n\n${description || 'Projeto Python criado pelo AI Dev Center.'}\n\n## Testes\n\n\`python -m pytest\`\n`,
    'pyproject.toml': `[project]\nname = "${name.toLowerCase()}"\nversion = "0.1.0"\nrequires-python = ">=3.10"\n`,
    'app/__init__.py': '',
    'app/main.py': 'def hello(name: str = "mundo") -> str:\n    return f"Olá, {name}!"\n\n\nif __name__ == "__main__":\n    print(hello())\n',
    'tests/test_main.py': 'from app.main import hello\n\n\ndef test_hello():\n    assert hello("NEXUS") == "Olá, NEXUS!"\n',
    '.gitignore': '__pycache__/\n.venv/\n.env\n*.pyc\n',
  }),
  web: (name, description) => ({
    'README.md': `# ${name}\n\n${description || 'Site estático criado pelo AI Dev Center.'}\n\nAbra \`index.html\` no navegador.\n`,
    'index.html': `<!doctype html>\n<html lang="pt-BR">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${name}</title>\n  <link rel="stylesheet" href="styles.css" />\n</head>\n<body>\n  <main>\n    <h1>${name}</h1>\n    <p>${description || 'Comece descrevendo uma missão no NEXUS.'}</p>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
    'styles.css': 'body { font-family: system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: #0b0d14; color: #e7eaf2; }\n',
    'app.js': "console.log('Pronto!');\n",
    '.gitignore': '.env\n*.log\n',
  }),
};

export async function scaffoldProject(target: string, template: ProjectTemplate, description: string, gitInit: boolean): Promise<void> {
  if (fs.existsSync(target)) throw new Error('Já existe uma pasta com esse nome. Use "Importar pasta existente".');
  fs.mkdirSync(target, { recursive: false });
  for (const [rel, content] of Object.entries(TEMPLATES[template](path.basename(target), description))) {
    const file = path.join(target, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }
  if (!gitInit) return;
  const git = (args: string[]) => execCapture('git', ['-C', target, ...args], { timeoutMs: 30_000 });
  const init = await git(['init', '-b', 'main']);
  if (init.code !== 0) await git(['init']);
  await git(['add', '-A']);
  const hasIdentity = (await git(['config', 'user.email'])).stdout.trim().length > 0;
  const identity = hasIdentity ? [] : ['-c', 'user.name=AI Dev Center', '-c', 'user.email=nexus@aidevcenter.local'];
  await execCapture('git', ['-C', target, ...identity, 'commit', '-m', 'chore: projeto criado pelo AI Dev Center'], { timeoutMs: 30_000 });
}
