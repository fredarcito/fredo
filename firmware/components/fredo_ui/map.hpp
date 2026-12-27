#pragma once
#include "ui.hpp"
#include <memory>
#include <string>

namespace fredo {
struct Raster;
// The picture behind an answer about a place: a square JPEG, as big as the screen.
class Map {
  public:
    // From base64. False, and nothing to show, if it is not one that he can read.
    bool load(const char *text, size_t length);
    void clear() { pixels_.reset(); }
    bool shown() const { return bool(pixels_); }
    void paint(Raster &r, float alpha) const;

  private:
    struct Free { void operator()(void *p) const; };
    std::unique_ptr<Ui::Pixel[], Free> pixels_;
};
} // namespace fredo
