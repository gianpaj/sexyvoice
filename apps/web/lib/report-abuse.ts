export const ABUSE_REPORT_EMAIL = 'info@sexyvoice.ai';

export const ABUSE_REPORT_CATEGORIES = [
  'impersonation',
  'unauthorizedCloning',
  'fraud',
  'other',
] as const;

export const ABUSE_REPORT_LIMITS = {
  descriptionMin: 20,
  descriptionMax: 4000,
  email: 254,
  evidence: 500,
};
