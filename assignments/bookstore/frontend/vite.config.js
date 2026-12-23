import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Public browsing routes use the catalogue. Account and order routes use the JWT bookstore.
const proxy = {
  '^/api/books(?:/(?:[0-9]+|semantic-search))?(?:\\?|$)': {
    target: 'http://127.0.0.1:18087',
    bypass(req, res) {
      if (!['GET','HEAD'].includes(req.method)) {
        res.statusCode = 405
        res.end()
        return req.url
      }
    },
  },
  '/api': 'http://127.0.0.1:8080',
}

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
})
