package app

import "math"

const (
	panelWidth  = 344
	panelHeight = 468
)

// PanelOrigin places the panel inside one screen work area. Work values are
// logical points (x, y, width, height); centerX is the click anchor, or -1
// to fall back to the top-right tray corner.
func PanelOrigin(workX, workY, workW, workH, centerX float64) (float64, float64) {
	if centerX < 0 {
		centerX = workX + workW - 28.0
	}
	left := workX + 8.0
	right := workX + workW - panelWidth - 8.0
	lo := math.Min(left, right)
	hi := math.Max(left, right)
	x := math.Min(math.Max(centerX-panelWidth/2.0, lo), hi)

	top := workY + 6.0
	bottom := workY + workH - panelHeight - 8.0
	y := bottom
	if top+panelHeight <= workY+workH {
		y = top
	}
	return x, y
}
