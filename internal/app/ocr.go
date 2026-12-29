package app

// PP-OCR ONNX inference. Screenshots use horizontal text boxes, which keeps
// detection post-processing small while sharing the official det and rec
// models with the rest of the PP-OCR pipeline.

import (
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"

	_ "github.com/gen2brain/webp"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"

	ort "github.com/yalue/onnxruntime_go"
)

// OcrLine is one recognized text line with a pixel box.
type OcrLine struct {
	Text string `json:"text"`
	X0   int    `json:"x0"`
	Y0   int    `json:"y0"`
	X1   int    `json:"x1"`
	Y1   int    `json:"y1"`
}

type ocrBitmap struct {
	w, h int
	rgb  []byte
}

func bitmapFromImage(img image.Image) *ocrBitmap {
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	out := &ocrBitmap{w: w, h: h, rgb: make([]byte, w*h*3)}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			r, g, b, _ := img.At(bounds.Min.X+x, bounds.Min.Y+y).RGBA()
			offset := (y*w + x) * 3
			out.rgb[offset] = byte(r >> 8)
			out.rgb[offset+1] = byte(g >> 8)
			out.rgb[offset+2] = byte(b >> 8)
		}
	}
	return out
}

func (b *ocrBitmap) at(x, y int) (byte, byte, byte) {
	if x < 0 {
		x = 0
	}
	if y < 0 {
		y = 0
	}
	if x >= b.w {
		x = b.w - 1
	}
	if y >= b.h {
		y = b.h - 1
	}
	offset := (y*b.w + x) * 3
	return b.rgb[offset], b.rgb[offset+1], b.rgb[offset+2]
}

func resizeBitmap(src *ocrBitmap, dstW, dstH int) *ocrBitmap {
	if dstW < 1 {
		dstW = 1
	}
	if dstH < 1 {
		dstH = 1
	}
	out := &ocrBitmap{w: dstW, h: dstH, rgb: make([]byte, dstW*dstH*3)}
	scaleX := float64(src.w) / float64(dstW)
	scaleY := float64(src.h) / float64(dstH)
	for y := 0; y < dstH; y++ {
		fy := (float64(y)+0.5)*scaleY - 0.5
		y0 := int(math.Floor(fy))
		wy := fy - float64(y0)
		y1 := y0 + 1
		for x := 0; x < dstW; x++ {
			fx := (float64(x)+0.5)*scaleX - 0.5
			x0 := int(math.Floor(fx))
			wx := fx - float64(x0)
			x1 := x0 + 1
			r00, g00, b00 := src.at(x0, y0)
			r10, g10, b10 := src.at(x1, y0)
			r01, g01, b01 := src.at(x0, y1)
			r11, g11, b11 := src.at(x1, y1)
			blend := func(v00, v10, v01, v11 byte) byte {
				top := float64(v00)*(1-wx) + float64(v10)*wx
				bottom := float64(v01)*(1-wx) + float64(v11)*wx
				return byte(math.Round(top*(1-wy) + bottom*wy))
			}
			offset := (y*dstW + x) * 3
			out.rgb[offset] = blend(r00, r10, r01, r11)
			out.rgb[offset+1] = blend(g00, g10, g01, g11)
			out.rgb[offset+2] = blend(b00, b10, b01, b11)
		}
	}
	return out
}

func detInputTensor(bmp *ocrBitmap) []float32 {
	mean := [3]float32{0.485, 0.456, 0.406}
	std := [3]float32{0.229, 0.224, 0.225}
	plane := bmp.w * bmp.h
	out := make([]float32, 3*plane)
	for i := 0; i < plane; i++ {
		r := float32(bmp.rgb[i*3]) / 255
		g := float32(bmp.rgb[i*3+1]) / 255
		b := float32(bmp.rgb[i*3+2]) / 255
		// PaddleOCR reads BGR.
		out[i] = (b - mean[0]) / std[0]
		out[plane+i] = (g - mean[1]) / std[1]
		out[2*plane+i] = (r - mean[2]) / std[2]
	}
	return out
}

func recInputTensor(bmp *ocrBitmap) []float32 {
	plane := bmp.w * bmp.h
	out := make([]float32, 3*plane)
	for i := 0; i < plane; i++ {
		r := float32(bmp.rgb[i*3]) / 255
		g := float32(bmp.rgb[i*3+1]) / 255
		b := float32(bmp.rgb[i*3+2]) / 255
		out[i] = (b - 0.5) / 0.5
		out[plane+i] = (g - 0.5) / 0.5
		out[2*plane+i] = (r - 0.5) / 0.5
	}
	return out
}

func recSteps(width int) int {
	t1 := (width - 1) / 2
	t2 := (t1 - 1) / 2
	t3 := (t2 - 1) / 2
	if t3 < 0 {
		return 1
	}
	return t3 + 1
}

func ocrDetectBoxes(prob []float32, w, h int, threshold float32) [][4]int {
	mask := make([]bool, w*h)
	for i, value := range prob {
		mask[i] = value > threshold
	}
	visited := make([]bool, w*h)
	boxes := make([][4]int, 0, 16)
	queue := make([]int, 0, 1024)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			start := y*w + x
			if !mask[start] || visited[start] {
				continue
			}
			visited[start] = true
			queue = append(queue[:0], start)
			minX, maxX, minY, maxY := x, x, y, y
			count := 0
			for len(queue) > 0 {
				idx := queue[len(queue)-1]
				queue = queue[:len(queue)-1]
				cy := idx / w
				cx := idx % w
				count++
				if cx < minX {
					minX = cx
				}
				if cx > maxX {
					maxX = cx
				}
				if cy < minY {
					minY = cy
				}
				if cy > maxY {
					maxY = cy
				}
				for _, d := range [][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}, {-1, -1}, {1, -1}, {-1, 1}, {1, 1}} {
					nx, ny := cx+d[0], cy+d[1]
					if nx < 0 || ny < 0 || nx >= w || ny >= h {
						continue
					}
					next := ny*w + nx
					if mask[next] && !visited[next] {
						visited[next] = true
						queue = append(queue, next)
					}
				}
			}
			if count <= 10 {
				continue
			}
			boxes = append(boxes, [4]int{minX, minY, maxX, maxY})
		}
	}
	return boxes
}

// parseOcrDict reads the character_dict list from a PP-OCR inference.yml.
func parseOcrDict(yml string) []string {
	lines := strings.Split(yml, "\n")
	start := -1
	for i, line := range lines {
		if strings.Contains(line, "character_dict:") {
			start = i + 1
			break
		}
	}
	if start < 0 {
		return nil
	}
	chars := make([]string, 0, 7000)
	for _, line := range lines[start:] {
		if strings.HasPrefix(line, "  - ") {
			value := line[4:]
			if len(value) >= 2 && value[0] == '\'' && value[len(value)-1] == '\'' {
				value = strings.ReplaceAll(value[1:len(value)-1], "''", "'")
			}
			chars = append(chars, value)
			continue
		}
		if strings.TrimSpace(line) == "" || strings.HasPrefix(line, " ") {
			continue
		}
		break
	}
	return chars
}

func decodeOcrText(indices []int, dict []string) string {
	var builder strings.Builder
	prev := -1
	for _, idx := range indices {
		if idx != 0 && idx != prev {
			if idx-1 < len(dict) {
				builder.WriteString(dict[idx-1])
			} else if idx == len(dict)+1 {
				builder.WriteByte(' ')
			}
		}
		prev = idx
	}
	return strings.TrimSpace(builder.String())
}

func argmaxRow(data []float32, offset, classes int) int {
	best := 0
	bestValue := data[offset]
	for c := 1; c < classes; c++ {
		if data[offset+c] > bestValue {
			bestValue = data[offset+c]
			best = c
		}
	}
	return best
}

// OcrImageFile reads text lines from one image using a downloaded OCR pair.
func OcrImageFile(path, modelDir, runtimeLib string) ([]OcrLine, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	img, _, err := image.Decode(file)
	if err != nil {
		return nil, fmt.Errorf("Read image: %w", err)
	}
	bmp := bitmapFromImage(img)
	dictBytes, err := os.ReadFile(filepath.Join(modelDir, "rec.yml"))
	if err != nil {
		return nil, fmt.Errorf("OCR recognition dictionary is missing")
	}
	dict := parseOcrDict(string(dictBytes))
	if len(dict) == 0 {
		return nil, fmt.Errorf("OCR recognition dictionary is empty")
	}
	if err := initOnnxRuntime(runtimeLib); err != nil {
		return nil, fmt.Errorf("ONNX Runtime load: %w", err)
	}
	det, err := ort.NewDynamicSession[float32, float32](
		filepath.Join(modelDir, "det.onnx"),
		[]string{"x"}, []string{"fetch_name_0"},
	)
	if err != nil {
		return nil, fmt.Errorf("OCR detection model: %w", err)
	}
	defer det.Destroy()
	rec, err := ort.NewDynamicSession[float32, float32](
		filepath.Join(modelDir, "rec.onnx"),
		[]string{"x"}, []string{"fetch_name_0"},
	)
	if err != nil {
		return nil, fmt.Errorf("OCR recognition model: %w", err)
	}
	defer rec.Destroy()

	scale := 1.0
	if maxSide := math.Max(float64(bmp.w), float64(bmp.h)); maxSide > 960 {
		scale = 960 / maxSide
	}
	detW := int(math.Max(32, math.Round(float64(bmp.w)*scale/32)*32))
	detH := int(math.Max(32, math.Round(float64(bmp.h)*scale/32)*32))
	resized := resizeBitmap(bmp, detW, detH)

	detIn, err := ort.NewTensor(ort.NewShape(1, 3, int64(detH), int64(detW)), detInputTensor(resized))
	if err != nil {
		return nil, err
	}
	defer detIn.Destroy()
	detOut, err := ort.NewTensor(ort.NewShape(1, 1, int64(detH), int64(detW)), make([]float32, detW*detH))
	if err != nil {
		return nil, err
	}
	defer detOut.Destroy()
	if err := det.Run([]*ort.Tensor[float32]{detIn}, []*ort.Tensor[float32]{detOut}); err != nil {
		return nil, fmt.Errorf("OCR detection failed: %w", err)
	}
	boxes := ocrDetectBoxes(detOut.GetData(), detW, detH, 0.3)
	if len(boxes) == 0 {
		return []OcrLine{}, nil
	}
	sx := float64(bmp.w) / float64(detW)
	sy := float64(bmp.h) / float64(detH)
	lines := make([]OcrLine, 0, len(boxes))
	classes := len(dict) + 2
	sort.SliceStable(boxes, func(i, j int) bool {
		bi, bj := boxes[i], boxes[j]
		if bi[1]/10 != bj[1]/10 {
			return bi[1] < bj[1]
		}
		return bi[0] < bj[0]
	})
	for _, box := range boxes {
		x0 := int(math.Floor(float64(box[0]) * sx))
		y0 := int(math.Floor(float64(box[1]) * sy))
		x1 := int(math.Ceil(float64(box[2]+1) * sx))
		y1 := int(math.Ceil(float64(box[3]+1) * sy))
		pad := 4
		x0 -= pad
		y0 -= pad
		x1 += pad
		y1 += pad
		if x0 < 0 {
			x0 = 0
		}
		if y0 < 0 {
			y0 = 0
		}
		if x1 > bmp.w {
			x1 = bmp.w
		}
		if y1 > bmp.h {
			y1 = bmp.h
		}
		cw, ch := x1-x0, y1-y0
		if cw < 2 || ch < 2 {
			continue
		}
		recW := int(math.Round(float64(cw)*48/float64(ch)/8)) * 8
		if recW < 8 {
			recW = 8
		}
		if recW > 3200 {
			recW = 3200
		}
		crop := &ocrBitmap{w: cw, h: ch, rgb: make([]byte, cw*ch*3)}
		for y := 0; y < ch; y++ {
			copy(crop.rgb[y*cw*3:(y+1)*cw*3], bmp.rgb[((y0+y)*bmp.w+x0)*3:((y0+y)*bmp.w+x1)*3])
		}
		recBitmap := resizeBitmap(crop, recW, 48)
		steps := recSteps(recW)
		recIn, err := ort.NewTensor(ort.NewShape(1, 3, 48, int64(recW)), recInputTensor(recBitmap))
		if err != nil {
			return nil, err
		}
		recOut, err := ort.NewTensor(ort.NewShape(1, int64(steps), int64(classes)), make([]float32, steps*classes))
		if err != nil {
			recIn.Destroy()
			return nil, err
		}
		runErr := rec.Run([]*ort.Tensor[float32]{recIn}, []*ort.Tensor[float32]{recOut})
		recIn.Destroy()
		if runErr != nil {
			recOut.Destroy()
			return nil, fmt.Errorf("OCR recognition failed: %w", runErr)
		}
		data := recOut.GetData()
		indices := make([]int, steps)
		for step := 0; step < steps; step++ {
			indices[step] = argmaxRow(data, step*classes, classes)
		}
		recOut.Destroy()
		text := decodeOcrText(indices, dict)
		if text == "" {
			continue
		}
		lines = append(lines, OcrLine{Text: text, X0: x0, Y0: y0, X1: x1, Y1: y1})
	}
	return lines, nil
}

// OcrImageCmd runs OCR on one image with the installed or named pair.
func (s *AppState) OcrImageCmd(path, generation, tier string) ([]OcrLine, error) {
	models := FetchOcrCatalog(s.ModelsRoot, false)
	if generation == "" || tier == "" {
		for _, model := range models {
			if ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier) {
				generation, tier = model.Generation, model.Tier
				break
			}
		}
	}
	if generation == "" || tier == "" {
		return nil, fmt.Errorf("No OCR model is installed")
	}
	if !ocrModelInstalled(s.ModelsRoot, generation, tier) {
		return nil, fmt.Errorf("OCR model %s %s is not installed", generation, tier)
	}
	lib, err := EnsureOnnxRuntime(s.ModelsRoot, nil)
	if err != nil {
		return nil, err
	}
	return OcrImageFile(path, ocrModelDir(s.ModelsRoot, generation, tier), lib)
}
