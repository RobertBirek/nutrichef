import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import base from '../playwright.config.mjs';

const projectNames=new Set(['chromium-mobile','webkit-mobile','chromium-tablet','chromium-desktop']);
const absolute=path=>fileURLToPath(new URL(path,import.meta.url));
export default defineConfig({
  ...base,
  testDir:absolute('../e2e'),
  testMatch:'scrollport.spec.mjs',
  reporter:[[absolute('../reporters/sanitized.mjs')]],
  projects:base.projects.filter(project=>projectNames.has(project.name)).map(project=>({
    ...project,testMatch:'scrollport.spec.mjs',grep:undefined
  }))
});
