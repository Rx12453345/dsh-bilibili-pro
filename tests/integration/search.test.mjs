/**
 * Offline site-search flow: the nav request supplies WBI keys, then the signed
 * search endpoint returns one highlighted video.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createBilibiliTools } from '../../lib/tools.js'

/** JSON response helper. */
function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Build the real tools against a temporary workspace and cookie file. */
function makeTools(tmp) {
  return createBilibiliTools({
    defaults: {
      sessdata: 'test-sessdata',
      cookieFile: join(tmp, 'cookies.json'),
      timeoutMs: 2000,
    },
    resolvePath: async (target) => (isAbsolute(target) ? target : resolve(tmp, target)),
  })
}

test('fetchVideoSearch reads WBI keys from Bilibili\'s signed-out nav response', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) {
      return jsonResponse({
        code: -101,
        message: '账号未登录',
        data: {
          isLogin: false,
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
          },
        },
      })
    }
    if (href.startsWith('https://api.bilibili.com/x/web-interface/wbi/search/type')) {
      return jsonResponse({
        code: 0,
        data: {
          numResults: 1,
          numPages: 1,
          result: [
            {
              bvid: 'BV1xx411c7mD',
              title: '未登录搜索测试',
              author: 'UP',
              duration: '04:02',
              play: 12,
              pubdate: 1_700_000_000,
            },
          ],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    // A query string gives this test a fresh module instance and an empty WBI cache.
    const fresh = await import(`../../lib/api.js?signed-out=${Date.now()}`)
    const result = await fresh.fetchVideoSearch({ query: '无登录搜索', page: 1, order: 'totalrank' })
    assert.equal(result.results.length, 1)
    assert.equal(result.results[0].title, '未登录搜索测试')
    assert.equal(result.results[0].duration, 242)
    assert.equal(result.results[0].duration_text, '04:02')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('bilibili_search calls the WBI search endpoint and normalizes results', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-search-'))
  const originalFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url) => {
    const href = String(url)
    requests.push(href)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) {
      return jsonResponse({
        code: 0,
        data: {
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
          },
        },
      })
    }
    if (href.startsWith('https://api.bilibili.com/x/web-interface/wbi/search/type')) {
      return jsonResponse({
        code: 0,
        data: {
          numResults: 45,
          numPages: 3,
          result: [
            {
              bvid: 'BV1xx411c7mD',
              aid: 42,
              title: '<em class="keyword">测试</em> &amp; 搜索',
              author: '<em>UP</em>主',
              mid: 9,
              arcurl: 'https://www.bilibili.com/video/BV1xx411c7mD',
              duration: '03:21',
              play: '1.2万',
              video_review: 5,
              favorites: 6,
              pubdate: 1_700_000_000,
              description: '<em>简介</em> &amp; 说明',
              pic: 'https://i0.hdslb.com/cover.jpg',
            },
            { type: 'non-video', title: 'should be skipped' },
          ],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const searchTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_search')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await searchTool.execute({ query: '测试 搜索', page: 2, order: 'pubdate' }, exec)
    const searchRequest = new URL(requests.find((href) => href.includes('/wbi/search/type')))
    assert.equal(searchRequest.searchParams.get('search_type'), 'video')
    assert.equal(searchRequest.searchParams.get('keyword'), '测试 搜索')
    assert.equal(searchRequest.searchParams.get('page'), '2')
    assert.equal(searchRequest.searchParams.get('order'), 'pubdate')
    assert.equal(searchRequest.searchParams.get('highlight'), '1')
    assert.ok(searchRequest.searchParams.get('w_rid'))
    assert.ok(searchRequest.searchParams.get('wts'))
    assert.equal(result.returned, 1)
    assert.equal(result.total, 45)
    assert.equal(result.pages, 3)
    assert.equal(result.has_more, true)
    assert.equal(result.results[0].title, '测试 & 搜索')
    assert.equal(result.results[0].duration, 201)
    assert.equal(result.results[0].play, 12_000)
    assert.equal(result.results[0].url, 'https://www.bilibili.com/video/BV1xx411c7mD')
    assert.ok(result.markdown.includes('测试 & 搜索'))
    assert.ok(result.markdown.includes('03:21'))
    assert.ok(result.markdown.includes('UP主'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_search reports an empty result page', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-search-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) {
      return jsonResponse({
        code: 0,
        data: {
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
          },
        },
      })
    }
    if (href.startsWith('https://api.bilibili.com/x/web-interface/wbi/search/type')) {
      return jsonResponse({ code: 0, data: { numResults: 0, numPages: 0, result: null } })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const searchTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_search')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await searchTool.execute({ query: '没有结果' }, exec)
    assert.equal(result.returned, 0)
    assert.equal(result.total, 0)
    assert.equal(result.has_more, false)
    assert.ok(result.markdown.includes('没有找到相关视频'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_search reports a code-0 risk-control challenge instead of no results', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-search-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) {
      return jsonResponse({
        code: 0,
        data: {
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
          },
        },
      })
    }
    if (href.startsWith('https://api.bilibili.com/x/web-interface/wbi/search/type')) {
      return jsonResponse({ code: 0, message: 'OK', ttl: 1, data: { v_voucher: 'voucher-token' } })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const searchTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_search')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(
      searchTool.execute({ query: 'DeepSeek Harness' }, exec),
      /risk-control challenge instead of results/,
    )
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_search validates query and order before any network request', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-search-'))
  let fetches = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    fetches++
    throw new Error('network should not run for invalid input')
  }
  try {
    const searchTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_search')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(searchTool.execute({ query: '   ' }, exec), /query must be a non-empty string/)
    await assert.rejects(searchTool.execute({ query: '测试', order: 'hot' }, exec), /unknown search order/)
    await assert.rejects(searchTool.execute({ query: '长'.repeat(201) }, exec), /at most 200 characters/)
    assert.equal(fetches, 0)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_search propagates caller cancellation', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-search-'))
  const originalFetch = globalThis.fetch
  const controller = new AbortController()
  controller.abort()
  globalThis.fetch = async () => {
    throw new DOMException('aborted', 'AbortError')
  }
  try {
    const searchTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_search')
    const exec = { signal: controller.signal, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(searchTool.execute({ query: '测试' }, exec), (error) => error.name === 'AbortError')
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})
