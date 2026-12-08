import { Axiom } from '@axiomhq/js';

export const axiom = new Axiom({
  token: process.env.AXIOM_TOKEN ?? '',
});

/** Axiom dataset for the web app's own events. */
export const AXIOM_DATASET = 'vercel';
