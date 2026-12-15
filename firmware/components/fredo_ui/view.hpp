#pragma once
#include <lvgl.h>
#include <cstdint>

namespace fredo {
struct Raster;
const uint8_t *iconMask(const char *name);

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
    bool redraw(uint32_t now) const;
    void draw(Raster &r, lv_obj_t *canvas, uint32_t now, float opacity);
    bool touch(Touch event, float x, float y, uint32_t now);
    double value(const char *key) const;
    using Callback = void (*)(const char *key, int index, double value, void *context);
    Callback onChange = nullptr;
    void *context = nullptr;
    int page = 0, pages = 1, navigation = 0;

  private:
    struct Impl;
    Impl *impl = nullptr;
};
} // namespace fredo
