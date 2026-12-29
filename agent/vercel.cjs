'use strict';

const { createRequestHandler, stockAccountConfig } = require('./server.cjs');

const publicOrigins = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
  .filter(Boolean).map((host) => `https://${host}`);

module.exports = createRequestHandler({
  apiKey: process.env.GROQ_API_KEY?.trim(),
  publicOrigin: process.env.STOKSIAP_PUBLIC_ORIGIN,
  publicOrigins,
  account: stockAccountConfig()
});
