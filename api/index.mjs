import 'reflect-metadata';
import { createApp } from '../apps/api/dist/app.factory.js';

let expressAppPromise = null;

async function getExpressApp() {
  if (!expressAppPromise) {
    expressAppPromise = (async () => {
      const seedDemo = process.env.SEED_DEMO !== 'false';
      const app = await createApp({ seedDemo });
      await app.init();
      return app.getHttpAdapter().getInstance();
    })().catch((err) => {
      expressAppPromise = null;
      throw err;
    });
  }
  return expressAppPromise;
}

export default async function handler(req, res) {
  const expressApp = await getExpressApp();
  return new Promise((resolve, reject) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    expressApp(req, res, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}
