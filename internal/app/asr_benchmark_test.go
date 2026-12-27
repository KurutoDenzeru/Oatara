package app

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

const benchmarkFixture = `
<table>
<tr><td>Model</td><td>Provider</td><td>Whisper</td><td>WER</td><td>Speed</td><td>Price</td><td>Details</td></tr>
<tr><td>Seed ASR 2.5</td><td>BytePlus</td><td></td><td>1.59%</td><td>28.1</td><td>$2.00</td><td>Details</td></tr>
<tr><td>Parakeet TDT 0.6B V3</td><td>NVIDIA</td><td></td><td>4.48%</td><td>514.7</td><td>$1.50</td><td>Details</td></tr>
<tr><td>transcribe-03-2026</td><td>Cohere</td><td></td><td>4.52%</td><td>272.9</td><td>$0.00</td><td>Details</td></tr>
<tr><td>Whisper Large v3 Turbo</td><td>Groq</td><td>v3 Turbo</td><td>4.48%</td><td>272.3</td><td>$0.67</td><td>Details</td></tr>
<tr><td>Mistral Voxtral Small Transcribe 3.1</td><td>Mistral</td><td></td><td>1.96%</td><td>45.8</td><td>$4.00</td><td>Details</td></tr>
</table>`

func TestParseAsrBenchmarks(t *testing.T) {
	rows := parseAsrBenchmarks(benchmarkFixture)
	if len(rows) != 5 {
		t.Fatalf("rows = %d, want 5: %+v", len(rows), rows)
	}
	if rows[0].Model != "Seed ASR 2.5" || rows[0].WER != 0.0159 || rows[0].Speed != 28.1 {
		t.Fatalf("first row = %+v", rows[0])
	}
}

func TestRecommendAsrModelUsesCatalogAndLanguage(t *testing.T) {
	rows := parseAsrBenchmarks(benchmarkFixture)
	en := RecommendAsrModel("en", nil, rows)
	if en == nil || en.Kind != "family" || en.Family != string(FamilyCohereNano) {
		t.Fatalf("en recommendation = %+v", en)
	}
	zh := RecommendAsrModel("zh", nil, rows)
	if zh == nil || zh.Family != string(FamilyQwen3Asr) {
		t.Fatalf("zh recommendation = %+v", zh)
	}
}

func TestRecommendAsrModelTracksMarketUpdates(t *testing.T) {
	rows := parseAsrBenchmarks(benchmarkFixture)
	market := []AsrMarketModel{{
		ID:        "mistralai/Voxtral-Small-Transcribe-3.1",
		Author:    "mistralai",
		Name:      "Voxtral-Small-Transcribe-3.1",
		Languages: []string{"en"},
		Runnable:  true,
	}}
	got := RecommendAsrModel("en", market, rows)
	if got == nil || got.Kind != "market" || got.MarketID != market[0].ID {
		t.Fatalf("market recommendation = %+v", got)
	}
	if !strings.Contains(strings.ToLower(got.Benchmark), "voxtral") {
		t.Fatalf("benchmark = %q", got.Benchmark)
	}
}

func TestRecommendAsrModelUsesCatalogWhenLeaderboardIsEmpty(t *testing.T) {
	got := RecommendAsrModel("zh", nil, nil)
	if got == nil || got.Family != string(FamilyQwen3Asr) {
		t.Fatalf("recommendation = %+v", got)
	}
}

func TestParseAsrBenchmarksReadsOpenWeightChartRows(t *testing.T) {
	raw := `\"name\":\"SOV-Transcribe-1, Salesforce\",\"shortName\":\"SOV-Transcribe-1\",\"highlighted\":true,\"defaultSelected\":true,\"openWeights\":true,\"parameterCount\":26.6,\"activeParameterCount\":4.6,\"creator\":{},\"representativeHostModel\":{\"aaWerIndex\":0.021655}}`
	rows := parseAsrBenchmarks(raw)
	if len(rows) != 1 || rows[0].Model != "SOV-Transcribe-1, Salesforce" || rows[0].WER != 0.021655 {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestRecommendAsrModelPicksNewOpenModel(t *testing.T) {
	market := []AsrMarketModel{{
		ID:       "salesforce-sovereign-intelligence/SOV-Transcribe-1",
		Author:   "salesforce-sovereign-intelligence",
		Name:     "SOV-Transcribe-1",
		Runnable: true,
	}}
	benchmarks := []AsrBenchmark{
		{Model: "SOV-Transcribe-1, Salesforce", WER: 0.021655},
		{Model: "Parakeet TDT 0.6B V3", WER: 0.0448, Speed: 514.7},
	}
	got := RecommendAsrModel("en", market, benchmarks)
	if got == nil || got.Kind != "market" || got.MarketID != market[0].ID {
		t.Fatalf("recommendation = %+v", got)
	}
}

func TestRecommendAsrModelRespectsHardwareMemory(t *testing.T) {
	hardware := HardwareProfile{
		OS:                   "darwin",
		Arch:                 "arm64",
		CPUCores:             8,
		MemoryTotalBytes:     8 << 30,
		MemoryAvailableBytes: 4 << 30,
		GPUAccelerated:       true,
	}
	market := []AsrMarketModel{
		{ID: "big/voxtral-big", Name: "Voxtral-Big", Engine: "Transformers", Runnable: true, SizeBytes: 40 << 30},
		{ID: "small/voxtral-small", Name: "Voxtral-Small", Engine: "Transformers", Runnable: true, SizeBytes: 2 << 30},
	}
	benchmarks := []AsrBenchmark{
		{Model: "Voxtral-Big", WER: 0.01, Speed: 100},
		{Model: "Voxtral-Small", WER: 0.04, Speed: 100},
	}
	got := RecommendAsrModelForHardware("en", market, benchmarks, hardware)
	if got == nil || got.MarketID != market[1].ID || !got.Fits {
		t.Fatalf("recommendation = %+v", got)
	}
}

func TestRecommendAsrModelsReturnsAlternatives(t *testing.T) {
	market := []AsrMarketModel{
		{ID: "a/voxtral-a", Name: "Voxtral-A", Engine: "Transformers", Runnable: true, SizeBytes: 2 << 30},
		{ID: "b/voxtral-b", Name: "Voxtral-B", Engine: "Transformers", Runnable: true, SizeBytes: 2 << 30},
		{ID: "c/voxtral-c", Name: "Voxtral-C", Engine: "Transformers", Runnable: true, SizeBytes: 2 << 30},
	}
	benchmarks := []AsrBenchmark{
		{Model: "Voxtral-A", WER: 0.02, Speed: 50},
		{Model: "Voxtral-B", WER: 0.03, Speed: 50},
		{Model: "Voxtral-C", WER: 0.04, Speed: 50},
	}
	recs := RecommendAsrModelsForHardware("es", market, benchmarks, HardwareProfile{}, 2)
	if len(recs) != 2 || recs[0].MarketID != market[0].ID || recs[1].MarketID != market[1].ID {
		t.Fatalf("recommendations = %+v", recs)
	}
}

func TestBestBenchmarkForMarketRejectsWrongVariant(t *testing.T) {
	benchmarks := []AsrBenchmark{{Model: "Mistral Voxtral Small Transcribe 3.1", Provider: "Mistral", WER: 0.0196, Speed: 45.8}}
	wrong := AsrMarketModel{ID: "mistralai/Voxtral-Mini-4B-Realtime-2602", Name: "Voxtral-Mini-4B-Realtime-2602", Author: "mistralai"}
	if b, ok := bestBenchmarkForMarket(wrong, benchmarks); ok {
		t.Fatalf("mini realtime matched %+v", b)
	}
	right := AsrMarketModel{ID: "mistralai/Voxtral-Small-Transcribe-3.1", Name: "Voxtral-Small-Transcribe-3.1", Author: "mistralai"}
	if b, ok := bestBenchmarkForMarket(right, benchmarks); !ok || !strings.Contains(b.Model, "Voxtral Small") {
		t.Fatalf("small transcribe match = %+v %v", b, ok)
	}
	parakeet := []AsrBenchmark{{Model: "Parakeet TDT 0.6B V3", Provider: "NVIDIA", WER: 0.0448, Speed: 514.7}}
	ultra := AsrMarketModel{ID: "moondream/parakeet-ultra", Name: "parakeet-ultra", Author: "moondream"}
	if b, ok := bestBenchmarkForMarket(ultra, parakeet); ok {
		t.Fatalf("parakeet ultra matched %+v", b)
	}
}

func TestEstimateMarketSizeBytes(t *testing.T) {
	nemotron := AsrMarketModel{ID: "nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B", Name: "NVIDIA-Nemotron-3.5-Transcribe-30B-A4B"}
	if got := estimateMarketSizeBytes(nemotron); got != 60_000_000_000 {
		t.Fatalf("30B estimate = %d, want 60000000000", got)
	}
	voxtral := AsrMarketModel{ID: "mistralai/Voxtral-Mini-4B-Realtime-2602", Name: "Voxtral-Mini-4B-Realtime-2602"}
	if got := estimateMarketSizeBytes(voxtral); got != 8_000_000_000 {
		t.Fatalf("4B estimate = %d, want 8000000000", got)
	}
	quantized := AsrMarketModel{ID: "mlx-community/Voxtral-Mini-4B-Realtime-2602-4bit", Name: "Voxtral-Mini-4B-Realtime-2602-4bit"}
	if got := estimateMarketSizeBytes(quantized); got != 2_400_000_000 {
		t.Fatalf("4B 4bit estimate = %d, want 2400000000", got)
	}
}

func TestModelRecencyCostPrefersNewerRelease(t *testing.T) {
	now := time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC)
	oldRelease := "2024-01-01T00:00:00Z"
	newRelease := "2026-12-01T00:00:00Z"
	market := []AsrMarketModel{
		{ID: "a/old-voice", Name: "Old-Voice", Engine: "ONNX", Runnable: true, CreatedAt: &oldRelease},
		{ID: "b/new-voice", Name: "New-Voice", Engine: "ONNX", Runnable: true, CreatedAt: &newRelease},
	}
	benchmarks := []AsrBenchmark{
		{Model: "Old Voice", WER: 0.03, Speed: 100},
		{Model: "New Voice", WER: 0.031, Speed: 100},
	}
	got := RecommendAsrModelForHardware("en", market, benchmarks, HardwareProfile{})
	if got == nil || got.MarketID != market[1].ID {
		t.Fatalf("recommendation = %+v", got)
	}
	if oldPenalty := modelRecencyCost(market[0], now); oldPenalty <= 0 {
		t.Fatalf("old penalty = %v, want > 0", oldPenalty)
	}
	if newPenalty := modelRecencyCost(market[1], now); newPenalty != 0 {
		t.Fatalf("new penalty = %v, want 0", newPenalty)
	}
}

func TestModelReleaseTimeParsesNameHints(t *testing.T) {
	model := AsrMarketModel{ID: "mistralai/Voxtral-Mini-4B-Realtime-2602", Name: "Voxtral-Mini-4B-Realtime-2602"}
	got, ok := modelReleaseTime(model)
	if !ok || got.Year() != 2026 || got.Month() != time.February {
		t.Fatalf("release = %v %v", got, ok)
	}
}

func TestCatalogMatchesMarketRepos(t *testing.T) {
	cases := map[string]string{
		"CohereLabs/cohere-transcribe-2.0-nano":            "handy-computer/cohere-transcribe-2.0-nano-gguf",
		"CohereLabs/cohere-transcribe-2.0":                 "handy-computer/cohere-transcribe-2.0-gguf",
		"CohereLabs/cohere-transcribe-03-2026":             "handy-computer/cohere-transcribe-03-2026-gguf",
		"nvidia/parakeet-unified-en-0.6b":                  "handy-computer/parakeet-unified-en-0.6b-gguf",
		"nvidia/nemotron-3.5-asr-streaming-0.6b":           "handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf",
		"Qwen/Qwen3-ASR-1.7B":                              "handy-computer/Qwen3-ASR-1.7B-gguf",
		"mistralai/Voxtral-Mini-4B-Realtime-2602":          "handy-computer/Voxtral-Mini-4B-Realtime-2602-gguf",
		"mlx-community/Voxtral-Mini-4B-Realtime-2602-4bit": "handy-computer/Voxtral-Mini-4B-Realtime-2602-gguf",
	}
	for id, want := range cases {
		author, name, _ := strings.Cut(id, "/")
		model := AsrMarketModel{ID: id, Author: author, Name: name}
		catalog, ok := catalogForMarket(model)
		if !ok || catalog.ID != want {
			t.Fatalf("%s matched %q %v, want %s", id, catalog.ID, ok, want)
		}
	}
	finetune := AsrMarketModel{
		ID:     "AFewWordsFromLeo/Qwen3-ASR-1.7B-Cantonese-HK-MLX-8bit",
		Author: "AFewWordsFromLeo",
		Name:   "Qwen3-ASR-1.7B-Cantonese-HK-MLX-8bit",
	}
	if catalog, ok := catalogForMarket(finetune); ok {
		t.Fatalf("finetune matched %q", catalog.ID)
	}
}

func TestRecommendAsrModelsUsesCatalogAndHardwareTier(t *testing.T) {
	market := []AsrMarketModel{
		{ID: "CohereLabs/cohere-transcribe-2.0", Author: "CohereLabs", Name: "cohere-transcribe-2.0", Engine: "Transformers", Runnable: true, SizeBytes: 4 << 30},
		{ID: "CohereLabs/cohere-transcribe-2.0-nano", Author: "CohereLabs", Name: "cohere-transcribe-2.0-nano", Engine: "Transformers", Runnable: true, SizeBytes: 890 << 20},
		{ID: "nvidia/parakeet-unified-en-0.6b", Author: "nvidia", Name: "parakeet-unified-en-0.6b", Engine: "NeMo", Runnable: true, SizeBytes: 2 << 30},
		{ID: "Qwen/Qwen3-ASR-1.7B", Author: "Qwen", Name: "Qwen3-ASR-1.7B", Engine: "Transformers", Runnable: true, SizeBytes: 4 << 30},
		{ID: "mistralai/Voxtral-Mini-4B-Realtime-2602", Author: "mistralai", Name: "Voxtral-Mini-4B-Realtime-2602", Engine: "Transformers", Runnable: true, SizeBytes: 16 << 30},
	}
	gpu := HardwareProfile{
		OS: "darwin", Arch: "arm64", CPUCores: 10,
		MemoryTotalBytes: 16 << 30, MemoryAvailableBytes: 8 << 30,
		GPUAccelerated: true, Accelerator: "Metal",
	}
	roles := map[string]string{}
	for _, rec := range RecommendAsrModelsForHardware("en", market, nil, gpu, asrRecommendationLimit) {
		key := rec.MarketID
		if key == "" {
			key = rec.Family
		}
		roles[key] = rec.Role
	}
	if roles["nvidia/parakeet-unified-en-0.6b"] != "recommended" {
		t.Fatalf("gpu roles = %v", roles)
	}
	if roles[string(FamilyCanaryFlash)] != "fastest" {
		t.Fatalf("gpu fastest = %v", roles)
	}
	if roles["Qwen/Qwen3-ASR-1.7B"] != "accurate" {
		t.Fatalf("gpu accurate = %v", roles)
	}
	if roles[string(FamilyWhisperTiny)] != "smallest" {
		t.Fatalf("gpu smallest = %v", roles)
	}
	for _, rec := range RecommendAsrModelsForHardware("en", market, nil, gpu, 5) {
		if rec.MarketID == "mistralai/Voxtral-Mini-4B-Realtime-2602" {
			t.Fatalf("stale Voxtral still recommended: %+v", rec)
		}
	}

	cpu := gpu
	cpu.GPUAccelerated = false
	cpu.Accelerator = "CPU"
	cpuRec := RecommendAsrModelsForHardware("en", market, nil, cpu, 1)
	if len(cpuRec) != 1 || cpuRec[0].Family != string(FamilyCohereNano) {
		t.Fatalf("cpu recommendation = %+v", cpuRec)
	}
}

func TestRecommendAsrModelsAssignsFasterAndAccurateRoles(t *testing.T) {
	market := []AsrMarketModel{
		{ID: "a/alpha-1", Name: "Alpha-1", Engine: "ONNX", Runnable: true},
		{ID: "b/beta-1", Name: "Beta-1", Engine: "ONNX", Runnable: true},
		{ID: "c/gamma-1", Name: "Gamma-1", Engine: "ONNX", Runnable: true},
	}
	benchmarks := []AsrBenchmark{
		{Model: "Alpha-1", WER: 0.03, Speed: 100},
		{Model: "Beta-1", WER: 0.05, Speed: 1000},
		{Model: "Gamma-1", WER: 0.02, Speed: 5},
	}
	recs := RecommendAsrModelsForHardware("en", market, benchmarks, HardwareProfile{}, asrRecommendationLimit)
	roles := map[string]string{}
	for _, rec := range recs {
		roles[rec.MarketID] = rec.Role
	}
	if roles["a/alpha-1"] != "recommended" || roles["b/beta-1"] != "fastest" || roles["c/gamma-1"] != "accurate" {
		t.Fatalf("roles = %v", roles)
	}
}

func TestRecommendAsrModelsReturnsFifteenWithRoles(t *testing.T) {
	market := make([]AsrMarketModel, 0, 20)
	benchmarks := make([]AsrBenchmark, 0, 20)
	for i := range 20 {
		name := fmt.Sprintf("Voice-%02d", i)
		market = append(market, AsrMarketModel{
			ID:        fmt.Sprintf("acme/voice-%02d", i),
			Author:    "acme",
			Name:      name,
			Engine:    "ONNX",
			Runnable:  true,
			SizeBytes: uint64(100+i) * 1024 * 1024,
		})
		benchmarks = append(benchmarks, AsrBenchmark{
			Model: name,
			WER:   0.02 + float64(i)*0.001,
			Speed: 100 + float64(i)*10,
		})
	}
	recs := RecommendAsrModelsForHardware("en", market, benchmarks, HardwareProfile{}, 15)
	if len(recs) != 15 {
		t.Fatalf("recommendations = %d, want 15", len(recs))
	}
	counts := map[string]int{}
	for _, rec := range recs {
		counts[rec.Role]++
	}
	if counts["fastest"] != 1 || counts["accurate"] != 1 || counts["smallest"] != 1 {
		t.Fatalf("special roles = %v", counts)
	}
	if counts["recommended"] != 12 {
		t.Fatalf("recommended = %d, want 12", counts["recommended"])
	}
}
