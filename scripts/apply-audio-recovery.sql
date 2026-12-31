-- Owner only. Run after reviewing preview-audio-recovery.sql and confirming
-- the hard-delete job is paused. The function records completion atomically.
select maintenance.recover_audio_history() as newly_recovered_files;
