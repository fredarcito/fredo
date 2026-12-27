#pragma once
#include <lvgl.h>
#include <cstdint>
#include <string>
#include <vector>

namespace fredo {
struct Raster;
void drawWeatherSample(Raster &r, lv_obj_t *canvas, float x, float opacity, const char *city, const char *value);
const uint8_t *iconMask(const char *name);
// Width of a body text, and of the column where the mailbox writes: two buttons side by side.
float textWidth(const std::string &s);
constexpr float columnWidth = 257, boxPad = 12;

// A single live view. Parse on replacement only; update controls without rebuilding JSON.
class View {
  public:
    enum class Touch { Down, Move, Up };
    View() = default;
    View(const View &) = delete;
    View &operator=(const View &) = delete;
    ~View();
    bool load(const char *json, uint32_t now);
    bool setText(const char *key, const char *text);
    // The whole text of a cut title or text with "expand", for its "Ver más" panel.
    const char *cutText(const char *key) const;
    const char *prop(const char *key, const char *name) const;
#ifdef FREDO_FLOATING
    void measure(float &width, float &height) const;
#endif
    bool hasSky() const;
    bool hasDial() const; // it draws around the whole screen
    bool redraw(uint32_t now) const;
    void draw(Raster &r, lv_obj_t *canvas, uint32_t now, float opacity);
    bool touch(Touch event, float x, float y, uint32_t now);
    // The round button at a side of a timer that a finger holds (-1 or 1), or 0; and to forget it.
    int side() const;
    void letGo();
    double value(const char *key) const;
    // "Ver más": a panel over the view with the full text, scrolled by dragging and
    // closed by a tap (face.json components.*.expand).
    void expand(const char *text, bool keepScroll = false);
    void collapse();
    bool expanded() const { return open_; }
    void scroll(float delta);
    bool scrolling() const;
    // Where its list is, to load it again without a jump.
    float listAt() const;
    void listAt(float at);
    using Callback = void (*)(const char *key, int index, double value, void *context);
    Callback onChange = nullptr;
    void *context = nullptr;
    int page = 0, pages = 1, navigation = 0;
    // Only the head's band is being repainted: the content is still due.
    bool partial = false;

  private:
    struct Impl;
    Impl *impl = nullptr;
    std::string full_;
    bool open_ = false, panelDirty_ = false, dragged_ = false;
    // The full text, broken into lines once: painting only visits the ones that show.
    struct Line { uint32_t at, length; };
    std::vector<Line> lines_;
    std::string back_;
    bool held_ = false;
    // In the panel's units; after a flick it runs on to `goal_`.
    float scroll_ = 0, goal_ = 0, maxScroll_ = 0, dragY_ = 0, flick_ = 0;
    uint32_t dragAt_ = 0;
    int find(float x, float y) const;
    void drawPanel(Raster &r, lv_obj_t *canvas, float opacity);
};
} // namespace fredo
