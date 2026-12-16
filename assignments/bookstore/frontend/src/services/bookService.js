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

export async function readBook(id, options = {}) {
  const res = await fetch('/api/books/' + encodeURIComponent(id), { cache: 'no-store', ...options })
  const body = await res.json()
  return { status: res.status, source: res.headers.get('X-Cache'), body }
}
