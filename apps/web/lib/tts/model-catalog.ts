export const TTS_MODEL_CATALOG = {
  gpro: {
    dbModelIds: ['gpro'],
    id: 'gpro',
    maxInputLength: 1000,
    name: 'GPro (Gemini 2.5)',
    provider: 'gemini',
    supportedFormats: ['wav'] as const,
  },
  gpro31: {
    dbModelIds: ['gpro31'],
    id: 'gpro31',
    maxInputLength: 1000,
    name: 'Gemini 3.1 Flash TTS',
    provider: 'gemini',
    supportedFormats: ['wav'] as const,
  },
  gpro38: {
    dbModelIds: ['gpro38'],
    id: 'gpro38',
    maxInputLength: 1000,
    name: 'Gemini 3.8 Flash TTS',
    provider: 'gemini',
    supportedFormats: ['wav'] as const,
  },
  orpheus: {
    dbModelIds: [
      'gianpaj/cog-orpheus-3b-0.1-ft:666dc0c400952f2c18f0a46233dca2053ebef622754769878cd5497e20714650',
      'lucataco/orpheus-3b-0.1-ft:79f2a473e6a9720716a473d9b2f2951437dbf91dc02ccb7079fb3d89b881207f',
    ],
    id: 'orpheus',
    maxInputLength: 500,
    name: 'Orpheus (Replicate)',
    provider: 'replicate',
    supportedFormats: ['mp3'] as const,
  },
  xai: {
    dbModelIds: ['xai'],
    id: 'xai',
    maxInputLength: 1000,
    name: 'Grok (xAI)',
    provider: 'grok',
    supportedFormats: ['mp3', 'wav'] as const,
  },
} as const;

export type TtsCatalogModel = keyof typeof TTS_MODEL_CATALOG;

const DB_MODEL_TO_CATALOG_ID = new Map<string, TtsCatalogModel>(
  Object.values(TTS_MODEL_CATALOG).flatMap(({ dbModelIds, id }) =>
    dbModelIds.map((dbModel) => [dbModel, id] as const),
  ),
);

export function resolveTtsCatalogModel(
  model: string,
): TtsCatalogModel | undefined {
  return DB_MODEL_TO_CATALOG_ID.get(model);
}

export function resolveDbModelIds(model: TtsCatalogModel): string[] {
  return [...TTS_MODEL_CATALOG[model].dbModelIds];
}
