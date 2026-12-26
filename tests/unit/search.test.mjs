/**
 * Pure search-result normalization tests.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeHtmlEntities,
  formatDurationText,
  normalizeSearchItem,
  parseDurationSeconds,
  stripSearchHtml,
  toCount,
} from '../../lib/search.js'

test('stripSearchHtml removes highlight tags and decodes entities', () => {
  assert.equal(
    stripSearchHtml('<em class="keyword">TypeScript</em> &amp; AI &#39;2026&#39;'),
    "TypeScript & AI '2026'",
  )
  assert.equal(stripSearchHtml('<b>一</b><span>二</span> &lt;三&gt;'), '一二 <三>')
  assert.equal(decodeHtmlEntities('&quot;x&quot; &amp; &#x4e2d;'), '"x" & 中')
  assert.equal(stripSearchHtml('  a \n  b  '), 'a b')
})

test('parseDurationSeconds handles digits, mm:ss, h:mm:ss and rejects bad values', () => {
  assert.equal(parseDurationSeconds(90), 90)
  assert.equal(parseDurationSeconds('59'), 59)
  assert.equal(parseDurationSeconds('12:34'), 754)
  assert.equal(parseDurationSeconds('1:02:03'), 3723)
  assert.equal(parseDurationSeconds(''), null)
  assert.equal(parseDurationSeconds('12:60'), null)
  assert.equal(parseDurationSeconds('1:2:3:4'), null)
  assert.equal(parseDurationSeconds('abc'), null)
  assert.equal(parseDurationSeconds(-1), null)
  assert.equal(formatDurationText(754), '12:34')
  assert.equal(formatDurationText(3723), '1:02:03')
  assert.equal(formatDurationText(null), '')
})

test('toCount handles numbers, digit strings and Chinese units', () => {
  assert.equal(toCount(42), 42)
  assert.equal(toCount('3,456'), 3456)
  assert.equal(toCount('1.2万'), 12_000)
  assert.equal(toCount('2.5亿'), 250_000_000)
  assert.equal(toCount('N/A'), 0)
  assert.equal(toCount(undefined), 0)
})

test('normalizeSearchItem strips markup and normalizes duration and counters', () => {
  const item = normalizeSearchItem({
    bvid: 'BV1xx411c7mD',
    aid: '42',
    title: '<em class="keyword">测试</em> &amp; 搜索',
    author: '<em>UP</em>主',
    mid: 9,
    duration: '03:21',
    url: 'ignored',
    arcurl: 'http://www.bilibili.com/video/av42',
    play: '1.2万',
    video_review: '1,234',
    favorites: 6,
    pubdate: 1_700_000_000,
    description: '<em>简介</em> &amp; 说明',
    pic: '//i0.hdslb.com/cover.jpg',
  })
  assert.equal(item.bvid, 'BV1xx411c7mD')
  assert.equal(item.aid, 42)
  assert.equal(item.title, '测试 & 搜索')
  assert.equal(item.author, 'UP主')
  assert.equal(item.duration, 201)
  assert.equal(item.duration_text, '03:21')
  assert.equal(item.url, 'https://www.bilibili.com/video/BV1xx411c7mD')
  assert.equal(item.play, 12_000)
  assert.equal(item.danmaku, 1234)
  assert.equal(item.favorites, 6)
  assert.equal(item.description, '简介 & 说明')
  assert.equal(item.cover, 'https://i0.hdslb.com/cover.jpg')
  assert.equal(normalizeSearchItem({ title: 'no BV id' }), null)
})
