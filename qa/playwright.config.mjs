import { defineConfig } from '@playwright/test';
const devices=[
  ['chromium-mobile','chromium',390,844,3,true],
  ['webkit-mobile','webkit',390,844,3,true],
  ['chromium-tablet','chromium',768,1024,2,true],
  ['chromium-desktop','chromium',1440,900,1,false],
  ['webkit-desktop','webkit',1440,900,1,false],
  ['firefox-desktop','firefox',1440,900,1,false]
];
export default defineConfig({
  testDir:'./e2e',testMatch:'foundation.spec.mjs',workers:1,fullyParallel:false,retries:0,
  repeatEach:1,forbidOnly:true,timeout:30000,globalTimeout:1200000,expect:{timeout:8000},
  reporter:[['./reporters/sanitized.mjs']],
  outputDir:process.env.QA_OUTPUT_DIR||'./test-results',
  use:{headless:true,locale:'pl-PL',timezoneId:'Europe/Warsaw',colorScheme:'light',
    serviceWorkers:'block',trace:'off',video:'off',screenshot:'off',acceptDownloads:false},
  projects:devices.map(([name,browserName,width,height,deviceScaleFactor,mobile])=>({
    name,use:{browserName,viewport:{width,height},screen:{width,height},deviceScaleFactor,
      hasTouch:mobile,...(browserName==='firefox'?{}:{isMobile:mobile})}
  }))
});
