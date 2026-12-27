#include "character.hpp"
#include "view.hpp"
#include "raster.hpp"
#include "write.hpp"
#include "pulse.hpp"
#include <src/libs/thorvg/rapidjson/document.h>
#include <src/libs/qrcode/qrcodegen.h>
#include <cstdio>
#include <new>

extern "C" {
LV_FONT_DECLARE(fredo22)
LV_FONT_DECLARE(fredo34)
LV_FONT_DECLARE(fredo48)
LV_FONT_DECLARE(fredo68)
LV_FONT_DECLARE(fredo86) // digits and a colon
LV_FONT_DECLARE(fredo108)
LV_FONT_DECLARE(fredo184) // the temperature: digits and a minus
}
namespace fredo {
namespace {
using Json = rapidjson::Value;
const Json none;
const Json &get(const Json &o, const char *key) {
    if (!o.IsObject())
        return none;
    auto i = o.FindMember(key);
    return i == o.MemberEnd() ? none : i->value;
}
bool eq(const char *a, const char *b) {
    return !std::strcmp(a, b);
}
const char *str(const Json &o, const char *key, const char *fallback = "") {
    const auto &v = get(o, key);
    return v.IsString() ? v.GetString() : fallback;
}
double num(const Json &o, const char *key, double fallback = 0) {
    const auto &v = get(o, key);
    return v.IsNumber() ? std::clamp(v.GetDouble(), -1.e12, 1.e12) : fallback;
}
int titleLines(const Json &p) { return std::clamp(int(num(p, "lines", 1)), 1, 3); }
int textLines(const Json &p);
bool flag(const Json &o, const char *key) {
    const auto &v = get(o, key);
    return v.IsBool() && v.GetBool();
}
// A text's line limit: "lines" (1–8), two by default.
int textLines(const Json &p) {
    const double n = num(p, "lines", 2);
    return std::clamp(int(n), 1, 8);
}
int count(const Json &a) {
    return a.IsArray() ? int(a.Size()) : 0;
}
// "wide": a lone button as wide as two.
float buttonWidth(const Json &p, float w, int n) {
    return std::min(flag(p, "wide") ? columnWidth : 134.f, (w - 9 * (n - 1)) / n);
}
// A finger needs 7 mm: 64 of these units. Buttons answer in all their height.
constexpr float buttonRoom = 68, buttonLeast = 49;
float buttonHeight(float room) { return std::min(56.f, room - 9); }
// A timer's round buttons, from its middle.
constexpr float sideStep = 98, sideRadius = 31, mainRadius = 40;
constexpr Color white = paper, grey = 0x96c9e6, cyan = popAqua, mint = 0x58e5b4, coral = popCoral,
                purple = 0xb7b0db, gold = popGold, track = 0x294251;
constexpr Color palette[] = {cyan, mint, 0x678fb0, purple, gold, coral};
Color tone(const Json &p, Color fallback = cyan) {
    auto t = str(p, "tone");
    return eq(t, "good")      ? mint
           : eq(t, "bad")     ? coral
           : eq(t, "neutral") ? grey
           : eq(t, "info")    ? cyan
           : eq(t, "warm")    ? gold
                              : fallback;
}
constexpr const char *types[] = {
    "stack",        "center",    "ring",     "list",    "title",     "label",    "text",     "number",
    "delta",        "sparkline", "tag",      "buttons", "icon",      "monogram", "row",      "panel",
    "progressRing", "gauge",     "counter",  "timer",   "toggle",    "slider",   "barChart", "donutChart",
    "calendar",     "timeline",  "carousel", "qrCode",  "checklist", "waveform", "clock",
    "character"};
enum Kind {
    Stack,
    Center,
    Ring,
    List,
    Title,
    Label,
    Text,
    Number,
    Delta,
    Sparkline,
    Tag,
    Buttons,
    Icon,
    Monogram,
    Row,
    Panel,
    Progress,
    Gauge,
    Counter,
    Timer,
    Toggle,
    Slider,
    Bars,
    Donut,
    Calendar,
    Timeline,
    Carousel,
    QR,
    Checklist,
    Wave,
    Clock,
    Character // Settings only: the portrait and its colors
};
struct Box {
    float x, y, w, h;
    bool contains(float px, float py) const {
        return std::abs(px - x) <= w / 2 && std::abs(py - y) <= h / 2;
    }
};
struct Node {
    const char *key = nullptr;
    const Json *props = nullptr;
    Kind type = Stack;
    int n = 0;
    uint8_t child[24]{}; // Indices into nodes[32]. Fits in the old eight-int allocation.
    float height = 0;
    bool alignStart = false, cut = false;
    Box box{};
    double value = 0;
    uint32_t tick = 0;
    bool running = false;
    int code = -1;
};
// "15:00" in minutes, or -1.
int minutes(const char *s) {
    for (int i = 0; i < 5; ++i)
        if (i == 2 ? s[i] != ':' : s[i] < '0' || s[i] > '9')
            return -1;
    const int h = (s[0] - '0') * 10 + s[1] - '0', m = (s[3] - '0') * 10 + s[4] - '0';
    return s[5] || h > 23 || m > 59 ? -1 : h * 60 + m;
}
// Two centered rows of colors, wide enough apart for a finger.
Box swatch(const Box &b, int i) {
    const int first = (characterColors() + 1) / 2, row = i >= first;
    const int count = row ? characterColors() - first : first;
    return {b.x + ((row ? i - first : i) - (count - 1) * .5f) * 64, b.y + b.h / 2 - 90 + row * 60, 48, 48};
}
// A slider with an icon at its left: its track, and how far from the middle.
constexpr struct { float span, shift; } thick{180, 14};
constexpr int qrBytes = qrcodegen_BUFFER_LEN_FOR_VERSION(6);
constexpr int heights[] = {0,   0,   244, 0,  37,  26, 48, 70,  29,  77,  32,  68,  48,  48,  65,
                           174, 126, 170, 91, 168, 60, 78, 150, 172, 221, 182, 165, 188, 182, 109, 78,  230};
static_assert(std::size(types) == std::size(heights));
} // namespace
} // namespace fredo
namespace fredo {
namespace {
int monthDays(int y, int m) {
    constexpr int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    return days[m - 1] + (m == 2 && y % 4 == 0 && (y % 100 != 0 || y % 400 == 0));
}
int firstDay(int year, int month) {
    constexpr int offset[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
    int y = year - (month < 3);
    return (y + y / 4 - y / 100 + y / 400 + offset[month - 1]) % 7;
}
int integer(const Json &o, const char *key, int fallback = 0) {
    return int(std::clamp(num(o, key, fallback), -1000000., 1000000.));
}
float gap(const Json &p) {
    return eq(str(p, "gap"), "sm") ? 5 : eq(str(p, "gap"), "lg") ? 16 : 9;
}
struct Painter {
    Raster &r;
    lv_obj_t *canvas;
    float alpha, progress;
    uint32_t now;
    float clipTop = 0, clipBottom = 404;
    float below = 0; // how far under its place a page still is, as it comes in
    Color ink(Color c) { return mix(0, c, alpha); }
    // Whether a row this tall shows in the stripe. The dry run visits them all.
    bool shows(float y, float half) const {
        return r.dry || r.layout || ((y + half) * k >= r.clip.y0 && (y - half) * k <= r.clip.y1);
    }
    void pill(float x, float y, float w, float h, Color c) {
        if (w < h || h < 1)
            return;
        const float radius = h / 2;
        const float a = x - w / 2 + radius, b = x + w / 2 - radius;
        r.circle(a, y, radius, ink(c));
        r.circle(b, y, radius, ink(c));
        const auto solid = pack(ink(c));
        const int left = int(a * k + .5f), right = int(b * k + .5f);
        for (int j = std::max(r.clip.y0, int((y - radius) * k + .5f));
             j < std::min(r.clip.y1, int((y + radius) * k + .5f)); ++j)
            r.span(j, left, right, solid);
    }
    // A rounded rectangle (a pill when the radius is half the height).
    void box(float x, float y, float w, float h, float radius, Color c) {
        radius = std::min(radius, h / 2);
        // On whole pixels, so its corners and its sides meet.
        auto snap = [](float v) { return std::floor(v * k + .5f) / k; };
        const float x0 = snap(x - w / 2), x1 = snap(x + w / 2), y0 = snap(y - h / 2), y1 = snap(y + h / 2);
        for (float cx : {x0 + radius, x1 - radius})
            for (float cy : {y0 + radius, y1 - radius})
                r.circle(cx, cy, radius, ink(c));
        const auto solid = pack(ink(c));
        auto fill = [&](float a, float b, float t, float d) {
            const int l = int(a * k + .5f), rr = int(b * k + .5f);
            for (int j = std::max(r.clip.y0, int(t * k + .5f)); j < std::min(r.clip.y1, int(d * k + .5f)); ++j)
                r.span(j, l, rr, solid);
        };
        fill(x0 + radius, x1 - radius, y0, y1);
        fill(x0, x1, y0 + radius, y1 - radius);
    }
    // Draws s in up to `lines` lines, cut with "...". With `more`, a cut text ends with
    // "… more" in the accent color instead. Returns whether the text was cut.
    bool text(const char *s, float x, float y, float width, Color color = white, int size = 22,
              lv_text_align_t align = LV_TEXT_ALIGN_CENTER, int lines = 1, bool recolor = false,
              const char *more = nullptr) {
        if (!s || !*s || width < 4)
            return false;
        const lv_font_t *font = size >= 86   ? &fredo86
                                : size >= 68 ? &fredo68
                                : size >= 48 ? &fredo48
                                : size >= 34 ? &fredo34
                                             : &fredo22;
        int limit = int(width * k);
        // Fitting measures the text many times and every stripe asks again: remember it.
        struct Fit {
            uint32_t key = 0;
            const lv_font_t *font = nullptr;
            int n = 0, height = 0;
            bool cut = false, plain = false;
        };
        static Fit fits_[64];
        uint32_t key = 2166136261u;
        auto hash = [&key](uint32_t v) { key = (key ^ v) * 16777619u; };
        for (const char *c = s; *c; ++c)
            hash(uint8_t(*c));
        for (const char *c = more ? more : ""; *c; ++c)
            hash(uint8_t(*c));
        for (uint32_t v : {uint32_t(limit), uint32_t(size), uint32_t(lines), uint32_t(recolor), uint32_t(more != nullptr)})
            hash(v);
        key |= 1;
        Fit &fit = fits_[(key >> 8) % std::size(fits_)];
        if (fit.key == key) {
            const int above = int(y * k) - fit.height / 2;
            if (above >= r.clip.y1 || above + fit.height <= r.clip.y0)
                return fit.cut;
        }
        // Room for 8 lines of accented text; a longer one counts as cut.
        char buf[1024];
        const size_t length = std::strlen(s);
        const bool overflow = length >= sizeof buf;
        std::memcpy(buf, s, std::min(length, sizeof buf - 1));
        buf[std::min(length, sizeof buf - 1)] = 0;
        lv_point_t dim;
        const auto flags = recolor ? LV_TEXT_FLAG_RECOLOR : LV_TEXT_FLAG_NONE;
        auto measure = [&]() { lv_text_get_size(&dim, buf, font, 0, 0, limit, flags); };
        const bool known = fit.key == key;
        if (known) {
            font = fit.font;
            dim.y = fit.height;
        } else {
            measure();
            if (lines == 1 && dim.y > font->line_height && font != &fredo22) {
                font = font == &fredo86 ? &fredo68 : font == &fredo68 ? &fredo48 : font == &fredo48 ? &fredo34 : &fredo22;
                measure();
            }
        }
        int n = int(strlen(buf));
        const bool cut = known ? fit.cut : overflow || dim.y > lines * font->line_height;
        char tail[64] = "...";
        if (cut && more && *more) {
            // LVGL colors "#rrggbb text#": drop '#' from the text itself.
            char *o = buf;
            for (const char *i = buf; *i; ++i)
                if (*i != '#')
                    *o++ = *i;
            *o = 0;
            n = int(strlen(buf));
            (Write(tail) << "…  ").colored(ink(cyan), more);
            recolor = true;
        }
        const auto cutFlags = recolor ? LV_TEXT_FLAG_RECOLOR : LV_TEXT_FLAG_NONE;
        auto fits = [&]() {
            lv_text_get_size(&dim, buf, font, 0, 0, limit, cutFlags);
            return dim.y <= lines * font->line_height;
        };
        if (cut && known)
            Write(buf + fit.n, sizeof(buf) - fit.n) << tail;
        else if (cut) {
            // The longest beginning that fits with its tail. Halving: letter by letter, a long
            // answer took the board most of a second.
            auto whole = [&](int at) {
                while (at > 0 && (buf[at] & 0xc0) == 0x80) --at;
                while (at > 0 && buf[at - 1] == ' ') --at;
                return at;
            };
            int low = 0, high = n; // low fits, high does not
            while (high - low > 1) {
                const int middle = (low + high) / 2, at = whole(middle);
                char under[sizeof tail];
                const size_t room = std::min(sizeof under, sizeof(buf) - size_t(at));
                std::memcpy(under, buf + at, room);
                Write(buf + at, sizeof(buf) - at) << tail;
                (fits() ? low : high) = middle;
                std::memcpy(buf + at, under, room);
            }
            n = whole(low);
            Write(buf + n, sizeof(buf) - n) << tail;
            fits();
        }
        // Stripes only read what the dry run fitted: both cores paint them.
        const bool plain = known ? fit.plain : !recolor && plainText(buf, font);
        if (!known && (r.dry || r.layout))
            fit = {key, font, n, dim.y, cut, plain};
        if (r.dry)
            return cut;
        lv_draw_label_dsc_t d;
        lv_draw_label_dsc_init(&d);
        d.text = buf;
        d.font = font;
        d.align = align;
        d.color = lv_color_hex(ink(color));
        d.flag = cutFlags;
        const int left = int((x - width / 2) * k), top = int(y * k) - dim.y / 2;
        lv_area_t area{left, top, left + limit - 1, top + dim.y - 1};
#ifndef FREDO_FLOATING
        if (plain) {
            inkText(r, d, area, int(clipTop * k), int(clipBottom * k));
            return cut;
        }
#endif
        TextLayer ink_(r, canvas);
        ink_.clip({0, int(clipTop * k), Ui::size - 1, int(clipBottom * k) - 1});
        lv_draw_label(&ink_.layer, &d, &area);
        return cut;
    }
    void icon(const char *name, float x, float y, float size, Color c) {
        if (auto *mask = iconMask(name))
            r.mask(mask, x, y, size, ink(c));
        else
            text("?", x, y, size, grey);
    }
    void arc(float x, float y, float radius, float start, float end, float w, Color c) {
        if (end > start)
            r.arc(x, y, radius, start, end, w, ink(c));
    }
    // How much of a ring, or of a part of one, is in color. The track only fills the rest.
    void gauge(float x, float y, float radius, float start, float span, float ratio, Color c) {
        arc(x, y, radius, start + span * ratio, start + span, 2, track);
        arc(x, y, radius, start, start + span * ratio, 2, c);
    }
    // The edge of the screen as a clock's face, with a dot at the hour. The head covers the
    // top: no marks there, and the dot goes right under it.
    void dial(int at, bool paged, Color c) {
        constexpr float top = 80, under = 74;
        for (int i = 0; i < 60; ++i) {
            const float a = i * pi / 30 - pi / 2, dx = std::cos(a), dy = std::sin(a);
            if (202 + 189 * dy < top || (paged && std::abs(a - pi / 2) < .5f)) // the pages' arc is there
                continue;
            const bool hour = i % 5 == 0;
            const float from = hour ? 178 : 184;
            line(202 + from * dx, 202 + from * dy, 202 + 191 * dx, 202 + 191 * dy, hour ? 1.7f : 1.2f,
                 hour ? mix(track, grey, .5f) : track);
        }
        const float a = (at % 720) * pi / 360 - pi / 2;
        dot(202 + 180 * std::cos(a), std::max(under, 202 + 180 * std::sin(a)), 12.5f, c);
    }
    void dot(float x, float y, float radius, Color c) { r.circle(x, y, radius, ink(c)); }
    void line(float x, float y, float a, float b, float width, Color c) {
        r.line(x, y, a, b, width, ink(c));
    }
};
// Shared by generated number tiles and the launcher's offline example.
void skyNumber(Painter &g, float x, float y, float w, const char *sky, const char *value, bool landscape) {
    const float sunX = x + w/2 - 40;
    if (eq(sky,"sun")) {
        g.r.circle(sunX, y, 42, popGold, g.alpha);
    } else if (eq(sky,"moon")) {
        g.icon("moon",sunX,y,56,grey);
    } else {
        g.icon(eq(sky,"rain") ? "cloud-rain" : "cloud",sunX,y,56,grey);
    }
    // Keep the landscape inside the right side of the weather tile.
    // Cover the base of the sun, leaving the condition and range readable.
    if (landscape && w > 220) {
        const float left = x + 14, right = x + w/2;
        const float bottom = (y + 60) * k;
        for (int i = std::max(0, int(left*k)); i < std::min(float(Ui::size), right*k); ++i) {
            const float u = sat((i/k - left) / (right - left));
            const float back = (y + 60 - 44*smooth((u-.22f)*1.8f) + 14*smooth((u-.8f)*5)) * k;
            const float front = (y + 60 - 36*smooth(u*4) + 36*smooth((u-.25f)/.75f)) * k;
            const float top = std::min(back,front);
            for (int j = std::max(g.r.clip.y0,int(top)); j < std::min(float(g.r.clip.y1),bottom); ++j) {
                const Color hill = mix(0x00afa7, popCoral, j+.5f-front);
                g.r.pixel(i,j,hill,g.alpha*sat(j+.5f-top)*sat(bottom-j));
            }
        }
    }
    g.text(value,x-42,y,w-84,white,68,LV_TEXT_ALIGN_LEFT);
}

// The weather fills the round screen: the sky of that moment, two hills and the temperature,
// very large (design/clima-propuestas.png, B).
struct Weather {
    const char *place = "", *sky = "", *condition = "", *range = "", *source = "";
    double value = 0;
};
// How far down each hill begins at every column, in 1/64 of a pixel.
FREDO_LARGE uint16_t hills[2][Ui::size];
void raiseHills() {
    if (hills[0][0]) return;
    // As drawn, on 466: a hill of two curves and the one in front, of one.
    constexpr Point far[] = {{0, 352}, {90, 300}, {170, 332}, {250, 356}, {330, 378}, {400, 330}, {466, 340}};
    constexpr Point near[] = {{0, 398}, {120, 352}, {260, 372}, {466, 408}};
    auto raise = [](uint16_t *to, const Point *p, int curves) {
        constexpr int steps = 48;
        int column = 0;
        Point last = p[0];
        for (int c = 0; c < curves; ++c, p += 3)
            for (int s = 1; s <= steps; ++s) {
                const float t = float(s) / steps, u = 1 - t;
                const float a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
                const Point at{a * p[0].x + b * p[1].x + d * p[2].x + e * p[3].x, a * p[0].y + b * p[1].y + d * p[2].y + e * p[3].y};
                for (constexpr float scale = Ui::size / 466.f; column < Ui::size && column <= at.x * scale; ++column)
                    to[column] = uint16_t(lerp(last.y, at.y, sat((column / scale - last.x) / std::max(.01f, at.x - last.x))) * scale * 64);
                last = at;
            }
        for (; column < Ui::size; ++column) to[column] = uint16_t(last.y * Ui::size / 466 * 64);
    };
    raise(hills[1], near, 1);
    raise(hills[0], far, 2);
}
FREDO_HOT void paintHills(Raster &r, Color back, Color front) {
    const auto far = pack(back), near = pack(front);
    for (int j = std::max(r.clip.y0, int(300 * Ui::size / 466)); j < r.clip.y1; ++j) {
        const int pad = corners.pad[j], low = (j + 1) * 64;
        auto *row = r.data + j * r.stride;
        for (int i = std::max(pad, r.clip.x0), end = std::min(Ui::size - pad, r.clip.x1); i < end; ++i) {
            const int b = low - hills[1][i];
            if (b >= 64) { row[i] = near; continue; }
            const int a = low - hills[0][i];
            if (a >= 64) row[i] = far;
            else if (a > 0) r.blend256(i, j, back, unsigned(a) * 4);
            if (b > 0) r.blend256(i, j, front, unsigned(b) * 4);
        }
    }
}
void crescent(Raster &r, float x, float y, float radius, Color c) {
    if (!r.covers((x - radius) * k, (y - radius) * k, (x + radius) * k, (y + radius) * k)) return;
    x *= k, y *= k, radius *= k;
    const float cx = x + radius * .52f, cy = y - radius * .3f, cut = radius * .86f;
    for (int j = std::max(r.clip.y0, int(y - radius)); j < std::min(r.clip.y1, int(y + radius) + 2); ++j)
        for (int i = std::max(r.clip.x0, int(x - radius)); i < std::min(r.clip.x1, int(x + radius) + 2); ++i)
            r.pixel(i, j, c, sat(radius + .5f - std::hypot(i - x, j - y)) * sat(std::hypot(i - cx, j - cy) - cut + .5f));
}
void cloud(Painter &g, float x, float y, float size, Color c) {
    g.dot(x - 22 * size, y + 5 * size, 17 * size, c);
    g.dot(x + 2 * size, y - 9 * size, 24 * size, c);
    g.dot(x + 28 * size, y + 5 * size, 16 * size, c);
    g.box(x + 3 * size, y + 10 * size, 50 * size, 23.6f * size, 1, c);
}
void paintWeather(Painter &g, const Weather &w) {
    auto &r = g.r;
    struct Tones { Color air, back, front; };
    const bool sun = eq(w.sky, "sun"), moon = eq(w.sky, "moon"), rain = eq(w.sky, "rain");
    const Tones tones = sun ? Tones{0x1b6f9e, 0x2f9e7f, 0x1f7a66} : moon ? Tones{0x0b1c3a, 0x123150, 0x0a2138}
                      : rain ? Tones{0x22415a, 0x1c5a63, 0x123f49} : Tones{0x3d6680, 0x2f7377, 0x20595e};
    const float up = 34 * (1 - g.progress); // the sun and the moon rise as it opens
    if (!r.dry)
        for (int j = r.clip.y0; j < r.clip.y1; ++j)
            r.span(j, corners.pad[j], Ui::size - corners.pad[j], pack(g.ink(tones.air)));
    if (sun) g.dot(305, 276 + up, 54, popGold);
    else if (moon) {
        constexpr float stars[][3] = {{80, 130, 2.6f}, {336, 153, 3}, {57, 205, 2.1f}, {303, 104, 2.1f}, {102, 260, 2.3f}, {349, 217, 1.9f}};
        for (auto &s : stars) g.dot(s[0], s[1], s[2], 0xcfe4ff);
        crescent(r, 309, 253 + up, 37, g.ink(0xffe9a8));
    } else if (rain) {
        const Color drop = g.ink(mix(tones.air, 0x6fc6dd, .55f));
        for (int i = 0; i < 22; ++i) {
            const float x = float(i * 72 % 381 + 14), y = float(95 + i * 119 % 208);
            r.line(x, y, x - 5, y + 17, 2.1f, drop);
        }
        cloud(g, 303, 260, 1.1f, 0x5d8299);
    } else {
        cloud(g, 303, 262, 1.25f, 0x7d9fb2);
        cloud(g, 92, 276, .8f, 0x5f879d);
    }
    if (!r.dry) paintHills(r, g.ink(tones.back), g.ink(tones.front));
    g.text(w.place, 202, 99, 250, 0xffffff, 34);
    g.text(w.condition, 202, 333, 290, 0xffffff, 34);
    // How old it is, when it is: an old one must not pass for a new one.
    const char *old = std::strstr(w.source, "hace ");
    char range[96];
    Write(range) << w.range << (old && *w.range ? " · " : "") << (old ? old : "");
    g.text(range, 202, 361, 250, 0xffffff, 22);
    // The number, and its degree as a ring.
    char digits[12];
    Write(digits) << int(std::lround(std::clamp(w.value, -999., 999.)));
    float em = 184 * Ui::size / 466.f / k, tight = em * .035f;
    const lv_font_t *font = &fredo184;
    auto advance = [&](const char *c) { return lv_font_get_glyph_width(font, uint8_t(*c), 0) / k - tight; };
    auto measure = [&] { float all = 0; for (const char *c = digits; *c; ++c) all += advance(c); return all; };
    float wide = measure();
    if (wide > 282) // -100, or a kelvin
        em *= 108 / 184.f, tight = em * .035f, font = &fredo108, wide = measure();
    const float middle = 190, x = 202 - em * .06f;
    if (r.dry) return;
    // Its digits, not its line, in the middle: they are .7 em tall.
    const int top = int((middle + em * .35f) * k) - (font->line_height - font->base_line);
    float at = x - wide / 2;
    for (const char *c = digits; *c; at += advance(c++)) {
        const char one[] = {*c, 0};
        lv_draw_label_dsc_t d;
        lv_draw_label_dsc_init(&d);
        d.text = one;
        d.font = font;
        d.color = lv_color_hex(g.ink(0xffffff));
        const lv_area_t area{int(at * k), top, int(at * k) + int(em * k), top + font->line_height - 1};
#ifndef FREDO_FLOATING
        if (plainText(one, font)) {
            inkText(r, d, area, 0, Ui::size);
            continue;
        }
#endif
        TextLayer layer(r, g.canvas);
        lv_draw_label(&layer.layer, &d, &area);
    }
    r.ring(x + wide / 2 + em * .12f, middle - em * .27f, em * .078f, em * .056f, g.ink(0xffffff));
}

// Group quantities from four digits (7.400). Calendar years use their own formatter.
void formatNumber(char *out, size_t size, double v, int decimals, bool trim) {
    char raw[48];
    Write(raw).fixed(v, decimals);
    if (trim && std::strchr(raw, '.')) {
        char *end = raw + std::strlen(raw);
        while (end[-1] == '0') --end;
        if (end[-1] == '.') --end;
        *end = 0;
    }
    const char *s = raw;
    Write to(out, size);
    if (*s == '-') to << *s++;
    const char *dot = std::strchr(s, '.');
    const size_t whole = dot ? size_t(dot - s) : std::strlen(s);
    for (size_t i = 0; i < whole; i++) {
        to << s[i];
        const size_t left = whole - i - 1;
        if (whole >= 4 && left && left % 3 == 0) to << '.';
    }
    if (dot) to << ',' << dot + 1;
}
} // namespace
void drawWeatherSample(Raster &r, lv_obj_t *canvas, float x, float opacity, const char *city, const char *value) {
    Painter g{r, canvas, opacity, 1, 0};
    const float w = r.layout ? 266 : 288;
    g.text(city, x, 127, w, paper, 34, LV_TEXT_ALIGN_LEFT);
    skyNumber(g, x, 184, w, "sun", value, true);
    g.text("Despejado", x, 241, w, popAqua, 22, LV_TEXT_ALIGN_LEFT);
    g.text("Máx. 33° · Mín. 22°", x, 278, w, paper, 22, LV_TEXT_ALIGN_LEFT);
}

float textWidth(const std::string &s) {
    lv_point_t dim;
    lv_text_get_size(&dim, s.c_str(), &fredo22, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    return dim.x / k;
}

struct View::Impl {
    rapidjson::MemoryPoolAllocator<> pool{4096};
    rapidjson::Document doc{&pool};
    Node nodes[32]{};
    int used = 0, codes = 0, held = -1;
    float buttons = buttonRoom; // less where a page is too full
    float pressX = 0, pressY = 0;
    int pressed = 0; // which round button of a timer: -1, 1, or its middle
    uint8_t qr[2][qrBytes]{};
    uint32_t start = 0, last = 0;
    bool dirty = true, skyVisible = false;
    int scene = -1; // the temperature of a weather that fills the screen
    float lit = 0, risen = 0; // how far it is into opening
    bool odd = false;
    Node *list = nullptr;
    float target = 0, limit = 0, lastY = 0, velocity = 0;
    uint32_t moved = 0;
    bool tracking = false, dragging = false;
    int add(const char *id, int depth) {
        if (used >= 32 || depth > 4 || !*id)
            return -1;
        for (int i = 0; i < used; i++)
            if (eq(nodes[i].key, id))
                return -1;
        const auto &el = get(get(doc, "elements"), id), &p = get(el, "props"),
                   &children = get(el, "children");
        const auto name = str(el, "type");
        int type = 0;
        while (type < int(std::size(types)) && !eq(types[type], name))
            ++type;
        if (type == int(std::size(types)) || !(p.IsNull() || p.IsObject()) ||
            !(children.IsNull() || children.IsArray()))
            return -1;
        int index = used++;
        auto &node = nodes[index];
        node.key = id;
        node.type = Kind(type);
        node.props = &p;
        node.n = count(children);
        node.height = heights[type];
        node.value = type == List ? 0 : num(p, "value");
        const auto &items = get(p, "items");
        const int n = count(items);
        if (type <= List) {
            const bool scrollable = type == List && flag(p, "scrollable");
            if (node.n < 1 || node.n > (scrollable ? 24 : type == List ? 3 : type == Ring ? 8 : 6))
                return -1;
            bool horizontal = type == Stack && eq(str(p, "direction"), "row");
            for (int i = 0; i < node.n; i++) {
                const auto &key = children[unsigned(i)];
                if (!key.IsString())
                    return -1;
                int child = add(key.GetString(), depth + 1);
                if (child < 0)
                    return -1;
                if (scrollable && nodes[child].type != Row)
                    return -1;
                node.child[i] = uint8_t(child);
                if (scrollable) nodes[child].height = 58;
                if (horizontal && nodes[child].type == Progress && !flag(*nodes[child].props, "goal"))
                    nodes[child].height = 110; // a small ring and its words

                if (!horizontal && type != Ring && !eq(str(p, "align"), "center"))
                    nodes[child].alignStart = true;
                if (type == Ring && nodes[child].height > 76)
                    return -1;
                if (type != Ring && (!scrollable || i < 3))
                    node.height = horizontal ? std::max(node.height, nodes[child].height)
                                             : node.height + nodes[child].height + (i ? gap(p) : 0);
            }
            // A timer draws along the rim: what goes with it stays in the middle.
            for (int i = 0; i < node.n; ++i)
                if (nodes[node.child[i]].type == Timer)
                    for (int j = 0; j < node.n; ++j) nodes[node.child[j]].alignStart = false;
            if (scrollable && node.n > 3) {
                if (list) return -1;
                list = &node;
                limit = (58 + gap(p)) * (node.n - 3);
            }
        } else if (node.n)
            return -1;
        if ((type == Title || type == Text || type == Label || type == Tag || type == Monogram) &&
            !*str(p, "text"))
            return -1;
        if ((type == Number || type == Delta) && !get(p, "value").IsNumber())
            return -1;
        if (type == Icon && !*str(p, "name"))
            return -1;
        if (type == Row && !*str(p, "title"))
            return -1;
        if (type == Title && eq(str(p, "size"), "lg")) node.height = 51;
        else if (type == Title && eq(str(p, "size"), "xl")) node.height = 78; // digits and a colon
        else if (type == Title) node.height += 30 * (titleLines(p) - 1);
        if (type == Clock && (node.value = minutes(str(p, "time"))) < 0)
            return -1;
        if (type == Number) {
            node.height = eq(str(p, "size"), "sm") ? 36 : eq(str(p, "size"), "md") ? 51 : 70;
            skyVisible |= node.height >= 60 && *str(p, "sky");
            // The sky art reaches 42 above the value (the sun) and 60 below (the hills):
            // reserve all of it so the next element starts below the hills.
            if (node.height >= 60 && *str(p, "sky")) node.height = 104;
        }
        if (type == Icon || type == Monogram)
            node.height = eq(str(p, "size"), "sm") ? 28 : eq(str(p, "size"), "lg") ? 62 : 44;
        // A short text fits one line, unless it breaks its own line (the mailbox's pages).
        if (type == Text && (strlen(str(p, "text")) <= 23 || num(p, "lines") == 1) && !strchr(str(p, "text"), '\n'))
            node.height = 28;
        else if (type == Text && textLines(p) > 2)
            node.height = 24 * textLines(p); // "lines": a longer text, 24 per line like the default two
        // "box": what an agent asks permission for, as wide as the two buttons under it.
        if (type == Text && flag(p, "box"))
            node.height = 24 * std::clamp(int(num(p, "lines", 1)), 1, 8) + 14;
        // A host's text field (the Mac pet's composer): only the pill; the host types over it.
        if (type == Text && flag(p, "field"))
            node.height = 40 + 24 * std::clamp(int(num(p, "rows")) - 1, 0, 4);
        if (type == Buttons || type == Checklist || type == Timeline || type == Carousel || type == Panel) {
            if (n < 1 || n > (type == Carousel ? 8 : 3))
                return -1;
            for (const auto &v : items.GetArray())
                if (!v.IsString() && !v.IsObject())
                    return -1;
            if (type == Checklist || type == Timeline)
                node.height = 58 * n;
            if (type == Panel)
                node.height = 39 * n + (*str(p, "title") ? 49 : 16);
            if (type == Buttons) {
                for (const auto &v : items.GetArray())
                    if ((n == 3 && *str(v, "label") && !flag(p, "round")) || (!*str(v, "label") && !*str(v, "icon")))
                        return -1;
                node.value = -1;
            }
            if (type == Checklist) {
                node.value = 0;
                for (int i = 0; i < n; i++)
                    if (flag(items[unsigned(i)], "checked"))
                        node.value += 1 << i;
            }
            if (type == Carousel)
                node.value = 0;
        }
        if (type == Sparkline || type == Bars || type == Donut || type == Wave) {
            const auto &a = get(p, type == Sparkline ? "points" : "values");
            if (count(a) < (type == Sparkline ? 2 : 1) || count(a) > (type == Bars    ? 12
                                                                      : type == Donut ? 6
                                                                                      : 120))
                return -1;
            double sum = 0;
            for (auto &v : a.GetArray()) {
                if (!v.IsNumber() || std::abs(v.GetDouble()) > 1.e9 ||
                    (type == Donut && v.GetDouble() <= 0))
                    return -1;
                sum += v.GetDouble();
            }
            if (type == Donut && sum <= 0)
                return -1;
        }
        if (type == Slider || type == Counter || type == Progress || type == Gauge) {
            double lo = num(p, "min", 0), hi = num(p, "max", 100);
            if (hi <= lo || num(p, "step", 1) < 1.e-6)
                return -1;
            node.value = std::clamp(node.value, lo, hi);
        }
        if (type == Progress && flag(p, "goal")) node.height = 186;
        if (type == Buttons) node.height = flag(p, "round") ? 98 : buttons;
        if (type == Timer && num(p, "of")) node.height += 18;
        if (type == Timer && !*str(p, "left")) node.height += 26;
        if (type == Slider && *str(p, "icon")) node.height = 44;
        if (type == Progress && flag(p, "battery")) node.height = flag(p, "big") ? 172 : 86;
        if (type == Toggle)
            node.value = flag(p, "value");
        if (type == Calendar) {
            int m = integer(p, "month"), y = integer(p, "year");
            if (m < 1 || m > 12 || y < 1900 || y > 9999)
                return -1;
            node.value = std::clamp(integer(p, "day", 1), 1, monthDays(y, m));
        }
        if (type == Timer) {
            node.value = num(p, "seconds");
            if (node.value <= 0 || node.value > 86400)
                return -1;
            node.value = std::clamp(num(p,"remaining",node.value),0.,node.value);
            node.running = flag(p, "running");
            node.tick = start;
        }
        if (type == Wave) {
            node.running = !flag(p, "paused");
            node.value = node.running;
        }
        if (type == QR) {
            if (codes >= 2 || !*str(p, "text"))
                return -1;
            uint8_t scratch[qrBytes];
            node.code = codes++;
            auto encode = [&](qrcodegen_Ecc correction) {
                return qrcodegen_encodeText(str(p, "text"), scratch, qr[node.code], correction, 1, 6,
                                            qrcodegen_Mask_AUTO, true);
            };
            // A long Wi-Fi key only fits with less correction.
            if (!encode(qrcodegen_Ecc_MEDIUM) && !encode(qrcodegen_Ecc_LOW))
                return -1;
        }
        return index;
    }
    // A place, its temperature with a sky and what goes with them: nothing else, or it is a card.
    int findScene() const {
        int found = -1;
        for (int i = 0; i < used; ++i) {
            const auto &n = nodes[i];
            if (n.type == Number && *str(*n.props, "sky") && found < 0) found = i;
            else if (i ? n.type != Title && n.type != Tag && n.type != Text && n.type != Label : n.type != Center) return -1;
        }
        return used <= 6 ? found : -1;
    }
    Weather weather() const {
        Weather w;
        const auto &number = *nodes[scene].props;
        w.sky = str(number, "sky"), w.value = nodes[scene].value, w.range = str(number, "range");
        for (int i = 1; i < used; ++i) {
            const char *words = str(*nodes[i].props, "text");
            if (nodes[i].type == Title) w.place = words;
            else if (nodes[i].type == Tag) w.condition = words;
            else if (nodes[i].type == Text && !*w.range) w.range = words;
            else if (nodes[i].type == Text) w.source = words;
        }
        return w;
    }
    void paint(Painter &g, int id, Box b);
};
View::~View() {
    delete impl;
}
bool View::hasSky() const {
    return impl && !open_ && impl->skyVisible;
}
bool View::load(const char *json, uint32_t now) {
    if (!json || strlen(json) > 8192)
        return false;
    auto *candidate = new (std::nothrow) Impl;
    if (!candidate)
        return false;
    candidate->start = now;
    auto &doc = candidate->doc;
    // A QR code's text is not to be read: it stays as it is.
    const std::string shown = strstr(json, "\"qrCode\"") ? json : readable(json);
    doc.Parse<rapidjson::kParseIterativeFlag | rapidjson::kParseValidateEncodingFlag>(shown.c_str());
    auto &elements = get(doc, "elements");
    auto place = [&] { return candidate->add(str(doc, "root"), 1) == 0; };
    bool good = !doc.HasParseError() && elements.IsObject() && elements.MemberCount() <= 32 && place();
    if (float over = good ? candidate->nodes[0].height - 300 : 0; over > 0) {
        // Too tall: its buttons give what it takes, down to the least.
        int rows = 0;
        for (int i = 0; i < candidate->used; ++i) rows += candidate->nodes[i].type == Buttons;
        if (rows) {
            candidate->buttons = std::max(buttonLeast, buttonRoom - std::ceil(over / rows));
            std::fill(std::begin(candidate->nodes), std::end(candidate->nodes), Node{});
            candidate->used = candidate->codes = 0;
            candidate->list = nullptr;
            candidate->skyVisible = false;
            good = place();
        }
    }
    if (!good || candidate->nodes[0].height > 300) {
        delete candidate;
        return false;
    }
    if ((candidate->scene = candidate->findScene()) >= 0) raiseHills();
    delete impl;
    impl = candidate;
    navigation = 0;
    return true;
}
bool View::setText(const char *key, const char *text) {
    if (!impl || std::strlen(text) > 12) return false;
    for (int i=0;i<impl->used;i++) {
        const auto &n = impl->nodes[i];
        if ((n.type == Title || n.type == Tag) && eq(n.key,key)) {
            impl->doc["elements"][key]["props"]["text"].SetString(text,impl->pool);
            impl->dirty = true;
            return true;
        }
    }
    return false;
}
const char *View::cutText(const char *key) const {
    if (!impl) return nullptr;
    for (int i=0;i<impl->used;i++) {
        const auto &n = impl->nodes[i];
        if ((n.type == Text || n.type == Title) && n.cut && eq(n.key,key))
            return str(*n.props, "text");
    }
    return nullptr;
}
const char *View::prop(const char *key, const char *name) const {
    for (int i = 0; impl && i < impl->used; i++)
        if (eq(impl->nodes[i].key, key)) return str(*impl->nodes[i].props, name);
    return "";
}
bool View::hasDial() const {
    for (int i = 0; impl && i < impl->used; i++)
        if (impl->nodes[i].type == Clock) return true;
    return false;
}
float View::listAt() const { return impl && impl->list ? impl->target : 0; }
void View::listAt(float at) {
    if (impl && impl->list) impl->list->value = impl->target = std::clamp(at, 0.f, impl->limit);
}
bool View::scrolling() const {
    if (open_) return goal_ != scroll_;
    return impl && impl->list && impl->target != impl->list->value;
}
bool View::redraw(uint32_t now) const {
    if (!impl)
        return false;
    if (scrolling()) return true;
    if (impl->dirty || panelDirty_ || now - impl->start < 480 || impl->last - impl->start < 480)
        return true;
    for (int i = 0; i < impl->used; i++) {
        auto &n = impl->nodes[i];
        if (n.running && now - impl->last >= (n.type == Wave ? 33u : 200u))
            return true;
    }
    return false;
}
double View::value(const char *key) const {
    if (impl)
        for (int i = 0; i < impl->used; i++)
            if (eq(key, impl->nodes[i].key))
                return impl->nodes[i].value;
    return 0;
}

void View::Impl::paint(Painter &g, int id, Box b) {
    Node &node = nodes[id];
    // The dry run placed everything: a stripe skips what it does not show.
    if (!g.r.dry && !g.r.layout && (node.box.y + node.box.h / 2 + 14) * k < g.r.clip.y0)
        return;
    if (!g.r.dry && !g.r.layout && (node.box.y - node.box.h / 2 - 14) * k > g.r.clip.y1)
        return;
    node.box = b;
    const auto &p = *node.props, &items = get(p, "items");
    const float x = b.x, y = b.y, w = b.w, h = b.h;
    const int n = count(items);
    const Color accent = tone(p);
    const char *unit = str(p, "unit");
    char buf[90];
    auto alignment = node.alignStart && node.type != Carousel && node.type != Gauge ? LV_TEXT_ALIGN_LEFT : LV_TEXT_ALIGN_CENTER;
    auto label = [&](const char *s, float cy, Color c = grey, int fs = 22) {
        g.text(s, x, cy, w, c, fs, alignment);
    };
    char digits[48];
    auto fmt = [&](double v, int decimals, bool trim = false) {
        formatNumber(digits, sizeof digits, v, decimals, trim);
        Write(buf) << str(p, "prefix") << digits << unit;
    };
    const float val = float(node.value), lo = float(num(p, "min")), hi = float(num(p, "max", 100));
    float pct = hi > lo ? sat((val - lo) / (hi - lo)) : 0;
    auto ratio = pct * g.progress;
    switch (node.type) {
    case Center:
    case Stack:
    case List: {
        bool row = node.type == Stack && eq(str(p, "direction"), "row");
        float space = gap(p), each = (w - space * (node.n - 1)) / node.n, top = y - h / 2;
        const bool scrolling = &node == list;
        if (scrolling) {
            const float thumb = h * 3 / node.n, bx = x + w / 2 - 4;
            const float at = top + (h - thumb) * val / limit;
            g.line(bx, top, bx, top + h, 1, track);
            g.line(bx, at, bx, at + thumb, 1.6f, cyan);
            g.clipTop = top;
            g.clipBottom = top + h;
            top -= val;
        }
        // The screen is round: every line gets the room of the narrowest, for one left edge.
        auto room = [&](float cy, float ch) {
            return std::min(w, std::max(158.f, 2 * std::sqrt(std::max(0.f, 194 * 194 - std::pow(std::abs(cy - g.below - 202) + ch / 2, 2.f)))));
        };
        float common = w;
        if (!row && !g.r.layout && !eq(str(p, "align"), "center")) {
            float at = top;
            for (int j = 0; j < node.n; j++) {
                const float ch = nodes[node.child[j]].height;
                common = std::min(common, room(at + ch / 2, ch));
                at += ch + space;
            }
            common = std::max(common, 236.f);
        }
        for (int j = 0; j < node.n; j++) {
            int id2 = node.child[j];
            float ch = nodes[id2].height;
            if (scrolling && (top + ch <= g.clipTop || top >= g.clipBottom)) {
                nodes[id2].box = {};
                top += ch + space;
                continue;
            }
            float cy = row ? y : top + ch / 2;
            float cw = row ? each : g.r.layout ? w : std::min(common, room(cy, ch));
            float cx = row ? x - w / 2 + each / 2 + j * (each + space) : x;
            if (scrolling) cw = w - 16;
            if (node.type == List && j && !flag(*nodes[id2].props, "rail") && top - space / 2 > g.clipTop)
                g.line(x - cw * .4f, top - space / 2, x + cw * .4f, top - space / 2, .65f, track);
            paint(g, id2, {cx, cy, cw, ch});
            if (scrolling) {
                auto &hit = nodes[id2].box;
                const float y0 = std::max(g.clipTop, top), y1 = std::min(g.clipBottom, top + ch);
                hit.y = (y0 + y1) / 2;
                hit.h = y1 - y0;
            }
            top += ch + space;
        }
        if (scrolling) { g.clipTop = 0; g.clipBottom = 404; }
        break;
    }
    case Ring: {
        int hub = flag(p, "hub") ? 1 : 0;
        for (int j = 0; j < node.n; j++) {
            int child = node.child[j];
            float a = -pi / 2 + 2 * pi * (j - hub) / std::max(1, node.n - hub);
            float radius = j < hub ? 0 : std::min(96.f, w * .32f);
            paint(g, child,
                  {x + radius * std::cos(a), y + radius * std::sin(a), j < hub ? 118.f : 76.f,
                   nodes[child].height});
        }
        break;
    }
    case Title:
    case Label:
    case Text:
        if (get(p, "battery").IsNumber()) {
            // The battery and the network, side by side and centered.
            const int level = integer(p, "battery");
            const char *name = str(p, "text");
            Write(buf) << level << " %";
            auto wide = [](const char *s) {
                lv_point_t size;
                lv_text_get_size(&size, s, &fredo22, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
                return size.x / k;
            };
            const float charge = level < 0 ? 0 : 42 + wide(buf) + 20, network = std::min(wide(name) + 2, 252 - charge);
            float left = x - (charge + 26 + network) / 2;
            if (level >= 0) {
                const Color ink = g.ink(flag(p, "low") ? coral : mint);
                const float l = left, t = y - 8, bw = 30, bh = 16, c = 5, line = 1.1f;
                for (float at : {t, t + bh}) g.r.line(l + c, at, l + bw - c, at, line, ink);
                for (float at : {l, l + bw}) g.r.line(at, t + c, at, t + bh - c, line, ink);
                g.r.arc(l + c, t + c, c, pi, 1.5f * pi, line, ink);
                g.r.arc(l + bw - c, t + c, c, 1.5f * pi, 2 * pi, line, ink);
                g.r.arc(l + bw - c, t + bh - c, c, 0, pi / 2, line, ink);
                g.r.arc(l + c, t + bh - c, c, pi / 2, pi, line, ink);
                g.r.line(l + bw + 3.5f, t + 6, l + bw + 3.5f, t + bh - 6, 1.5f, ink);
                g.r.line(l + 8, y, l + 8 + (bw - 16) * level / 100.f, y, 4, ink);
                g.text(buf, left + 42 + wide(buf) / 2, y, wide(buf) + 4, white);
                left += charge;
            }
            g.icon("wifi", left + 10, y, 20, cyan);
            g.text(name, left + 26 + network / 2, y, network, white);
            break;
        }
        if (node.type == Text && flag(p, "field")) {
            // A thin rim in the head's cyan, then the dark track: the host draws the text.
            const float width = std::min(w, 272.f);
            g.box(x, y, width + 3, node.height + 3, 18, mix(track, cyan, .35f));
            g.box(x, y, width, node.height, 17, track);
            break;
        }
        if (flag(p, "box")) {
            // Its lines come broken to fit (Robot::showMail), the last one maybe with its link.
            g.box(x, y, columnWidth, h, 13, track);
            char line[400];
            const char *more = str(p, "more");
            if (*more) (Write(line) << str(p, "text") << "  ").colored(g.ink(cyan), more);
            g.text(*more ? line : str(p, "text"), x, y, columnWidth - 2 * boxPad + 2, white, 22, LV_TEXT_ALIGN_LEFT,
                   std::clamp(int(num(p, "lines", 1)), 1, 8), *more);
            break;
        }
        if (*str(p, "more")) {
            // A cut text ends with its "Ver más" link, in the accent color.
            char line[300];
            (Write(line) << str(p, "text") << "  ").colored(g.ink(cyan), str(p, "more"));
            g.text(line, x, y, w, grey, 22, alignment, node.type == Text ? textLines(p) : 1, true);
        } else
            // "expand": a cut text ends with "… Ver más" and opens the full text when tapped.
            node.cut = g.text(str(p, "text"), x, y, w, node.type == Title || skyVisible ? white : tone(p, grey),
                              node.type != Title ? 22 : eq(str(p, "size"), "xl") ? 86 : eq(str(p, "size"), "lg") ? 48 : 34, alignment, node.type == Text ? textLines(p) : node.type == Title ? titleLines(p) : 1, false,
                              flag(p, "expand") ? str(p, "moreLabel", "Ver más") : nullptr) &&
                       flag(p, "expand");
        break;
    case Number: {
        fmt(node.value, integer(p, "decimals", 6), !get(p, "decimals").IsNumber());
        const char *sky = str(p, "sky");
        if (*sky && w >= 190 && h >= 60) {
            skyNumber(g, x, y - 9, w, sky, buf, std::abs(x-202) < 1); // centers the art in its 104
        } else label(buf, y, white, h < 40 ? 34 : h < 60 ? 48 : 68);
        break;
    }
    case Clock: // its dial goes around the whole screen: View::draw
        g.text(str(p, "time"), x, y, w, tone(p, white), 86);
        break;
    case Delta: {
        // Lucide trending-up / trending-down / minus before the value, as in the design.
        formatNumber(digits, sizeof digits, std::fabs(node.value), std::clamp(integer(p, "decimals", 1), 0, 4), false);
        Write(buf) << (val > 0 ? "+" : val < 0 ? "-" : "") << digits << (eq(str(p, "format"), "number") ? "" : "%");
        float ox = x - std::min(w * .43f, 14.f + float(strlen(buf)) * 5.5f);
        Color c = val > 0 ? mint : val < 0 ? coral : grey;
        g.icon(val > 0 ? "trending-up" : val < 0 ? "trending-down" : "minus", ox, y, 24, c);
        g.text(buf, x + 9, y, w - 18, c);
        break;
    }
    case Tag: {
        auto s = str(p, "text");
        if (flag(p, "dot")) { // it goes on now: a red light that blinks
            g.dot(x - textWidth(s) / 2 - 7, y, 5, g.now % 1600 < 1000 ? coral : mix(track, coral, .3f));
            g.text(s, x + 7, y, w, grey);
        } else label(s, y, accent);
        break;
    }
    case Icon:
        g.icon(str(p, "name"), x, y, std::min(w, h) * .78f, accent);
        break;
    case Monogram:
        g.dot(x, y, h * .44f, track);
        g.text(str(p, "text"), x, y, w, accent);
        break;
    case Buttons: {
        if (flag(p, "round")) {
            for (int j = 0; j < n; j++) {
                const auto &a = items[unsigned(j)];
                const float cx = x + (j - (n - 1) * .5f) * 90;
                const bool on = flag(a, "solid");
                g.dot(cx, y - 18, 31, on ? accent : track);
                g.icon(str(a, "icon"), cx, y - 18, 28, on ? Color(0x06131d) : white);
                g.text(str(a, "label"), cx, y + 34, 88, grey);
            }
            break;
        }
        float bw = buttonWidth(p, w, n);
        for (int j = 0; j < n; j++) {
            const auto &a = items[unsigned(j)];
            float cx = x + (j - (n - 1) * .5f) * (bw + 9);
            auto name = str(a, "icon"), s = str(a, "label");
            Color color = tone(a, accent);
            const bool full = node.value == j || (node.value < 0 && flag(a, "solid")); // "solid": the main one
            const float bh = buttonHeight(h);
            const bool plain = eq(str(a, "tone"), "neutral");
            g.box(cx, y, *s ? bw : bh, bh, *s ? 18 : bh / 2, full ? color : plain ? track : mix(surface, color, .22f));
            Color fg = full ? 0x08101b : plain ? white : color;
            if (*name)
                g.icon(name, cx - (*s ? bw / 2 - 19 : 0), y, 23, fg);
            if (*s)
                g.text(s, cx + (*name ? 12 : flag(a, "opens") ? -11 : 0), y, bw - (*name || flag(a, "opens") ? 30 : 8), fg);
            if (flag(a, "opens")) { // a list, below
                g.line(cx + bw / 2 - 25, y - 3, cx + bw / 2 - 19, y + 3, 1.3f, fg);
                g.line(cx + bw / 2 - 19, y + 3, cx + bw / 2 - 13, y - 3, 1.3f, fg);
            }
        }
        break;
    }
    case Row: {
        float start = x - w / 2 + 7;
        const char *name = str(p, "icon"), *mono = str(p, "monogram");
        if (flag(p, "rail")) {
            // A stop on a timeline: its hour or its icon, the line, and what it is.
            const float at = x - w / 2 + 74, a = std::max(g.clipTop, y - h / 2 - 5), z = std::min(g.clipBottom, y + h / 2 + 5);
            if (*str(p, "time"))
                g.text(str(p, "time"), at - 41, y, 68, cyan, 34, LV_TEXT_ALIGN_RIGHT);
            else if (*name && y - 14 >= g.clipTop && y + 14 <= g.clipBottom)
                g.icon(name, at - 22, y, 25, accent);
            if (z > a) g.line(at, a, at, z, 1.2f, track);
            start = at + 12;
        } else if (*name || *mono) {
            const bool showIcon = y - 17 >= g.clipTop && y + 17 <= g.clipBottom;
            if (showIcon) g.dot(start + 19, y, 17, track);
            if (*name && showIcon)
                g.icon(name, start + 19, y, 22, accent);
            else if (showIcon)
                g.text(mono, start + 19, y, 38, accent);
            start += 49;
        }
        const char *sub = str(p, "subtitle"), *right = str(p, "trailing");
        Color c = grey;
        if (get(p, "delta").IsNumber()) {
            const double delta = num(p, "delta");
            (Write(buf) << (std::signbit(delta) ? "" : "+")).fixed(delta, 1) << '%';
            right = buf;
            c = num(p, "delta") >= 0 ? mint : coral;
        }
        float end = x + w / 2 - 7, tw = *right ? std::min(w * .35f, 10 + float(strlen(right)) * 11) : 0;
        if (tw)
            g.text(right, end - tw / 2, y, tw, c, 22, LV_TEXT_ALIGN_RIGHT);
        float span = end - tw - start - 4;
        node.cut = g.text(str(p, "title"), start + span / 2, y - (*sub ? 11 : 0), span, flag(p,"dim") ? grey : white, 22,
                          LV_TEXT_ALIGN_LEFT, 1, false, flag(p, "expand") ? str(p, "moreLabel", "Ver más") : nullptr) &&
                   flag(p, "expand");
        if (*sub)
            g.text(sub, start + span / 2, y + 12, span, grey, 22, LV_TEXT_ALIGN_LEFT);
        if (flag(p, "unread") && y >= g.clipTop && y <= g.clipBottom)
            g.dot(x - w / 2, y, 3, mint);
        break;
    }
    case Panel: {
        float left = x - w / 2 + 16, top = y - h / 2 + 22;
        g.line(left, top - 9, left, y + h / 2 - 12, 1.f, accent);
        if (*str(p, "title")) {
            if (*str(p, "icon"))
                g.icon(str(p, "icon"), left + 23, top, 20, accent);
            g.text(str(p, "title"), x + 32, top, w - 66, accent, 22, LV_TEXT_ALIGN_LEFT);
            top += 36;
        }
        for (int j = 0; j < n; j++)
            g.text(items[unsigned(j)].IsString() ? items[unsigned(j)].GetString() : "", x + 20,
                   top + 39 * j, w - 42, white, 22, LV_TEXT_ALIGN_LEFT);
        break;
    }
    case Progress: {
        if (flag(p, "battery")) {
            const bool big = flag(p, "big");
            const float radius = big ? 78 : 38, width = big ? 5.5f : 3.5f, end = -pi / 2 + 2 * pi * ratio;
            g.r.arc(x, y, radius, end, 1.5f * pi, width, g.ink(track));
            g.r.arc(x, y, radius, -pi / 2, end, width, g.ink(accent));
            Write(buf).fixed(100 * pct, 0) << " %";
            if (big) g.text(buf, x, y - 6, 130, white, 48);
            g.icon("zap", x, big ? y + 33 : y, big ? 24 : 28, accent);
            break;
        }
        if (w < 160) {
            // Its label goes under the ring, in the room it leaves.
            const char *caption = str(p,"label");
            const float cy = *caption ? y-14 : y;
            g.gauge(x,cy,36,-pi/2,2*pi,ratio,accent);
            Write(buf).fixed(100*pct, 0) << '%';
            g.text(buf,x,cy,64,white);
            g.text(caption,x,y+42,w,grey);
            break;
        }
        const float left = x-w/2, cx=x+w/2-37;
        const float center = flag(p,"goal") ? y-19 : y;
        fmt(node.value, integer(p,"decimals"));
        g.text(*str(p,"label") ? buf : digits,left+(w-86)/2,center-14,w-86,white,68,LV_TEXT_ALIGN_LEFT);
        g.text(*str(p,"label") ? str(p,"label") : unit,left+(w-90)/2,center+29,w-90,grey,22,LV_TEXT_ALIGN_LEFT);
        g.gauge(cx,center,32,-pi/2,2*pi,ratio,accent);
        Write(buf).fixed(100*pct, 0) << '%';
        g.text(buf,cx,center,61,accent);
        if (flag(p,"goal")) {
            const float bottom = y+80;
            g.line(left,y+52,x+w/2,y+52,.65f,track);
            formatNumber(digits,sizeof digits,hi,integer(p,"decimals"),false);
            Write(buf) << str(p,"goalLabel","Meta") << ' ' << digits;
            g.text(buf,x-w/4,bottom,w/2,grey,22,LV_TEXT_ALIGN_LEFT);
            formatNumber(digits,sizeof digits,hi-val,integer(p,"decimals"),false);
            Write(buf) << str(p,"leftLabel","Faltan") << ' ' << digits;
            g.text(buf,x+w/4,bottom,w/2,accent,22,LV_TEXT_ALIGN_RIGHT);
        }
        break;
    }
    case Gauge: {
        const float start = .78f*pi, span = 1.44f*pi, cy=y+12;
        const float radius=std::min(92.f,w*.45f);
        g.gauge(x,cy,radius,start,span,ratio,accent);
        for (int i=0;i<=20;i+=5) {
            float a=start+span*i/20;
            g.dot(x+(radius-14)*std::cos(a),cy+(radius-14)*std::sin(a),1.5f,grey);
        }
        float a = start + span * ratio;
        g.dot(x + radius * std::cos(a), cy + radius * std::sin(a), 4, white);
        fmt(node.value, integer(p, "decimals"));
        label(buf, cy - 5, white, 48);
        g.text(str(p, "label"), x, cy + 29, 114, grey);
        break;
    }
    case Counter: {
        for (int sign : {-1, 1}) {
            float cx = x + sign * std::min(w * .37f, 101.f);
            g.dot(cx, y, 29, track);
            g.line(cx - 11, y, cx + 11, y, 2, white);
            if (sign > 0)
                g.line(cx, y - 11, cx, y + 11, 2, white);
        }
        fmt(node.value, integer(p, "decimals"));
        g.text(buf, x, y, w * .46f, white, 68);
        break;
    }
    case Timer: {
        if (node.running) {
            node.value = std::max(0., node.value - (g.now - node.tick) / 1000.);
            node.tick = g.now;
            if (node.value <= 0)
                node.running = false;
        }
        int sec = int(std::ceil(node.value));
        (Write(buf).digits(sec / 60, 2) << ':').digits(sec % 60, 2);
        float top = y - h / 2;
        if (const int of = integer(p, "of")) { // the blocks of a pomodoro
            for (int i = 0; i < of; ++i) g.dot(x + (i - (of - 1) * .5f) * 21, top + 6, 5.5f, i < integer(p, "done") ? accent : track);
            top += 18;
        }
        g.text(buf, x, top + 41, w, white, 86);
        const float at = y + h / 2 - mainRadius;
        const char *left = str(p, "left"), *right = str(p, "right");
        if (!*left) {
            const int total = integer(p, "seconds");
            Write(buf) << str(p, "ofLabel", "de") << ' ' << (total % 60 ? total : total / 60) << ' ' << (total % 60 ? "s" : "min");
            g.text(sec ? buf : str(p, "restartLabel", "Reiniciar"), x, at - mainRadius - 17, w, grey);
        }
        for (int side : {-1, 1})
            if (const char *name = side < 0 ? left : right; *name) {
                g.dot(x + side * sideStep, at, sideRadius, held == id && pressed == side ? surfaceEdge : track);
                g.icon(name, x + side * sideStep, at, 28, white);
            }
        g.dot(x, at, mainRadius, accent);
        g.icon(node.running ? "pause" : "play", x, at, 34, 0x08101b);
        break;
    }
    case Toggle: {
        g.text(str(p, "label"), x - 33, y, w - 90, white, 22, LV_TEXT_ALIGN_LEFT);
        float cx = x + w / 2 - 42;
        g.pill(cx, y, 62, 34, val ? accent : track);
        g.dot(cx + (val ? 14 : -14), y, 13, val ? 0x081624 : white);
        break;
    }
    case Slider: {
        if (*str(p, "icon")) {
            const float left = x + thick.shift - thick.span / 2, at = left + pct * thick.span;
            g.icon(str(p, "icon"), left - 30, y, 24, white);
            g.line(left, y, left + thick.span, y, 8, track);
            g.line(left, y, at, y, 8, accent);
            g.dot(at, y, 13, white);
            break;
        }
        // Its name and value over a bar as thick as a finger can hold.
        const float span = w - 36, left = x - span / 2, at = left + pct * span;
        fmt(node.value, integer(p, "decimals"));
        const float name = textWidth(str(p, "label")), number = textWidth(buf), all = name + 9 + number;
        if (all < w) {
            g.text(str(p, "label"), x - all / 2 + name / 2, y - 21, name + 4, grey);
            g.text(buf, x + all / 2 - number / 2, y - 21, number + 4, white);
        } else {
            g.text(str(p, "label"), x - 38, y - 21, w - 86, grey, 22, LV_TEXT_ALIGN_LEFT);
            g.text(buf, x + w / 2 - 40, y - 21, 76, white, 22, LV_TEXT_ALIGN_RIGHT);
        }
        g.line(left, y + 17, left + span, y + 17, 8, track);
        g.line(left, y + 17, at, y + 17, 8, accent);
        g.dot(at, y + 17, 14, white);
        break;
    }
    case Sparkline:
    case Bars:
    case Wave:
    case Donut: {
        auto &a = get(p, node.type == Sparkline ? "points" : "values");
        int len = count(a);
        auto v = [&](int i) { return float(a[unsigned(i)].GetDouble()); };
        float low = v(0), high = v(0), sum = 0;
        for (int i = 0; i < len; i++) {
            low = std::min(low, v(i));
            high = std::max(high, v(i));
            sum += v(i);
        }
        float span = w - 20;
        if (node.type == Sparkline) {
            Color c = tone(p, v(len - 1) >= v(0) ? mint : coral);
            auto py = [&](int i) {
                return y +
                       (h - 14) * (.5f - (high == low ? .5f : (v(i) - low) / (high - low)) * g.progress);
            };
            const float dx = span / (len - 1), floor = std::min(float(g.r.clip.y1), (y + h * .5f) * k);
            const auto under = pack(g.ink(mix(surface, c, .16f)));
            for (int i = 1; i < len; i++) {
                const float left = x - span / 2 + dx * (i - 1), from = py(i - 1), to = py(i);
                if (flag(p, "fill") && !g.r.dry)
                    for (int j = 0; j < dx * k; j++) {
                        const float u = j / k;
                        const int col = int((left + u) * k);
                        for (int row = std::max(g.r.clip.y0, int(lerp(from, to, u / dx) * k)); row < floor; row++)
                            g.r.span(row, col, col + 1, under);
                    }
                g.line(left, from, left + dx, to, 1.6f, c);
            }
            if (flag(p, "dot"))
                g.dot(x + span / 2, py(len - 1), 4, c);
        } else if (node.type == Bars) {
            float dx = span / len;
            low = std::min(0.f, low);
            high = std::max(0.f, high);
            float scale = (h - 38) / std::max(.0001f, high - low), base = y + h / 2 - 28 + low * scale;
            auto &labels = get(p, "labels");
            for (int i = 0; i < len; i++) {
                const float cx = x + (i - (len - 1) * .5f) * dx, bar = v(i) * scale * g.progress;
                const float size = std::min(7.f, dx * .21f);
                g.line(cx, base, cx, base - bar, size, v(i) == high ? accent : mix(surface, accent, .46f));
                if (i < count(labels) && labels[unsigned(i)].IsString())
                    g.text(labels[unsigned(i)].GetString(), cx, y + h / 2 - 5, dx, grey);
            }
        } else if (node.type == Wave) {
            for (int i = 0; i < len; i++) {
                float cx = x + (i - (len - 1) * .5f) * span / len;
                float mag = std::abs(v(i)) / std::max(.001f, std::max(std::abs(high), std::abs(low)));
                float dy =
                    2 + mag * 44 * (node.running ? .74f + .26f * std::sin(g.now * .009f + i * .46f) : .7f);
                g.line(cx, y - dy, cx, y + dy, std::min(1.65f, span / (len * 3)),
                       mix(cyan, mint, float(i) / len));
            }
        } else {
            float start = -pi / 2;
            for (int i = 0; i < len; i++) {
                float end = start + 2 * pi * (v(i) / sum) * g.progress;
                float space = std::min(.14f, (end - start) * .18f);
                g.arc(x, y, 70, start + space, end - space, 4, palette[i]);
                start = end;
            }
            g.text(str(p, "label"), x, y, 110, white, 34);
        }
        break;
    }
    case Calendar: {
        static constexpr const char *months[] = {"Enero",      "Febrero", "Marzo",     "Abril",
                                                 "Mayo",       "Junio",   "Julio",     "Agosto",
                                                 "Septiembre", "Octubre", "Noviembre", "Diciembre"};
        const int m = integer(p, "month"), year = integer(p, "year"), first = firstDay(year, m);
        Write(buf) << str(p, "monthLabel", months[m - 1]) << ' ' << year;
        label(buf, y - 97, white, 34);
        float dx = std::min(37.f, w / 7);
        for (int i = 0; i < 7 && g.shows(y - 62, 18); i++) {
            char t[] = {"LMXJVSD"[i], 0};
            const auto &days = get(p, "weekdays");
            const char *day = count(days) == 7 && days[i].IsString() ? days[i].GetString() : t;
            g.text(day, x + (i - 3) * dx, y - 62, dx, grey);
        }
        for (int i = 0; i < monthDays(year, m); i++) {
            int j = i + first;
            float cx = x + (j % 7 - 3) * dx, cy = y - 34 + j / 7 * 27;
            if (!g.shows(cy, 18))
                continue;
            bool selected = int(val) == i + 1;
            if (selected)
                g.dot(cx, cy, 13, accent);
            Write(buf) << i + 1;
            g.text(buf, cx, cy, dx, selected ? 0x0a1526 : white);
        }
        break;
    }
    case Timeline:
    case Checklist: {
        bool list = node.type == Checklist;
        float left = x - w / 2 + 23;
        if (!list)
            g.line(left, y - (n - 1) * 29, left, y + (n - 1) * 29, 1, track);
        for (int i = 0; i < n; i++) {
            const auto &a = items[unsigned(i)];
            float cy = y + (i - (n - 1) * .5f) * 58;
            bool done = list && (int(val) & (1 << i));
            Color c = done ? mint : list ? grey : palette[i];
            g.dot(left, cy, list ? 10 : 4, c);
            if (list && !done)
                g.dot(left, cy, 8.5f, surface);
            if (done) {
                g.line(left - 5, cy, left - 1, cy + 4, 1.6f, 0x0d2527);
                g.line(left - 1, cy + 4, left + 6, cy - 4, 1.6f, 0x0d2527);
            }
            if (!list)
                g.text(str(a, "time"), left + 46, cy, 64, cyan);
            float start = left + (list ? 26 : 85);
            g.text(a.IsString() ? a.GetString() : str(a, "title"), (start + x + w / 2) * .5f, cy,
                   x + w / 2 - start - 4, done ? grey : white, 22, LV_TEXT_ALIGN_LEFT);
        }
        break;
    }
    case Carousel: {
        const auto &a = items[unsigned(int(val))];
        g.icon(str(a, "icon", "music"), x, y - 48, 48, accent);
        label(a.IsString() ? a.GetString() : str(a, "title"), y, white, 34);
        label(str(a, "detail"), y + 34, grey);
        for (int i = 0; i < n; i++)
            g.dot(x + 14 * (i - (n - 1) * .5f), y + 69, i == int(val) ? 4 : 3,
                  i == int(val) ? accent : track);
        for (int sign : {-1, 1}) {
            float cx = x + sign * (w / 2 - 11);
            for (int d : {-1, 1})
                g.line(cx, y, cx - sign * 6, y + d * 7, 1.4f, grey);
        }
        break;
    }
    case Character: {
        bool eyesOnly = false; // follows the switch below it
        for (int i = 0; i < used; ++i)
            if (nodes[i].type == Toggle) eyesOnly = nodes[i].value != 0;
        drawCharacter(g.r, x, y - h / 2 + 56, .4f, int(node.value), eyesOnly);
        for (int i = 0; i < characterColors(); ++i) {
            const auto at = swatch(b, i);
            if (i == int(node.value)) g.dot(at.x, at.y, 24, white);
            g.dot(at.x, at.y, i == int(node.value) ? 20 : 19, characterSwatch(i));
        }
        break;
    }
    case QR: {
        auto *q = qr[node.code];
        const int cells = qrcodegen_getSize(q), scale = std::max(1, int(std::min(w, h) * k) / (cells + 8));
        const int left = int(x * k) - (cells + 8) * scale / 2, top = int(y * k) - (cells + 8) * scale / 2;
        const auto light = pack(g.ink(0xffffff));
        for (int j = -4; j < cells + 4; j++) {
            const int from = std::max(g.r.clip.y0, top + (j + 4) * scale);
            const int to = std::min(g.r.clip.y1, top + (j + 5) * scale);
            // Runs of light cells, up to the next dark one.
            for (int i = -4; from < to && i < cells + 4; i++) {
                const int start = i;
                while (i < cells + 4 && !(i >= 0 && i < cells && j >= 0 && j < cells && qrcodegen_getModule(q, i, j)))
                    i++;
                for (int row = from; row < to; row++)
                    g.r.span(row, left + (start + 4) * scale, left + (i + 4) * scale, light);
            }
        }
        break;
    }
    }
}

#ifdef FREDO_FLOATING
void View::measure(float &width, float &height) const {
    if (!impl || open_) { width=350; height=396; return; }
    const float content = impl->nodes[0].height;
    height = std::clamp(content + 111.f, 180.f, 397.f);
    width = 286;
    for (int i=0; i<impl->used; ++i) {
        const auto &node = impl->nodes[i];
        switch (node.type) {
        case Calendar:
            width = std::max(width, 306.f);
            break;
        case Row: case List: case Checklist: case Timeline: case Panel:
        case Buttons: case Slider: case Toggle: case Bars: case Ring:
            width=354; break;
        case Timer: case Progress: width=std::max(width,330.f); break;
        case Gauge: case QR: case Donut:
            width=std::max(width,292.f); break;
        case Text: case Sparkline: case Wave: case Number: case Clock: case Carousel:
            width=std::max(width,326.f); break;
        case Title:
            if (strlen(str(*node.props,"text"))>13) width=354;
            break;
        default: break;
        }
    }
}
#endif
// face.json components.*.expand.panel, in the 404-unit design space.
namespace panel {
#ifdef FREDO_FLOATING
constexpr float left = 66, right = 66, top = 70, bottom = 58, padX = 18, padY = 16;
#else
// The round screen: as wide as the text can go, up to where it meets the rim.
constexpr float left = 60, right = 60, top = 72, bottom = 50, padX = 0, padY = 8;
#endif
constexpr float hintGap = 12, lineHeight = 1.45f;
constexpr float fade = 34; // the text goes out before the edge, where more is waiting
constexpr Color text = 0xf3f8ff, hint = 0x8b909c;
// No box: the text sits on the head. A thin bar on the right shows the scroll.
constexpr float barWidth = 3, barInset = 8, barTrack = .18f;
constexpr Color bar = 0x79deff;
constexpr float glide = 200; // ms: how long a flick takes to fade
constexpr int width = int((Ui::size / k - left - right - 2 * padX) * k);
constexpr int innerTop = int((top + padY) * k), innerBottom = int((Ui::size / k - bottom - padY) * k);
// lineHeight is CSS-like: the line pitch is that times the font size (22 at the
// 466 design canvas, generated at Ui::size), not times LVGL's own line height.
int pitch() { return std::max(int(fredo22.line_height), int(lineHeight * 22.f * Ui::size / 466 + .5f)); }
} // namespace panel

void View::draw(Raster &r, lv_obj_t *canvas, uint32_t now, float opacity) {
    if (!impl)
        return;
    auto &v = *impl;
    const float t = smooth((now - v.start) / 400.f);
    if (v.list && !open_ && !v.tracking) {
        auto &offset = v.list->value;
        offset += (v.target - offset) * (1 - std::exp(-float(now - v.last) / 64));
        if (std::abs(offset - v.target) < .1) offset = v.target;
    }
    if (open_ && r.dry && scroll_ != goal_) {
        scroll_ = held_ ? goal_ : lerp(scroll_, goal_, 1 - std::exp(-float(std::min<uint32_t>(now - v.last, 50)) / panel::glide));
        if (std::abs(scroll_ - goal_) < .3f) scroll_ = goal_;
    }
    Painter g{r, canvas, opacity, t, now};
    // The open panel stands alone: texts under it would peek out at its sides.
    if (r.layout && !open_) {
        const float width=std::min(304.f,r.layout->width-68);
        v.paint(g, 0, {202, 217 + 6 * (1-t), width, v.nodes[0].height});
    } else if (!open_ && v.scene >= 0) {
        // Like an app's background: a whole new screen on every frame is more than the board can send.
        if (r.dry && ((v.odd = !v.odd) || (opacity >= 1 && t >= 1))) v.lit = opacity, v.risen = t;
        g.alpha = v.lit, g.progress = v.risen;
        paintWeather(g, v.weather());
    } else if (!open_) {
        for (int i = 0; i < v.used; ++i)
            if (v.nodes[i].type == Timer) // what is left of it, along the rim
                Pulse{}.paintWhole(r, surface, opacity, sat(float(v.nodes[i].value / num(*v.nodes[i].props, "seconds"))), tone(*v.nodes[i].props));
            else if (v.nodes[i].type == Clock) g.dial(int(v.nodes[i].value), pages > 1, tone(*v.nodes[i].props));
        // Centered, but never under the head: a tall view moves down into the free space.
        g.below = 9 * (1 - t); // its widths are the ones it ends with: it must not widen on the way
        v.paint(g, 0, {202, std::max(207.f, 66 + v.nodes[0].height / 2) + g.below, 304, v.nodes[0].height});
    }
    if (pages > 1 && r.layout) {
        float y = 202 + r.layout->height/2 - 32;
        g.line(166,y,238,y,1.5f,track);
        const float step=72.f/pages;
        g.line(166+step*page,y,166+step*(page+1),y,2,cyan);
    } else if (pages > 1) {
        const float span = .86f;
        float a = pi / 2 + span * .5f;
        const float step = span / pages;
        g.arc(202, 202, 189, a - span, a, 1.5f, track);
        g.arc(202, 202, 189, a - step * (page + 1), a - step * page, 2.5f, cyan);
    }
    if (open_ && !r.dry)
        drawPanel(r, canvas, opacity);
    if (partial)
        return;
    panelDirty_ = false;
    v.last = now;
    v.dirty = false;
}


void View::expand(const char *text, bool keepScroll) {
    full_ = text ? text : "";
    open_ = !full_.empty();
    held_ = false;
    lines_.clear();
    lv_text_attributes_t room{};
    room.max_width = panel::width;
    for (uint32_t at = 0; at < full_.size();) {
        const uint32_t length = lv_text_get_next_line(full_.c_str() + at, LV_TEXT_LEN_MAX, &fredo22, nullptr, &room);
        if (!length) break;
        lines_.push_back({at, length});
        at += length;
    }
    back_ = "Toca para volver";
    for (int i = 0; impl && i < impl->used; ++i)
        if (const char *label = str(*impl->nodes[i].props, "backLabel"); *label) {
            back_ = label;
            break;
        }
    // The hint goes under the text, one more line.
    const float total = float(lines_.size()) * panel::pitch() + panel::hintGap * k + fredo22.line_height;
    maxScroll_ = std::max(0.f, (total - (panel::innerBottom - panel::innerTop)) / k);
    scroll_ = goal_ = keepScroll ? std::clamp(scroll_, 0.f, maxScroll_) : 0;
    panelDirty_ = true;
}
void View::collapse() {
    open_ = false;
    scroll_ = goal_ = 0;
    panelDirty_ = true;
    if (impl)
        impl->dirty = true;
}
void View::scroll(float delta) {
    if (!open_) {
        if (impl && impl->list)
            impl->target = std::clamp(impl->target + delta, 0.f, impl->limit);
        return;
    }
    goal_ = std::clamp(goal_ + delta, 0.f, maxScroll_);
}
void View::drawPanel(Raster &r, lv_obj_t *canvas, float opacity) {
    using namespace panel;
    const float x0 = left, x1 = Ui::size / k - right, y0 = top, y1 = Ui::size / k - bottom;
    // The full text, then the hint, scrolled inside the padding.
    const int tall = fredo22.line_height, x = int((x0 + padX) * k);
    // A short one stays in the middle.
    const int spare = innerBottom - innerTop - int(lines_.size()) * pitch() - int(hintGap * k) - tall;
    const int start = innerTop + std::max(0, spare / 2) - int(scroll_ * k);
    auto line = [&](const char *words, uint32_t length, int y, Color color, lv_text_align_t align) {
        const int from = std::max(innerTop, y), to = std::min(innerBottom, y + tall);
        if (from >= to || from >= r.clip.y1 || to <= r.clip.y0) return;
        const std::string one(words, length);
        lv_draw_label_dsc_t d;
        lv_draw_label_dsc_init(&d);
        d.font = &fredo22;
        d.align = align;
        const float middle = (y + tall * .5f) / k;
        const float shown = std::min(1 - sat(scroll_ / 12) * (1 - sat((middle - innerTop / k) / fade)),
                                     1 - sat((maxScroll_ - scroll_) / 12) * (1 - sat((innerBottom / k - middle) / fade)));
        if (shown <= 0) return;
        d.color = lv_color_hex(mix(0, mix(surface, color, shown), opacity));
        d.text = one.c_str();
        const lv_area_t area{x, y, x + width - 1, y + tall - 1};
#ifndef FREDO_FLOATING
        if (plainText(d.text, &fredo22)) return inkText(r, d, area, from, to);
#endif
        TextLayer ink(r, canvas);
        ink.clip({x, from, x + width - 1, to - 1});
        lv_draw_label(&ink.layer, &d, &area);
    };
    for (size_t i = size_t(std::max(0, (std::max(innerTop, r.clip.y0) - start) / pitch() - 1)); i < lines_.size(); ++i) {
        const int y = start + int(i) * pitch();
        if (y >= std::min(innerBottom, r.clip.y1)) break;
        line(full_.c_str() + lines_[i].at, lines_[i].length, y, text, LV_TEXT_ALIGN_LEFT);
    }
    line(back_.c_str(), back_.size(), start + int(lines_.size()) * pitch() + int(hintGap * k), hint, LV_TEXT_ALIGN_CENTER);
#ifndef FREDO_FLOATING
    if (maxScroll_ > 0) { // the scroll, along the rim
        constexpr float reach = .42f;
        const float view = (innerBottom - innerTop) / k, thumb = std::max(.12f, 2 * reach * view / (view + maxScroll_));
        const float at = -reach + (2 * reach - thumb) * scroll_ / maxScroll_;
        r.arc(202, 202, 189, -reach, reach, 1.5f, mix(0, track, opacity));
        r.arc(202, 202, 189, at, at + thumb, 2.5f, mix(0, bar, opacity));
    }
    return;
#endif
    if (maxScroll_ > 0) {
        const float bx = x1 - barInset, top = y0 + padY, span = y1 - padY - top;
        const float visible = span / (span + maxScroll_), thumb = std::max(18.f, span * visible);
        const float at = top + (span - thumb) * scroll_ / maxScroll_;
        r.line(bx, top, bx, top + span, barWidth / 2, bar, opacity * barTrack);
        r.line(bx, at, bx, at + thumb, barWidth / 2, bar, opacity);
    }
}

// The control under a finger, or -1.
int View::find(float x, float y) const {
    const auto &v = *impl;
    for (int i = v.used - 1; i >= 0; --i) {
        const auto &n = v.nodes[i];
        if (n.box.w <= 0 || !n.box.contains(x, y))
            continue;
        switch (n.type) {
        case Buttons:
        case Counter:
        case Slider:
        case Timer:
        case Toggle:
        case Wave:
        case Checklist:
        case Calendar:
        case Carousel:
        case Character:
            return i;
        case List:
            if (n.n <= 3) continue;
            return i;
        case Label:
        case Text:
        case Title:
        case Row:
            if (!n.cut && !(n.type == Row && *str(*n.props, "detail")) && !flag(*n.props, "press") && !*str(*n.props, "more"))
                continue;
            return i;
        default:
            continue;
        }
    }
    // A finger that lands beside a slider still means the slider.
    for (int i = v.used - 1; i >= 0; --i) {
        const auto &n = v.nodes[i];
        if (n.type == Slider && n.box.w > 0 && std::abs(x - n.box.x) < n.box.w / 2 + 30 && std::abs(y - n.box.y) < n.box.h / 2 + 16)
            return i;
    }
    // And beside a small link, that link.
    for (int i = v.used - 1; i >= 0; --i) {
        const auto &n = v.nodes[i];
        if (n.type == Label && flag(*n.props, "press") && std::abs(x - n.box.x) < n.box.w / 2 && std::abs(y - n.box.y) < n.box.h / 2 + 14)
            return i;
    }
    return -1;
}
int View::side() const { return impl && impl->held >= 0 ? impl->pressed : 0; }
void View::letGo() { if (impl) impl->held = -1; }
bool View::touch(Touch event, float x, float y, uint32_t now) {
    if (!impl)
        return false;
    auto &v = *impl;
    if (open_) {
        // Drag scrolls the panel; a tap closes it.
        if (event == Touch::Down) {
            dragY_ = v.pressY = y;
            dragAt_ = now;
            flick_ = 0;
            goal_ = scroll_; // it stops under the finger
            held_ = true;
            dragged_ = false;
        } else if (event == Touch::Move) {
            const float dy = dragY_ - y, dt = std::max(8.f, float(now - dragAt_));
            dragged_ |= std::abs(y - v.pressY) > 8;
            if (dy || dt > 70) {
                flick_ = lerp(flick_, std::clamp(dy / dt, -2.5f, 2.5f), .6f);
                dragAt_ = now;
            }
            scroll(dy);
            dragY_ = y;
        } else {
            held_ = false;
            if (!dragged_) collapse();
            else if (now - dragAt_ < 90) scroll(flick_ * panel::glide);
        }
        return true;
    }
    if (event == Touch::Down) {
        v.tracking = v.list && v.list->box.contains(x,y);
        if (v.tracking) {
            v.target = float(v.list->value);
            v.dragging = false;
            v.lastY = y;
            v.velocity = 0;
            v.moved = now;
        }
        v.pressX = x;
        v.pressY = y;
        v.held = find(x, y);
        v.pressed = 0;
        if (v.held >= 0 && v.nodes[v.held].type == Timer) {
            const auto &n = v.nodes[v.held];
            const float dx = x - n.box.x, dy = y - (n.box.y + n.box.h / 2 - mainRadius);
            for (int side : {-1, 1})
                if (*str(*n.props, side < 0 ? "left" : "right") && dx * side > sideStep / 2 && std::abs(dy) < 46) v.pressed = side;
            v.dirty |= v.pressed != 0;
        }
    }
    if (v.tracking && event != Touch::Down) {
        v.dragging |= std::abs(y - v.pressY) > 7;
        if (event == Touch::Up) v.tracking = false;
        if (v.dragging) {
            const float dy = v.lastY - y;
            const float dt = std::max(8.f, float(now - v.moved));
            if (dy || dt > 70) v.velocity = std::clamp(dy / dt, -2.f, 2.f);
            v.list->value = v.target = std::clamp(v.target + dy, 0.f, v.limit);
            v.lastY = y;
            v.moved = now;
            if (!v.tracking) v.target = std::clamp(v.target + v.velocity * 92, 0.f, v.limit);
            v.held = -1;
            v.dirty = true;
            return true;
        }
    }
    if (v.held < 0)
        return false;
    Node &n = v.nodes[v.held];
    auto &p = *n.props;
    auto b = n.box;
    if (event == Touch::Up) {
        v.held = -1;
        if (n.type != Slider && (std::abs(v.pressX - x) > 45 || std::abs(v.pressY - y) > 48)) {
            if (n.type != Carousel || std::abs(v.pressY - y) > 48)
                return false;
            x = b.x + (x < v.pressX ? 1 : -1);
            y = b.y;
        }
    }
    if (n.type != Slider && (event != Touch::Up || (n.type == Label ? std::abs(y - b.y) > b.h / 2 + 14 : !b.contains(x, y))))
        return true;
    double lo = num(p, "min"), hi = num(p, "max", 100), step = num(p, "step", 1);
    int len = count(get(p, "items")), index = 0;
    switch (n.type) {
    case Slider:
        if (*str(p, "icon")) {
            n.value = std::clamp(lo + std::round(sat(.5f + (x - b.x - thick.shift) / thick.span) * (hi - lo) / step) * step, lo, hi);
            break;
        }
        if (b.w <= 36)
            return true;
        n.value = std::clamp(lo + std::round(sat(.5f + (x - b.x) / (b.w - 36)) * (hi - lo) / step) * step,
                             lo, hi);
        break;
    case Counter:
        if (std::abs(x - b.x) < b.w * .19f)
            return true;
        n.value = std::clamp(n.value + (x > b.x ? step : -step), lo, hi);
        break;
    case Toggle:
        n.value = !n.value;
        break;
    case Wave:
        n.running = !n.running;
        n.value = n.running;
        break;
    case Timer:
        if (v.pressed) { // the ones at its sides are the app's
            index = v.pressed < 0 ? 1 : 2;
            break;
        }
        if (n.value <= 0)
            n.value = num(p, "seconds");
        if (n.running)
            n.value = std::max(0., n.value - (now - n.tick) / 1000.);
        n.running = !n.running;
        n.tick = now;
        break;
    case Buttons:
        if (flag(p, "round")) {
            index = std::clamp(int(std::floor((x - b.x) / 90 + len * .5f)), 0, len - 1);
            if (std::hypot(x - b.x - (index - (len - 1) * .5f) * 90, y - b.y + 18) > 42) return true;
            n.value = index;
            break;
        }
        index = std::clamp(int((x - b.x) / (buttonWidth(p, b.w, len) + 9) + len * .5f), 0, len - 1);
        if (onChange) {
            float bw = buttonWidth(p, b.w, len);
            float cx = b.x + (index-(len-1)*.5f)*(bw+9);
            if (std::abs(x-cx)>bw/2 || std::abs(v.pressX-cx)>bw/2 ||
                std::abs(y-b.y)>b.h/2 || std::abs(v.pressY-b.y)>b.h/2) return true;
        }
        n.value = index;
        break;
    case Character:
        for (index = 0; index < characterColors(); ++index) {
            const auto at = swatch(b, index);
            if (std::hypot(at.x - x, at.y - y) < 30) break;
        }
        if (index == characterColors()) return true;
        n.value = index;
        break;
    case Carousel:
        n.value = (int(n.value) + len + (x < b.x ? -1 : 1)) % len;
        index = int(n.value);
        break;
    case Checklist:
        index = std::clamp(int((y - b.y) / 58 + len * .5f), 0, len - 1);
        n.value = int(n.value) ^ (1 << index);
        break;
    case Calendar: {
        int col = int(std::floor((x - b.x) / std::min(37.f, b.w / 7) + 3.5f)),
            row = int(std::floor((y - b.y + 47.5f) / 27));
        if (col < 0 || col >= 7 || row < 0 || row >= 6)
            return true;
        int m = integer(p, "month"), yr = integer(p, "year");
        int date = 1 + row * 7 + col - firstDay(yr, m);
        if (date <= 0 || date > monthDays(yr, m))
            return true;
        n.value = date;
        break;
    }
    case Label: // a link such as "Ver más", or a cut text
    case Text:
    case Title:
    case Row:
        if (n.type == Row && *str(p, "detail") && !flag(p, "press")) {
            expand(str(p, "detail"));
            return true;
        }
        break;
    default:
        return false;
    }
    v.dirty = true;
    if (onChange)
        onChange(n.key, index, n.value, context);
    return true;
}
} // namespace fredo
