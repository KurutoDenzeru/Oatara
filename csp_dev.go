//go:build !production

package main

// Vite injects an inline React refresh preamble in development. Production
// builds keep script-src strict.
const contentSecurityPolicy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https://api.github.com; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
