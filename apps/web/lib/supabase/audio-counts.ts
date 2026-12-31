import type { ReportingClient } from './reporting-client.mts';

type AudioOptions =
  Database['public']['Functions']['get_monthly_audio']['Args'];

async function readMonthlyAudio(
  supabase: ReportingClient,
  options: AudioOptions,
) {
  const { data, error } = await supabase.rpc('get_monthly_audio', options, {
    get: true,
  });
  if (error) throw error;

  return data;
}

export async function getExternalAudioCount(
  supabase: ReportingClient,
  before: Date,
) {
  const rows = await readMonthlyAudio(supabase, {
    p_before: before.toISOString().slice(0, 10),
    p_include_internal: false,
    p_counts_only: true,
  });
  return rows.reduce((total, row) => total + row.files, 0);
}

export async function getAudioCounts(
  supabase: ReportingClient,
  options: Omit<AudioOptions, 'p_counts_only'>,
) {
  const data = await readMonthlyAudio(supabase, options);
  const monthly = new Map(
    data.map((row) => [row.audio_month.slice(0, 7), row]),
  );
  let totalAudioFiles = 0;
  let totalClonedAudioFiles = 0;
  let totalCharactersGenerated = 0;
  let totalDurationSeconds = 0;
  let longestTextCharacters = 0;
  let filesWithDuration = 0;
  let filesWithTextLength = 0;
  for (const row of data) {
    totalAudioFiles += row.files;
    totalClonedAudioFiles += row.clones;
    totalCharactersGenerated += row.characters;
    totalDurationSeconds += row.duration_seconds;
    longestTextCharacters = Math.max(longestTextCharacters, row.longest_text);
    filesWithDuration += row.duration_count;
    filesWithTextLength += row.character_count;
  }

  return {
    monthly,
    totals: {
      audioCoverage: 'lower bound',
      averageTextLength: filesWithTextLength
        ? Math.round(totalCharactersGenerated / filesWithTextLength)
        : 0,
      filesWithDuration,
      filesWithTextLength,
      longestTextCharacters,
      totalAudioFiles,
      totalCharactersGenerated,
      totalClonedAudioFiles,
      totalDurationSeconds,
    },
  };
}
