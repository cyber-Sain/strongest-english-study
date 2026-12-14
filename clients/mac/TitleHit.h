#ifndef SAIN_TITLE_HIT_H
#define SAIN_TITLE_HIT_H

// All positions use points from the upper left of the full-size content view.
// The first 82 points belong to the macOS traffic lights. Keep 5 points clear
// on the outer edges so that a resize never turns into a window drag.
typedef struct {
    double left, top, right, bottom;
} SainRect;

typedef struct {
    double viewWidth, titleHeight;
    SainRect navigation, tools;
    int measured;
} SainTitleLayout;

static inline int sainInside(SainRect r, double x, double y) {
    return x >= r.left - 2 && x <= r.right + 2 &&
           y >= r.top - 2 && y <= r.bottom + 2;
}

static inline int sainDraggable(SainTitleLayout layout, double width, double x, double y) {
    if (x < 82 || x >= width-5 || y < 5 || y >= 64) return 0;
    if (layout.measured && layout.titleHeight <= 0) return 0;
    double delta = width-layout.viewWidth;
    if (!layout.measured || delta < -1 || delta > 1) {
        // Before the first layout, or during live resize, use just the logo.
        return y < 43 && x < 116;
    }
    return y < layout.titleHeight &&
           !sainInside(layout.navigation, x, y) && !sainInside(layout.tools, x, y);
}
#endif
