import api from './api'

export function recommendedBooks(options) {
  return api.get('/recommend/books', options)
}

export async function searchBooks(filters, options = {}) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined))
  const res = await fetch('/api/books?' + params, options)
  if (!res.ok) throw Error('暂时无法读取书目，请重试。')
  return res.json()
}

export async function semanticSearch({ q, category, maxPrice = '', topK = 3 }, options = {}) {
  const params = new URLSearchParams({ q: q.trim(), topK })
  if (category) params.set('category', category)
  if (maxPrice !== '') params.set('maxPrice', maxPrice)
  const response = await fetch('/api/books/semantic-search?' + params, options)
  if (!response.ok) {
    if (response.status === 400) throw Error('请检查描述和筛选条件。')
    throw Error('语义检索暂时不可用，请稍后重试或使用普通搜索。')
  }
  return response.json()
}

export async function readBook(id, options = {}) {
  const res = await fetch('/api/books/' + encodeURIComponent(id), { cache: 'no-store', ...options })
  const body = await res.json()
  return { status: res.status, source: res.headers.get('X-Cache'), body }
}
