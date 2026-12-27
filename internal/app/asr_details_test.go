package app

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFetchAsrModelDetails(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/models/"):
			fmt.Fprint(w, `{
				"id":"acme/voice-model",
				"pipeline_tag":"automatic-speech-recognition",
				"library_name":"transformers",
				"tags":["license:apache-2.0","language:en"],
				"downloads":42,
				"likes":3,
				"lastModified":"2026-12-01T00:00:00.000Z",
				"siblings":[
					{"rfilename":"config.json","size":120},
					{"rfilename":"model.safetensors","size":2048}
				]
			}`)
		case strings.HasSuffix(r.URL.Path, "/raw/main/README.md"):
			fmt.Fprint(w, "---\nlicense: apache-2.0\n---\n# Voice Model\n\nFast local speech.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	oldAPI, oldPage := hubAPI, hubPage
	hubAPI, hubPage = server.URL+"/api/models", server.URL
	defer func() {
		hubAPI, hubPage = oldAPI, oldPage
	}()

	details, err := FetchAsrModelDetails("acme/voice-model")
	if err != nil {
		t.Fatal(err)
	}
	if details.PipelineTag != "automatic-speech-recognition" || details.Library != "transformers" {
		t.Fatalf("details = %+v", details)
	}
	if len(details.Files) != 2 || details.Files[1].Size != 2048 {
		t.Fatalf("files = %+v", details.Files)
	}
	if strings.Contains(details.Readme, "license: apache-2.0") || !strings.Contains(details.Readme, "# Voice Model") {
		t.Fatalf("readme = %q", details.Readme)
	}
}
