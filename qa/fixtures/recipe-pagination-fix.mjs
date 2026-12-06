import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import base from '../playwright.config.mjs';
import matrix from '../acceptance/recipe-pagination-fix.json' with { type: 'json' };

const plan=matrix[process.env.QA_PF_MODE];
if(!plan)throw new Error('QA_BAD_PF_MODE');
const spec=process.env.QA_PF_MODE==='F04'?'layout.spec.mjs':'recipe-pagination-fix.spec.mjs';
const path=value=>fileURLToPath(new URL(value,import.meta.url));
export default defineConfig({...base,testDir:path('../e2e'),testMatch:spec,
  reporter:[[path('../reporters/sanitized.mjs')]],
  projects:base.projects.filter(p=>plan[p.name]).map(p=>({...p,testMatch:spec,grep:new RegExp('(?:'+plan[p.name].join('|')+')$')}))
});
