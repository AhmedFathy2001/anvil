-- The embedded stream page (lib/liveLayer/channels): the YouTube live video a streamer pastes for a stream,
-- its 11-character id only. YouTube's API needs app verification, so the streamer names the video.
ALTER TABLE "replay_streams" ADD COLUMN IF NOT EXISTS "youtube_video_id" text;
