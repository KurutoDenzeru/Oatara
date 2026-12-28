package app

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func pointModelScopeAt(t *testing.T, handler http.Handler) (root string) {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	oldBase := modelScopeBase
	modelScopeBase = srv.URL
	t.Cleanup(func() { modelScopeBase = oldBase })
	return t.TempDir()
}

func TestFetchModelScopeMarketFiltersASR(t *testing.T) {
	root := pointModelScopeAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/dolphin/models" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		fmt.Fprint(w, `{"Code":200,"Message":"success","Data":{"Model":{"TotalCount":1,"Models":[
			{"Path":"iic","Name":"SenseVoiceSmall","ChineseName":"SenseVoice","Description":"ASR","Downloads":20,"Stars":3,"License":"Apache License 2.0","Tasks":[{"Name":"auto-speech-recognition"}],"Tags":["onnx"],"StorageSize":100,"CreatedTime":1767225600,"LastUpdatedTime":1769904000,"Avatar":"https://example.com/avatar.png"}
		]}}}`)
	}))
	models, err := FetchMarketSource("modelscope", nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "iic/SenseVoiceSmall" || models[0].Source != "modelscope" {
		t.Fatalf("models = %+v", models)
	}
	if models[0].License != "apache-2.0" || models[0].Engine != "ONNX" || models[0].SizeBytes != 100 {
		t.Fatalf("model = %+v", models[0])
	}
}

func TestDownloadModelScopeRepo(t *testing.T) {
	root := pointModelScopeAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/models/iic/SenseVoiceSmall/repo/files":
			fmt.Fprint(w, `{"Code":200,"Success":true,"Data":{"Files":[
				{"Path":"model.onnx","Size":6,"Type":"blob"},
				{"Path":"tokens.txt","Size":4,"Type":"blob"},
				{"Path":"example/a.wav","Size":5,"Type":"blob"},
				{"Path":".gitattributes","Size":1,"Type":"blob"}
			]}}`)
		case "/models/iic/SenseVoiceSmall/resolve/master/model.onnx":
			fmt.Fprint(w, "onnx!!")
		case "/models/iic/SenseVoiceSmall/resolve/master/tokens.txt":
			fmt.Fprint(w, "tok!")
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	var lastDone, lastTotal uint64
	err := DownloadModelScopeRepo(root, "iic/SenseVoiceSmall", func(done, total uint64) {
		lastDone, lastTotal = done, total
	})
	if err != nil {
		t.Fatal(err)
	}
	if lastDone != 10 || lastTotal != 10 {
		t.Fatalf("progress = %d/%d", lastDone, lastTotal)
	}
	for name, want := range map[string]string{"model.onnx": "onnx!!", "tokens.txt": "tok!"} {
		data, err := os.ReadFile(filepath.Join(root, "market", "iic", "SenseVoiceSmall", name))
		if err != nil {
			t.Fatal(err)
		}
		if string(data) != want {
			t.Fatalf("%s = %q", name, data)
		}
	}
	if fileExists(filepath.Join(root, "market", "iic", "SenseVoiceSmall", "example", "a.wav")) {
		t.Fatal("example audio downloaded")
	}
}
