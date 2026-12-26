/**
 * Offline comment-section flows: the current WBI-signed cursor endpoint,
 * risk-control handling, and compatibility with the video-info fallback.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fetchHotComments } from '../../lib/api.js'
import { createBilibiliTools } from '../../lib/tools.js'

const BVID = 'BV1xx411c7mD'
const MAIN_API = 'https://api.bilibili.com/x/v2/reply/wbi/main'
const CHILD_API = 'https://api.bilibili.com/x/v2/reply/reply'

/** JSON response helper. */
function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Signed-out nav response: Bilibili still hands out the WBI key images. */
function navPayload() {
  return {
    code: -101,
    message: '账号未登录',
    data: {
      isLogin: false,
      wbi_img: {
        img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
        sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
      },
    },
  }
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

/** A comment long and liked enough for the video-info fallback digest. */
function digestReply() {
  return {
    rpid: 301,
    mid: 31,
    member: { uname: '课代表' },
    like: 12,
    rcount: 7,
    content: { message: '长'.repeat(220) },
    ctime: 500,
  }
}

/** Read the offset carried by one signed comment request. */
function requestOffset(request) {
  return JSON.parse(request.searchParams.get('pagination_str')).offset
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

test('bilibili_comments uses the WBI endpoint, follows cursors, filters, nests replies and writes Markdown', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  const mainRequests = []
  const childRequests = []
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      const request = new URL(href)
      mainRequests.push(request)
      const offset = requestOffset(request)
      if (offset === '') {
        return jsonResponse({
          code: 0,
          data: {
            cursor: { is_end: false, all_count: 25, pagination_reply: { next_offset: 'PAGE_TWO' } },
            replies: [
              { rpid: 999, member: { uname: '首页' }, like: 0, rcount: 0, content: { message: '首页评论' }, ctime: 1 },
            ],
          },
        })
      }
      if (offset === 'PAGE_TWO') {
        return jsonResponse({
          code: 0,
          data: {
            cursor: { is_end: false, all_count: 25, pagination_reply: { next_offset: 'PAGE_THREE' } },
            replies: topReplies(),
          },
        })
      }
      throw new Error(`unexpected cursor: ${offset}`)
    }
    if (href.startsWith(CHILD_API)) {
      childRequests.push(new URL(href))
      const root = new URL(href).searchParams.get('root')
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
      throw new Error(`legacy comment list endpoint must not be used: ${href}`)
    }
    throw new Error(`unexpected fetch: ${href}`)
  }

  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await commentsTool.execute(
      { url: BVID, page: 2, sort: 'hot', min_likes: 3, min_length: 3, limit: 3, replies: 2, out: 'comments/out.md' },
      exec,
    )

    // Page 2 is resolved by walking the first page's cursor; the hot mode is 3.
    assert.equal(mainRequests.length, 2)
    assert.equal(requestOffset(mainRequests[0]), '')
    assert.equal(requestOffset(mainRequests[1]), 'PAGE_TWO')
    for (const request of mainRequests) {
      assert.equal(request.searchParams.get('oid'), '42')
      assert.equal(request.searchParams.get('type'), '1')
      assert.equal(request.searchParams.get('mode'), '3')
      assert.ok(request.searchParams.get('w_rid'), 'comment requests must be WBI-signed')
      assert.ok(request.searchParams.get('wts'), 'comment requests must carry wts')
    }
    assert.equal(mainRequests.some((request) => request.searchParams.get('pn')), false, 'pn/ps belong to the old endpoint')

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
    assert.equal(childRequests.length, 2, 'only comments with children trigger child requests')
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

test('bilibili_comments uses mode 2 for newest, merges the pinned comment once and trusts cursor.is_end', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  const mainRequests = []
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      mainRequests.push(new URL(href))
      return jsonResponse({
        code: 0,
        data: {
          // The platform says this is the last page even though all_count is larger:
          // has_more must follow the cursor, not total > page * pageSize.
          cursor: { is_end: true, all_count: 25 },
          replies: topReplies(),
          top_replies: [
            { rpid: 100, mid: 10, member: { uname: '置顶' }, like: 99, rcount: 1, content: { message: '置顶评论' }, ctime: 500 },
            { rpid: 101, mid: 11, member: { uname: '甲' }, like: 20, rcount: 2, content: { message: '重复置顶' }, ctime: 100 },
          ],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await commentsTool.execute({ url: BVID, sort: 'time', limit: 10 }, exec)
    assert.equal(mainRequests.length, 1)
    assert.equal(mainRequests[0].searchParams.get('mode'), '2')
    assert.equal(requestOffset(mainRequests[0]), '')
    assert.equal(result.scanned, 6, 'pinned comment is added once and duplicate rpids are dropped')
    assert.equal(result.total, 25)
    assert.equal(result.has_more, false, 'cursor.is_end wins over all_count')
    assert.equal(result.comments.filter((comment) => comment.id === '101').length, 1)
    assert.deepEqual(result.comments.map((comment) => comment.id), ['100', '105', '104', '102', '103', '101'])
    assert.equal(result.comments[0].author, '置顶')
    for (const comment of result.comments) assert.equal(comment.replies, undefined)
    assert.ok(result.markdown.includes('最新'))
    assert.ok(result.markdown.includes('置顶评论'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_comments reports an empty cursor page without inventing comments', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      return jsonResponse({
        code: 0,
        data: {
          cursor: { is_end: true, all_count: 0 },
          replies: null,
          top_replies: null,
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const result = await commentsTool.execute({ url: BVID }, exec)
    assert.equal(result.scanned, 0)
    assert.equal(result.returned, 0)
    assert.equal(result.total, 0)
    assert.equal(result.has_more, false)
    assert.deepEqual(result.comments, [])
    assert.ok(result.markdown.includes('当前页没有符合条件的评论'))
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('bilibili_comments reports risk control as an explicit error instead of an empty page', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  let mode = 'business'
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      if (mode === 'business') return jsonResponse({ code: -352, message: '风控校验失败' })
      if (mode === 'http') return new Response('<html>412 Precondition Failed</html>', { status: 412, headers: { 'content-type': 'text/html' } })
      if (mode === 'voucher') return jsonResponse({ code: 0, message: 'OK', data: { v_voucher: 'voucher-token' } })
      return jsonResponse({
        code: 0,
        data: {
          cursor: { is_end: true, all_count: 1 },
          replies: [
            { rpid: 101, member: { uname: '甲' }, like: 20, rcount: 1, content: { message: '有回复' }, ctime: 100 },
          ],
        },
      })
    }
    if (href.startsWith(CHILD_API)) {
      return jsonResponse({ code: -352, message: '风控校验失败' })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const commentsTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_comments')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }

    mode = 'business'
    await assert.rejects(commentsTool.execute({ url: BVID }, exec), (error) => {
      assert.match(error.message, /risk control rejected the request \(code -352\)/)
      assert.match(error.message, /bilibili_login/)
      assert.equal(error.message.includes('test-sessdata'), false)
      return true
    })

    mode = 'http'
    await assert.rejects(commentsTool.execute({ url: BVID }, exec), (error) => {
      assert.match(error.message, /risk control rejected the request \(HTTP 412\)/)
      assert.equal(error.message.includes('test-sessdata'), false)
      return true
    })

    mode = 'voucher'
    await assert.rejects(commentsTool.execute({ url: BVID }, exec), /risk-control challenge instead of comments/)

    mode = 'normal'
    await assert.rejects(commentsTool.execute({ url: BVID, replies: 1 }, exec), /risk control rejected the request \(code -352\)/)
  } finally {
    globalThis.fetch = originalFetch
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('fetchComments signs with WBI keys from a signed-out nav response', async () => {
  const originalFetch = globalThis.fetch
  let mainUrl
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      mainUrl = href
      return jsonResponse({
        code: 0,
        data: {
          cursor: { is_end: true, all_count: 1 },
          replies: [
            { rpid: 401, member: { uname: '匿名可读' }, like: 3, rcount: 0, content: { message: '未登录也能读评论' }, ctime: 10 },
          ],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    // A query string gives this test a fresh module instance and an empty WBI cache.
    const fresh = await import(`../../lib/api.js?signed-out-comments=${Date.now()}`)
    const page = await fresh.fetchComments({ aid: 42, sort: 'hot' })
    const request = new URL(mainUrl)
    assert.equal(request.searchParams.get('mode'), '3')
    assert.ok(request.searchParams.get('w_rid'))
    assert.ok(request.searchParams.get('wts'))
    assert.equal(page.comments.length, 1)
    assert.equal(page.comments[0].author, '匿名可读')
    assert.equal(page.total, 1)
    assert.equal(page.hasMore, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fetchHotComments keeps the video-info fallback shape through the current endpoint', async () => {
  const originalFetch = globalThis.fetch
  let requestUrl
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith(MAIN_API)) {
      requestUrl = href
      return jsonResponse({
        code: 0,
        data: {
          cursor: { is_end: false, all_count: 1, pagination_reply: { next_offset: 'NEXT' } },
          replies: [digestReply()],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const result = await fetchHotComments({ aid: 42 })
    const parsed = new URL(requestUrl)
    assert.equal(parsed.searchParams.get('mode'), '3')
    assert.equal(requestOffset(parsed), '')
    assert.ok(parsed.searchParams.get('w_rid'))
    assert.deepEqual(result.thresholds, { minLength: 200, minLikes: 3 })
    assert.equal(result.scanned, 1)
    assert.deepEqual(Object.keys(result.comments[0]).sort(), ['author', 'ctime', 'likes', 'replies', 'text'])
    assert.equal(result.comments[0].replies, 7)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('bilibili_video_info keeps its comment digest shape on the current endpoint', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bili-comments-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    if (href.startsWith('https://api.bilibili.com/x/web-interface/view')) return jsonResponse(viewPayload())
    if (href.startsWith('https://api.bilibili.com/x/web-interface/nav')) return jsonResponse(navPayload())
    if (href.startsWith('https://api.bilibili.com/x/v2/subtitle/web/view')) {
      return new Response('subtitle service unavailable', { status: 404 })
    }
    if (href.startsWith(MAIN_API)) {
      return jsonResponse({
        code: 0,
        data: {
          cursor: { is_end: false, all_count: 1, pagination_reply: { next_offset: 'NEXT' } },
          replies: [digestReply()],
        },
      })
    }
    throw new Error(`unexpected fetch: ${href}`)
  }
  try {
    const infoTool = makeTools(tmp).find((tool) => tool.name === 'bilibili_video_info')
    const exec = { signal: undefined, agent: { session: { header: { cwd: tmp } } } }
    const info = await infoTool.execute({ url: BVID, include_ai_summary: false }, exec)
    assert.deepEqual(Object.keys(info.comments).sort(), ['comments', 'scanned', 'thresholds'])
    assert.deepEqual(info.comments.thresholds, { minLength: 200, minLikes: 3 })
    assert.equal(info.comments.scanned, 1)
    assert.deepEqual(Object.keys(info.comments.comments[0]).sort(), ['author', 'ctime', 'likes', 'replies', 'text'])
    assert.equal(info.comments.comments[0].author, '课代表')
    assert.equal(info.comments.comments[0].replies, 7)
    assert.ok(info.markdown.includes('## 评论区长评（降级来源，共扫描 1 条）'))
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
