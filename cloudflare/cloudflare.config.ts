import {bindings, defineConfig} from 'cf/config';
import * as entrypoint from './worker.js' with {type:'cf-worker'};

export default defineConfig({
  worker: {
    name:'proof-atlas-studio',
    compatibilityDate:'2026-12-13',
    entrypoint,
    workersDev:true,
    previewUrls:false,
    assets:{htmlHandling:'none',runWorkerFirst:['/studio.html']},
    observability:{enabled:true,redactQueryString:true,traces:{enabled:true,headSamplingRate:0.01}},
    env:{
      ASSETS:bindings.assets(),
      DB:bindings.d1(process.env.ATLAS_DB_ID?{id:process.env.ATLAS_DB_ID}:{}),
      ...(process.env.ATLAS_D1_FILES==="1"?{}:{BUCKET:bindings.r2()}),
      AUTH_SECRET:bindings.secret(),
      ...(process.env.ATLAS_NO_MAIL==="1"?{}:{
        MAIL_FROM:bindings.secret(),
        RESEND_API_KEY:bindings.secret()
      })
    }
  }
});
