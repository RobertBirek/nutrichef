import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import base from '../playwright.config.mjs';
import matrix from '../acceptance/scrollport-retest.json' with { type: 'json' };

const spec='scrollport-retest.spec.mjs';
export default defineConfig({...base,testDir:fileURLToPath(new URL('../e2e',import.meta.url)),testMatch:spec,
  reporter:[[fileURLToPath(new URL('../reporters/sanitized.mjs',import.meta.url))]],
  projects:base.projects.filter(p=>matrix[p.name]).map(p=>({...p,testMatch:spec,grep:new RegExp('(?:'+matrix[p.name].join('|')+')$')}))
});
