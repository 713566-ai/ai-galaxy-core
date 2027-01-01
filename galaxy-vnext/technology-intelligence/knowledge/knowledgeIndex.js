'use strict';

class KnowledgeIndex {
  constructor() {
    this._byCategory = new Map();
    this._byKeyword = new Map();
    this._byUrl = new Map();
  }

  _tokenize(rec) {
    const raw = [
      rec.name,
      rec.description !== 'unknown' ? rec.description : '',
      rec.purpose !== 'unknown' ? rec.purpose : '',
      rec.language !== 'unknown' ? rec.language : '',
      ...(rec.categories || []),
      ...(rec.tags || []),
      ...(rec.capabilities || []),
    ].join(' ').toLowerCase();

    const tokens = raw.split(/[^a-z0-9_+-]+/).filter(t => t.length >= 2);
    return new Set(tokens);
  }

  rebuild(recordsMap) {
    this._byCategory.clear();
    this._byKeyword.clear();
    this._byUrl.clear();
    for (const rec of recordsMap.values()) {
      this.indexRecord(rec);
    }
  }

  indexRecord(rec) {
    if (!rec || !rec.id) return;
    if (rec.url) {
      this._byUrl.set(rec.url.toLowerCase(), rec.id);
    }
    for (const cat of rec.categories || []) {
      const key = String(cat).toLowerCase();
      if (!this._byCategory.has(key)) this._byCategory.set(key, new Set());
      this._byCategory.get(key).add(rec.id);
    }
    for (const tok of this._tokenize(rec)) {
      if (!this._byKeyword.has(tok)) this._byKeyword.set(tok, new Set());
      this._byKeyword.get(tok).add(rec.id);
    }
  }

  findIdByUrl(url) {
    if (typeof url !== 'string') return null;
    return this._byUrl.get(url.trim().toLowerCase()) || null;
  }

  getIdsByCategory(category) {
    const set = this._byCategory.get(String(category || '').toLowerCase());
    return set ? Array.from(set) : [];
  }

  searchIds(query) {
    const tokens = String(query || '').toLowerCase().split(/[^a-z0-9_+-]+/).filter(t => t.length >= 2);
    if (tokens.length === 0) return [];
    const scores = new Map();
    for (const tok of tokens) {
      for (const [indexedTok, idSet] of this._byKeyword.entries()) {
        if (indexedTok === tok || indexedTok.includes(tok)) {
          const weight = indexedTok === tok ? 2 : 1;
          for (const id of idSet) {
            scores.set(id, (scores.get(id) || 0) + weight);
          }
        }
      }
    }
    return Array.from(scores.entries())
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([id]) => id);
  }

  stats() {
    return {
      categoriesIndexed: this._byCategory.size,
      keywordsIndexed: this._byKeyword.size,
      urlsIndexed: this._byUrl.size,
    };
  }
}

module.exports = { KnowledgeIndex };
