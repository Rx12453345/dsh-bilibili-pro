/**
 * Offline flows for cover download and paginated series listings.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createBilibiliTools } from '../../lib/tools.js'

const BVID = 'BV1xx411c7mD'

/** JSON response helper. */
function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Build the real tools against a temporary workspace. */
function makeTools(tmp) {
  return createBilibiliTools({
    defaults: {
      sessdata: 'test-sessdata',
      outDir: 'custom-out',
      timeoutMs: 2000,
    },
    resolvePath: async (target) => (isAbsolute(target) ? target : resolve(tmp, target)),
  })
}

/** The view payload the cover tool reads. */
function viewPayload() {
  return {
    code: 0,
    data: {
      bvid: BVID,
      aid: 42,
      cid: 123,
      title: '封面测试视频',
      desc: '简介',
      pic: 'https://i0.hdslb.com/bfs/archive/cover.jpg',
      duration: 300,
      pubdate: 1_700_000_000,
      owner: { mid: 1, name: 'UP', face: '' },
      stat: { view: 10, danmaku: 1, reply: 0, like: 2, coin: 0, favorite: 0, share: 0 },
      pages: [],
    },
  }
}

test('bilibili_cover downloads once and saves a local image', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-cover-'))
  const originalFetch = globalThis.fetch
  let imageFetches = 0
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href === 'https://i0.hdslb.com/bfs/archive/cover.jpg') {
      imageFetches++
      return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg; charset=binary' },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }

  try {
    const cover = makeTools(tmp).find((tool) => tool.name === 'bilibili_cover')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const first = await cover.execute({ url: BVID }, exec)
    const defaultPath = resolve(tmp, 'custom-out', BVID, 'cover.jpg')
    assert.equal(first.path, defaultPath)
    assert.equal(first.bytes, 4)
    assert.equal(first.contentType, 'image/jpeg')
    assert.equal(first.bvid, BVID)
    assert.equal(first.title, '封面测试视频')
    assert.equal(first.coverUrl, 'https://i0.hdslb.com/bfs/archive/cover.jpg')
    assert.ok(existsSync(defaultPath))
    assert.ok(first.markdown.includes(defaultPath))
    assert.equal(imageFetches, 1)

    const second = await cover.execute({ url: BVID, out: 'report/cover.jpg' }, exec)
    assert.equal(second.path, resolve(tmp, 'report', 'cover.jpg'))
    assert.ok(existsSync(second.path))
    assert.equal(imageFetches, 2)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_cover validates input before any network request', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-cover-'))
  let fetches = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    fetches++
    throw new Error('network should not run for invalid input')
  }
  try {
    const cover = makeTools(tmp).find((tool) => tool.name === 'bilibili_cover')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(cover.execute({ url: BVID, out: '' }, exec), /out must be a non-empty string/)
    assert.equal(fetches, 0)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_cover rejects a non-image cover response', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-cover-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href === 'https://i0.hdslb.com/bfs/archive/cover.jpg') {
      return new Response('<html>not an image</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const cover = makeTools(tmp).find((tool) => tool.name === 'bilibili_cover')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(cover.execute({ url: BVID }, exec), /did not return an image/)
    assert.equal(existsSync(resolve(tmp, 'custom-out', BVID, 'cover.jpg')), false)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_series fetches uploads across pages and reports limits', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-series-'))
  const originalFetch = globalThis.fetch
  let totalUploads = 120
  const spaceCalls = []
  let collectionCalls = []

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
    if (href.startsWith('https://api.bilibili.com/x/space/wbi/arc/search')) {
      const parsed = new URL(href)
      const page = Number(parsed.searchParams.get('pn'))
      const size = Number(parsed.searchParams.get('ps'))
      spaceCalls.push({ page, size })
      const start = (page - 1) * size
      const count = Math.max(0, Math.min(size, totalUploads - start))
      return jsonResponse({
        code: 0,
        data: {
          page: { count: totalUploads },
          list: {
            vlist: Array.from({ length: count }, (_, index) => ({
              bvid: `BV1${String(start + index).padStart(9, '0')}`,
              aid: start + index,
              title: `投稿 ${start + index}`,
              length: '12:34',
              created: 1_700_000_000,
            })),
          },
        },
      })
    }
    if (href.startsWith('https://api.bilibili.com/x/polymer/web-space/seasons_archives_list')) {
      const parsed = new URL(href)
      const page = Number(parsed.searchParams.get('page_num'))
      const size = Number(parsed.searchParams.get('page_size'))
      collectionCalls.push({ page, size })
      const total = 75
      const start = (page - 1) * size
      const count = Math.max(0, Math.min(size, total - start))
      return jsonResponse({
        code: 0,
        data: {
          page: { total },
          archives: Array.from({ length: count }, (_, index) => ({
            bvid: `BV1${String(1000 + start + index).padStart(9, '0')}`,
            aid: 1000 + start + index,
            title: `合集视频 ${start + index}`,
            duration: '03:21',
          })),
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }

  try {
    const tools = makeTools(tmp)
    const series = tools.find((tool) => tool.name === 'bilibili_series')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }

    const capped = await series.execute({ url: '4242', kind: 'uploads', limit: 100 }, exec)
    assert.deepEqual(spaceCalls, [{ page: 1, size: 50 }, { page: 2, size: 50 }])
    assert.equal(capped.returned, 100)
    assert.equal(capped.total, 120)
    assert.equal(capped.truncated, true)
    assert.equal(capped.videos.length, 100)
    assert.ok(capped.markdown.includes('返回 100 / 共 120 条'))
    assert.ok(capped.markdown.includes('12 分 34 秒'))

    spaceCalls.length = 0
    const defaulted = await series.execute({ url: '4242', kind: 'uploads' }, exec)
    assert.deepEqual(spaceCalls, [{ page: 1, size: 30 }])
    assert.equal(defaulted.returned, 30)
    assert.equal(defaulted.truncated, true)

    spaceCalls.length = 0
    totalUploads = 60
    const complete = await series.execute({ url: '4242', kind: 'uploads', limit: 100 }, exec)
    assert.deepEqual(spaceCalls, [{ page: 1, size: 50 }, { page: 2, size: 50 }])
    assert.equal(complete.returned, 60)
    assert.equal(complete.total, 60)
    assert.equal(complete.truncated, false)

    const videos = await series.execute(
      { url: '4242', kind: 'videos', collection_id: '777', collection_kind: 'season', limit: 45 },
      exec,
    )
    assert.deepEqual(collectionCalls, [{ page: 1, size: 30 }, { page: 2, size: 30 }])
    assert.equal(videos.returned, 45)
    assert.equal(videos.total, 75)
    assert.equal(videos.truncated, true)
    assert.ok(videos.markdown.includes('3 分 21 秒'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_series validates kind before network work', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-series-'))
  let fetches = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    fetches++
    throw new Error('network should not run for invalid input')
  }
  try {
    const series = makeTools(tmp).find((tool) => tool.name === 'bilibili_series')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(series.execute({ url: '4242', kind: 'all' }, exec), /unknown series kind/)
    await assert.rejects(
      series.execute({ url: '4242', kind: 'videos', collection_id: '7', collection_kind: 'playlist' }, exec),
      /unknown collection_kind/,
    )
    assert.equal(fetches, 0)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})
