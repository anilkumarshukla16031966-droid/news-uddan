'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getTag } = require('./rss-xml');

test('RSS parser reads CDATA headlines, descriptions, and namespace-qualified dates', () => {
  const xml = [
    '<item>',
    '<title><![CDATA[लखनऊ में नया खेल मैदान शुरू]]></title>',
    '<description><![CDATA[नगर निगम ने नया खेल मैदान जनता के लिए खोला।]]></description>',
    '<dc:date>2026-12-31T10:30:00+05:30</dc:date>',
    '</item>',
  ].join('');
  assert.equal(getTag(xml, 'title'), '<![CDATA[लखनऊ में नया खेल मैदान शुरू]]>');
  assert.equal(getTag(xml, 'description'), '<![CDATA[नगर निगम ने नया खेल मैदान जनता के लिए खोला।]]>');
  assert.equal(getTag(xml, 'dc:date'), '2026-12-31T10:30:00+05:30');
  assert.equal(getTag(xml, 'pubDate'), '');
});

test('RSS XML tag matching is case-insensitive and safely handles dynamic tag names', () => {
  assert.equal(getTag('<ITEM><TITLE>Example</TITLE></ITEM>', 'title'), 'Example');
  assert.equal(getTag('<root><a.b>escaped tag</a.b></root>', 'a.b'), 'escaped tag');
});
