// Mantenha igual à cópia em web/app.js (prévia do painel).
const YOUTUBE_URL =
  /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])(\S*)$/i;

const START_TIME = /[?&#](?:t|start)=(\d+)s?(?![\w-])/i;

export function shortenSongUrl(url: string): string {
  const trimmed = url.trim();
  const match = YOUTUBE_URL.exec(trimmed);
  if (!match) return trimmed;

  const [, videoId, rest = ''] = match;
  const start = START_TIME.exec(rest);
  return `https://youtu.be/${videoId}${start ? `?t=${start[1]}` : ''}`;
}
