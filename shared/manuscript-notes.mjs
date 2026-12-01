/** @typedef {{from: number, quote: string, prefix: string, suffix: string}} TextAnchor */
export const isManuscript = (file) => /\.(md|txt)$/i.test(file);
export const manuscriptText = (content) => content.replace(/\r\n/g, "\n");

export function makeAnchor(content, from, to) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to > content.length ||
    to <= from ||
    to - from > 1200
  )
    return null;
  const quote = content.slice(from, to);
  return quote.trim()
    ? {
        from,
        quote,
        prefix: content.slice(Math.max(0, from - 32), from),
        suffix: content.slice(to, to + 32),
      }
    : null;
}

/** @param {string} content @param {TextAnchor} anchor @param {boolean} sameVersion */
export function locateAnchor(content, anchor, sameVersion) {
  if (sameVersion)
    return content.startsWith(anchor.quote, anchor.from) ? anchor.from : -1;
  let match = -1;
  for (
    let from = content.indexOf(anchor.quote);
    from >= 0;
    from = content.indexOf(anchor.quote, from + 1)
  ) {
    if (
      content.slice(Math.max(0, from - anchor.prefix.length), from) ===
        anchor.prefix &&
      content.startsWith(anchor.suffix, from + anchor.quote.length)
    ) {
      if (match >= 0) return -1;
      match = from;
    }
  }
  return match;
}

export function uniqueQuoteAnchor(content, quote) {
  if (typeof quote !== "string" || !quote.trim() || quote.length > 1200)
    return null;
  const from = content.indexOf(quote);
  return from < 0 || content.indexOf(quote, from + 1) !== -1
    ? null
    : makeAnchor(content, from, from + quote.length);
}
