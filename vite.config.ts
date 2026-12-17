import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import reportMistakeHandler from './api/report-mistake';
import learnedRulesHandler from './api/learned-rules';

interface LocalGrammarFilePayload {
  id: string;
  name: string;
  relativePath: string;
  kind: 'md' | 'pdf';
  mimeType: 'text/markdown' | 'application/pdf';
  origin: 'folder';
  sizeBytes: number;
  updatedAt: string;
  textContent?: string;
  base64Data?: string;
}

function scanGrammarSourcesDir(rootDir: string): LocalGrammarFilePayload[] {
  const baseDir = path.resolve(rootDir, 'grammar-sources');
  if (!fs.existsSync(baseDir)) return [];

  const results: LocalGrammarFilePayload[] = [];

  const walk = (currentDir: string) => {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const lower = entry.name.toLowerCase();
      if (lower === 'readme.md') continue;

      const isMd = lower.endsWith('.md');
      const isPdf = lower.endsWith('.pdf');
      if (!isMd && !isPdf) continue;

      const stat = fs.statSync(fullPath);
      const relativePath = path.relative(baseDir, fullPath).replace(/\\/g, '/');

      if (isMd) {
        const textContent = fs.readFileSync(fullPath, 'utf-8');
        results.push({
          id: `folder::${relativePath}`,
          name: entry.name,
          relativePath,
          kind: 'md',
          mimeType: 'text/markdown',
          origin: 'folder',
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
          textContent,
        });
      } else if (isPdf) {
        const base64Data = fs.readFileSync(fullPath).toString('base64');
        results.push({
          id: `folder::${relativePath}`,
          name: entry.name,
          relativePath,
          kind: 'pdf',
          mimeType: 'application/pdf',
          origin: 'folder',
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
          base64Data,
        });
      }
    }
  };

  walk(baseDir);

  // Put pt_pt_canon.md first, then sort alphabetically so personal grammar notes appear neatly
  results.sort((a, b) => {
    if (a.name.toLowerCase() === 'pt_pt_canon.md') return -1;
    if (b.name.toLowerCase() === 'pt_pt_canon.md') return 1;
    return a.relativePath.localeCompare(b.relativePath);
  });

  return results;
}

function grammarSourcesPlugin(): Plugin {
  let projectRoot = process.cwd();

  const handleRequest = (
    req: { url?: string },
    res: {
      statusCode: number;
      setHeader: (name: string, value: string) => void;
      end: (chunk: string) => void;
    },
    next: () => void
  ) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/api/grammar-sources') {
      next();
      return;
    }

    try {
      const files = scanGrammarSourcesDir(projectRoot);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ files }));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          files: [],
          error: err instanceof Error ? err.message : 'Failed to scan /grammar-sources/',
        })
      );
    }
  };

  return {
    name: 'pt-pt-grammar-sources',
    configResolved(config) {
      projectRoot = config.root;
    },
    configureServer(server) {
      server.middlewares.use(handleRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleRequest);
    },
    generateBundle() {
      const files = scanGrammarSourcesDir(projectRoot);
      this.emitFile({
        type: 'asset',
        fileName: 'grammar-sources-manifest.json',
        source: JSON.stringify({ files }),
      });
    },
  };
}

function reportMistakeApiPlugin(envVars: Record<string, string>): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const pathname = (req.url || '').split('?')[0];
      if (pathname !== '/api/report-mistake' && pathname !== '/api/learned-rules') {
        next();
        return;
      }
      // Hydrate process.env with local .env keys on the Node dev/preview server only
      for (const [k, v] of Object.entries(envVars)) {
        if (process.env[k] === undefined) {
          process.env[k] = v;
        }
      }
      if (pathname === '/api/learned-rules') {
        void learnedRulesHandler(req, res);
        return;
      }
      void reportMistakeHandler(req, res);
    });
  };

  return {
    name: 'pt-pt-report-mistake-api',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig(({ mode }) => {
  const envVars = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), grammarSourcesPlugin(), reportMistakeApiPlugin(envVars)],
    cacheDir: path.join(os.tmpdir(), 'pt-pt-trainer-vite-cache'),
    server: {
      port: 5173,
      open: false,
    },
  };
});
