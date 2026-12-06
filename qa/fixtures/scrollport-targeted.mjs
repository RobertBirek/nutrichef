import { defineConfig } from '@playwright/test';
import base from './scrollport.mjs';
import matrix from '../acceptance/scrollport-targeted.json' with { type: 'json' };

const plan=matrix[process.env.QA_SP_VARIANT];
if(!plan)throw new Error('QA_BAD_VARIANT');
export default defineConfig({
  ...base,
  testMatch:'scrollport-targeted.spec.mjs',
  projects:base.projects.filter(project=>plan[project.name]).map(project=>({
    ...project,testMatch:'scrollport-targeted.spec.mjs',grep:new RegExp('(?:'+plan[project.name].join('|')+')$')
  }))
});
