'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const thumbnail = require('./news-thumbnail');

test('RSS thumbnail extraction finds media tags and embedded image tags, while ignoring video enclosures', () => {
  assert.equal(
    thumbnail.extractFeedImage('<media:content url="https://cdn.example/movie.mp4" type="video/mp4" medium="video"/><enclosure url="https://cdn.example/video.mp4" type="video/mp4"/><media:thumbnail url="https://cdn.example/thumb.jpg?x=1&amp;y=2"/>'),
    'https://cdn.example/thumb.jpg?x=1&y=2',
  );
  assert.equal(
    thumbnail.extractFeedImage('<description><![CDATA[<p>news</p><img data-src="https://cdn.example/story.webp">]]></description>'),
    'https://cdn.example/story.webp',
  );
  assert.equal(
    thumbnail.extractFeedImage('<content:encoded>&lt;img src=&#39;https://cdn.example/content.png&#39;&gt;</content:encoded>'),
    'https://cdn.example/content.png',
  );
  assert.equal(thumbnail.extractFeedImage('<media:content url="https://cdn.example/movie.mp4" type="video/mp4" medium="video"/><enclosure url="https://cdn.example/video.mp4" type="video/mp4"/>'), '');
});

test('RSS thumbnails reject non-HTTP schemes and credential-bearing URLs', () => {
  assert.equal(thumbnail.normalizeImageUrl('javascript:alert(1)'), '');
  assert.equal(thumbnail.normalizeImageUrl('https://user:pass@cdn.example/image.jpg'), '');
});
