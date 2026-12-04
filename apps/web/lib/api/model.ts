import {
  TTS_MODEL_CATALOG,
  type TtsCatalogModel,
} from '@/lib/tts/model-catalog';

export function getDefaultFormat(model: TtsCatalogModel): 'wav' | 'mp3' {
  return TTS_MODEL_CATALOG[model].supportedFormats[0];
}

export function isFormatSupported(
  model: TtsCatalogModel,
  format: string,
): boolean {
  return (
    TTS_MODEL_CATALOG[model].supportedFormats as readonly string[]
  ).includes(format);
}

export function getModelCatalogResponse() {
  return Object.values(TTS_MODEL_CATALOG).map((model) => ({
    id: model.id,
    max_input_length: model.maxInputLength,
    name: model.name,
    supported_formats: [...model.supportedFormats],
  }));
}
