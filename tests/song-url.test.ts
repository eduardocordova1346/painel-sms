import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortenSongUrl } from '../src/domain/song-url.js';

const short = 'https://youtu.be/dFcaOKeGqU8';

test('encurta os formatos de link de vídeo do YouTube', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dFcaOKeGqU8',
    'http://youtube.com/watch?v=dFcaOKeGqU8',
    'https://m.youtube.com/watch?v=dFcaOKeGqU8&feature=share',
    'https://www.youtube.com/watch?list=PL123&v=dFcaOKeGqU8&index=2',
    'https://www.youtube.com/shorts/dFcaOKeGqU8',
    'https://www.youtube.com/embed/dFcaOKeGqU8',
    'https://www.youtube.com/live/dFcaOKeGqU8?si=abc',
    'https://youtu.be/dFcaOKeGqU8?si=rastreio',
    '  https://youtu.be/dFcaOKeGqU8  ',
  ]) {
    assert.equal(shortenSongUrl(url), short, url);
  }
});

test('mantém o momento de início do vídeo', () => {
  assert.equal(shortenSongUrl('https://www.youtube.com/watch?v=dFcaOKeGqU8&t=90s'), `${short}?t=90`);
  assert.equal(shortenSongUrl('https://youtu.be/dFcaOKeGqU8?si=x&t=42'), `${short}?t=42`);
  assert.equal(shortenSongUrl('https://www.youtube.com/embed/dFcaOKeGqU8?start=15'), `${short}?t=15`);
});

test('não mexe em links que não são de vídeo do YouTube', () => {
  for (const url of [
    'https://open.spotify.com/track/abc',
    'https://music.youtube.com/watch?v=dFcaOKeGqU8',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/@canal',
    'https://www.youtube.com/watch?v=curto',
    'https://exemplo.com/?u=https://youtu.be/dFcaOKeGqU8',
  ]) {
    assert.equal(shortenSongUrl(url), url, url);
  }
});
