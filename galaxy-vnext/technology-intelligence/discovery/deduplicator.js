'use strict';

function deduplicateCandidates(candidates = [], existingById = new Map()) {
  const byId = new Map();
  const seenUrls = new Set();
  let duplicatesRemoved = 0;

  for (const item of candidates) {
    if (!item || !item.id || !item.url) continue;
    const normUrl = item.url.toLowerCase();

    if (byId.has(item.id)) {
      duplicatesRemoved += 1;
      const prev = byId.get(item.id);
      for (const c of item.categories || []) {
        if (!prev.categories.includes(c)) prev.categories.push(c);
      }
      for (const q of item.matchedQueries || []) {
        if (!prev.matchedQueries.includes(q)) prev.matchedQueries.push(q);
      }
      continue;
    }

    if (seenUrls.has(normUrl)) {
      duplicatesRemoved += 1;
      continue;
    }

    seenUrls.add(normUrl);
    byId.set(item.id, {
      ...item,
      categories: [...(item.categories || [])],
      matchedQueries: [...(item.matchedQueries || [])],
      flags: {
        ...item.flags,
        alreadyDiscovered: existingById.has(item.id),
      },
    });
  }

  return {
    items: Array.from(byId.values()),
    duplicatesRemoved,
  };
}

module.exports = { deduplicateCandidates };
