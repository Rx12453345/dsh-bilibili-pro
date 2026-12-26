/**
 * Offline comment-section flows and compatibility with the video-info fallback.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fetchHotComments } from '../../lib/api.js'
import { createBilibiliTools } from '../../lib/tools.js'

const BVID = 'BV1xx411c7mD'

/** JSON response helper. */
function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** View response with the aid the comment tools use. */
function viewPayload() {
  return {
    code: 0,
    data: {
      bvid: BVID,
      aid: 42,
      cid: 123,
      title: '评论测试视频',
      desc: '简介',
      pic: 'https://i0.hdslb.com/bfs/archive/cover.jpg',
      duration: 300,
      pubdate: 1_700_000_000,
      owner: { mid: 1, name: 'UP', face: '' },
      stat: { view: 10, danmaku: 1, reply: 5, like: 2, coin: 0, favorite: 0, share: 0 },
      pages: [],
    },
  }
}

/** Top-level comments used by the stubs. */
function topReplies() {
  return [
    { rpid: 101, mid: 11, member: { uname: '甲' }, like: 20, rcount: 2, content: { message: '第一条有效评论' }, ctime: 100 },
    { rpid: 102, mid: 12, member: { uname: '乙' }, like: 1, rcount: 0, content: { message: '赞太少' }, ctime: 200 },
    { rpid: 103, mid: 13, member: { uname: '丙' }, like: 10, rcount: 0, content: { message: '第二条有效评论' }, ctime: 150 },
    { rpid: 104, mid: 14, member: { uname: '丁' }, like: 5, rcount: 1, content: { message: '第三条有效评论' }, ctime: 300 },
    { rpid: 105, mid: 15, member: { uname: '戊' }, like: 8, rcount: 0, content: { message: '短' }, ctime: 400 },
  ]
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

test('bilibili_comments filters, sorts, nests replies and writes Markdown', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/v2/reply/reply')) {
      requests.push(href)
      const parsed = new URL(href)
      const root = parsed.searchParams.get('root')
      const children =
        root === '101'
          ? [
              { rpid: 201, mid: 21, member: { uname: '子甲一' }, like: 2, content: { message: '子评论一' }, ctime: 110 },
              { rpid: 202, mid: 22, member: { uname: '子甲二' }, like: 1, content: { message: '子评论二' }, ctime: 120 },
            ]
          : [{ rpid: 204, mid: 24, member: { uname: '子丁' }, like: 0, content: { message: '子评论四' }, ctime: 310 }]
      return jsonResponse({ code: 0, data: { page: { count: children.length }, replies: children } })
    }
    if (href.startsWith('https://api.bilibili.com/x/v2/reply')) {
      requests.push(href)
      return jsonResponse({ code: 0, data: { page: { count: 25 }, replies: topReplies() } })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }

  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await commentsTool.execute(
      { url: BVID, sort: 'hot', min_likes: 3, min_length: 3, limit: 3, replies: 2, out: 'comments/out.md' },
      exec,
    )
    const topRequest = new URL(requests.find((href) => href.includes('sort=')))
    assert.equal(topRequest.searchParams.get('oid'), '42')
    assert.equal(topRequest.searchParams.get('sort'), '2')
    assert.equal(topRequest.searchParams.get('pn'), '1')
    assert.equal(topRequest.searchParams.get('ps'), '20')
    assert.equal(result.returned, 3)
    assert.equal(result.matched, 3)
    assert.equal(result.scanned, 5)
    assert.equal(result.total, 25)
    assert.equal(result.truncated, false)
    assert.equal(result.has_more, true)
    assert.deepEqual(result.comments.map((comment) => comment.author), ['甲', '丙', '丁'])
    assert.equal(result.comments[0].replies.length, 2)
    assert.equal(result.comments[0].replies[0].author, '子甲一')
    assert.equal(result.comments[1].replies.length, 0)
    assert.equal(result.comments[2].replies.length, 1)
    assert.ok(result.markdown.includes('热门'))
    assert.ok(result.markdown.includes('子评论一'))
    assert.ok(result.markdown.includes('第三条有效评论'))
    assert.equal(result.file, resolve(tmp, 'comments', 'out.md'))
    assert.ok(existsSync(result.file))
    assert.equal(readFileSync(result.file, 'utf8'), `${result.markdown}\n`)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_comments requests newest ordering and leaves replies unset by default', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/v2/reply')) {
      requests.push(href)
      return jsonResponse({ code: 0, data: { page: { count: 25 }, replies: topReplies() } })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await commentsTool.execute({ url: BVID, page: 2, sort: 'time', limit: 5 }, exec)
    const topRequest = new URL(requests[0])
    assert.equal(topRequest.searchParams.get('sort'), '0')
    assert.equal(topRequest.searchParams.get('pn'), '2')
    assert.equal(result.comments[0].id, '105')
    assert.equal(result.comments.at(-1).id, '101')
    assert.equal(result.comments[0].replies, undefined)
    assert.equal(result.has_more, false)
    assert.ok(result.markdown.includes('最新'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_comments validates input before any network request', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  let fetches = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    fetches++
    throw new Error('network should not run for invalid input')
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(commentsTool.execute({ url: BVID, sort: 'best' }, exec), /unknown comment sort/)
    await assert.rejects(commentsTool.execute({ url: BVID, replies: 'two' }, exec), /replies must be an integer/)
    await assert.rejects(commentsTool.execute({}, exec), /url must be a non-empty string/)
    assert.equal(fetches, 0)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_comments surfaces API errors without leaking the cookie', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) {
      return jsonResponse({ code: -412, message: 'risk control' })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    await assert.rejects(commentsTool.execute({ url: BVID }, exec), (error) => {
      assert.match(error.message, /code -412/)
      assert.equal(error.message.includes('test-sessdata'), false)
      return true
    })
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('fetchHotComments keeps the video-info fallback shape', async () => {
  const originalFetch = globalThis.fetch
  let requestUrl
  globalThis.fetch = async (url) => {
    requestUrl = String(url)
    return jsonResponse({
      code: 0,
      data: {
        page: { count: 1 },
        replies: [
          {
            rpid: 301,
            member: { uname: '课代表' },
            like: 12,
            rcount: 7,
            content: { message: '长'.repeat(220) },
            ctime: 500,
          },
        ],
      },
    })
  }
  try {
    const result = await fetchHotComments({ aid: 42 })
    const parsed = new URL(requestUrl)
    assert.equal(parsed.searchParams.get('sort'), '2')
    assert.equal(parsed.searchParams.get('pn'), '1')
    assert.equal(parsed.searchParams.get('ps'), '20')
    assert.deepEqual(result.thresholds, { minLength: 200, minLikes: 3 })
    assert.equal(result.scanned, 1)
    assert.deepEqual(Object.keys(result.comments[0]).sort(), ['author', 'ctime', 'likes', 'replies', 'text'])
    assert.equal(result.comments[0].replies, 7)
  } finally {
    globalThis.fetch = originalFetch
  }
})
