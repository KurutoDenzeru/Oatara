package app

// Link preview metadata: title, description, image, and favicon for one URL.
// Best effort only. Failures return an empty preview, never an error.

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// LinkPreview is the card data shown for one hovered link.
type LinkPreview struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Image       string `json:"image"`
	Favicon     string `json:"favicon"`
}

// LinkPreviewCmd fetches Open Graph and title metadata for one URL.
// Only http and https schemes pass validation.
func (s *AppState) LinkPreviewCmd(raw string) (LinkPreview, error) {
	preview := LinkPreview{URL: raw}
	target, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") || target.Host == "" {
		return preview, fmt.Errorf("That link is not supported")
	}
	client := linkPreviewHTTPClient()
	req, err := http.NewRequest(http.MethodGet, target.String(), nil)
	if err != nil {
		return preview, nil
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 Oatara link preview")
	resp, err := client.Do(req)
	if err != nil {
		return preview, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return preview, nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	if err != nil {
		return preview, nil
	}
	html := string(body)
	preview.Title = firstMatch(html, metaContentRe("og:title"))
	if preview.Title == "" {
		preview.Title = firstMatch(html, titleRe)
	}
	preview.Description = firstMatch(html, metaContentRe("og:description"))
	if preview.Description == "" {
		preview.Description = firstMatch(html, metaContentRe("description"))
	}
	image := firstMatch(html, metaContentRe("og:image"))
	if image != "" {
		preview.Image = resolveURL(target, image)
	}
	icon := firstMatch(html, linkIconRe)
	if icon != "" {
		preview.Favicon = resolveURL(target, icon)
	}
	if preview.Favicon == "" {
		preview.Favicon = target.Scheme + "://" + target.Host + "/favicon.ico"
	}
	preview.Title = cleanText(preview.Title)
	preview.Description = cleanText(preview.Description)
	return preview, nil
}

// linkPreviewHTTPClient refuses loopback, private, link-local, and other
// non-public addresses so a hovered link cannot probe local services.
func linkPreviewHTTPClient() *http.Client {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			for _, candidate := range addresses {
				if blockedPreviewIP(candidate.IP) {
					continue
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(candidate.IP.String(), port))
			}
			return nil, fmt.Errorf("blocked link host")
		},
	}
	return &http.Client{Timeout: 8 * time.Second, Transport: transport}
}

func blockedPreviewIP(ip net.IP) bool {
	return !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

func metaContentRe(property string) *regexp.Regexp {
	return regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)\s*=\s*["']` +
		regexp.QuoteMeta(property) + `["'][^>]*\bcontent\s*=\s*["']([^"']*)["']`)
}

var titleRe = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
var linkIconRe = regexp.MustCompile(`(?is)<link[^>]+rel\s*=\s*["'][^"']*icon[^"']*["'][^>]*\bhref\s*=\s*["']([^"']*)["']`)

func firstMatch(text string, re *regexp.Regexp) string {
	match := re.FindStringSubmatch(text)
	if len(match) < 2 {
		return ""
	}
	return match[1]
}

func resolveURL(base *url.URL, ref string) string {
	parsed, err := url.Parse(strings.TrimSpace(ref))
	if err != nil {
		return ""
	}
	return base.ResolveReference(parsed).String()
}

func cleanText(value string) string {
	value = strings.Join(strings.Fields(value), " ")
	if len([]rune(value)) > 300 {
		value = string([]rune(value)[:300])
	}
	return value
}
