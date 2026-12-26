/**
 * Search-result normalization for Bilibili's video search endpoint.
 *
 * The web API decorates titles with `<em class="keyword">` highlights, returns
 * durations as `mm:ss` / `h:mm:ss` strings, and sometimes formats popularity
 * counters as numeric strings or with 万/亿 suffixes. These helpers turn one
 * raw item into stable JSON fields for the model and Markdown report.
 *
 * @module dsh-bilibili-pro/search
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/**
 * Decode the small HTML entity set Bilibili uses in highlighted titles and snippets.
 * @param text - raw text, possibly containing named or numeric character references.
 * @returns the decoded text.
 */
export function decodeHtmlEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    const lower = entity.toLowerCase()
    if (lower.startsWith('#x') || lower.startsWith('#')) {
      const codePoint = Number.parseInt(lower.slice(lower.startsWith('#x') ? 2 : 1), lower.startsWith('#x') ? 16 : 10)
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint)
      }
      return match
    }
    return NAMED_ENTITIES[lower] ?? match
  })
}

/**
 * Remove search-highlight markup and HTML entities from a title or snippet.
 * @param value - raw API text.
 * @returns plain, single-line display text.
 */
export function stripSearchHtml(value) {
  return decodeHtmlEntities(String(value ?? '').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Convert a number or a duration string into whole seconds.
 * @param value - seconds, `mm:ss`, or `h:mm:ss` (or an invalid value).
 * @returns seconds, or null when the value cannot be parsed.
 */
export function parseDurationSeconds(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text.length === 0) return null
  if (/^\d+$/.test(text)) return Number(text)
  const parts = text.split(':')
  if (parts.length < 2 || parts.length > 3 || !parts.every((part) => /^\d+$/.test(part))) return null
  const numbers = parts.map(Number)
  if (numbers.slice(1).some((part) => part >= 60)) return null
  return parts.length === 3
    ? numbers[0] * 3600 + numbers[1] * 60 + numbers[2]
    : numbers[0] * 60 + numbers[1]
}

/**
 * Format seconds as `mm:ss` or `h:mm:ss`.
 * @param seconds - whole seconds, or null.
 * @returns the clock text, or an empty string when seconds is null.
 */
export function formatDurationText(seconds) {
  if (seconds === null || seconds === undefined) return ''
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const pad = (value) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${pad(minutes)}:${pad(rest)}`
}

/**
 * Convert an API counter into a non-negative integer.
 * @param value - number, numeric string, or a number with 万/亿 suffix.
 * @returns the normalized count, or 0 when it is unusable.
 */
export function toCount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  if (typeof value !== 'string') return 0
  const text = value.trim().replace(/,/g, '').replace(/\s+/g, '')
  if (text.length === 0) return 0
  const match = /^([0-9]+(?:\.[0-9]+)?)(万|w|W|亿)?$/.exec(text)
  if (!match) return 0
  const factor = match[2] === '亿' ? 100_000_000 : match[2] ? 10_000 : 1
  return Math.round(Number(match[1]) * factor)
}

/**
 * Normalize one raw Bilibili search result.
 * @param item - raw entry from `data.result`.
 * @returns the stable result record, or null when no BV id is present.
 */
export function normalizeSearchItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const bvidMatch =
    /BV[0-9A-Za-z]{10}/.exec(String(item.bvid ?? '')) ??
    /BV[0-9A-Za-z]{10}/.exec(String(item.arcurl ?? ''))
  if (!bvidMatch) return null
  const aid = Number(item.aid)
  const mid = Number(item.mid)
  const pubdate = Number(item.pubdate)
  const seconds = parseDurationSeconds(item.duration)
  return {
    bvid: bvidMatch[0],
    aid: Number.isFinite(aid) ? aid : null,
    title: stripSearchHtml(item.title ?? ''),
    author: stripSearchHtml(item.author ?? ''),
    mid: Number.isFinite(mid) && mid > 0 ? mid : null,
    duration: seconds,
    duration_text: formatDurationText(seconds),
    url:
      typeof item.arcurl === 'string' && /^https?:\/\//i.test(item.arcurl)
        ? item.arcurl
        : `https://www.bilibili.com/video/${bvidMatch[0]}`,
    play: toCount(item.play),
    danmaku: toCount(item.video_review ?? item.danmaku),
    favorites: toCount(item.favorites),
    pubdate: Number.isFinite(pubdate) && pubdate > 0 ? Math.floor(pubdate) : null,
    description: stripSearchHtml(item.description ?? item.desc ?? ''),
    ...(typeof item.pic === 'string' && item.pic.length > 0 ? { cover: item.pic } : {}),
  }
}
