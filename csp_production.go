//go:build production

package main

const contentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https://api.github.com; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
