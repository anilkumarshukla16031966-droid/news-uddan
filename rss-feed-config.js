'use strict';

// Public RSS feeds used for the external-news wire. Hindi Google News feeds remain
// in place for category coverage; these publisher feeds replace the three TOI feeds
// that were returning HTTP 403 in the live service.
const FEEDS = Object.freeze([
  { url: 'https://news.google.com/rss?hl=hi-IN&gl=IN&ceid=IN:hi', category: 'top', source: 'Google News' },
  { url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=hi&gl=IN&ceid=IN:hi', category: 'desh', source: 'Google News' },
  { url: 'https://feeds.feedburner.com/ndtvkhabar-latest', category: 'desh', source: 'NDTV India' },
  { url: 'https://feeds.bbci.co.uk/hindi/rss.xml', category: 'desh', source: 'BBC Hindi' },
  { url: 'https://www.aajtak.in/rssfeeds/?id=home', category: 'desh', source: 'Aaj Tak' },
  { url: 'https://www.amarujala.com/rss/breaking-news.xml', category: 'desh', source: 'Amar Ujala' },
  { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=hi&gl=IN&ceid=IN:hi', category: 'duniya', source: 'Google News' },
  { url: 'https://news.google.com/rss/search?q=lucknow%20OR%20%E0%A4%B2%E0%A4%96%E0%A4%A8%E0%A4%8A&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },
  { url: 'https://news.google.com/rss/search?q=%E0%A4%89%E0%A4%A4%E0%A5%8D%E0%A4%A4%E0%A4%B0%20%E0%A4%AA%E0%A5%8D%E0%A4%B0%E0%A4%A6%E0%A5%87%E0%A4%B6&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },
  { url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=hi&gl=IN&ceid=IN:hi', category: 'business', source: 'Google News' },
  { url: 'https://www.thehindubusinessline.com/feeder/default.rss', category: 'business', source: 'The Hindu BusinessLine' },
  { url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=hi&gl=IN&ceid=IN:hi', category: 'khel', source: 'Google News' },
  { url: 'https://sportstar.thehindu.com/feeder/default.rss', category: 'khel', source: 'Sportstar' },
  { url: 'https://feeds.bbci.co.uk/hindi/sport/rss.xml', category: 'khel', source: 'BBC Hindi' },
  { url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=hi&gl=IN&ceid=IN:hi', category: 'manoranjan', source: 'Google News' },
  { url: 'https://www.thehindu.com/entertainment/feeder/default.rss', category: 'manoranjan', source: 'The Hindu' },
  { url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=hi&gl=IN&ceid=IN:hi', category: 'tech', source: 'Google News' },
]);

module.exports = { FEEDS };
