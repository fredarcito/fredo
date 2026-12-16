#include "view.hpp"
#include "robot.hpp"
#include "raster.hpp"
#include <cstdio>

namespace fredo {
template <auto &keys> Pose clip(uint32_t ms, Pose from) {
    return sample(keys, ms, from);
}
struct Eye {
    float x, y, w, h, r;
};
struct Expression {
    const char *name;
    Eye eyes[2];
    Color top, core, base, rim, glint;
    Pose (*motion)(uint32_t, Pose);
    int duration;
};
struct App {
    const char *icon, *name, *title, *detail;
    Color bg, fg;
    uint8_t mask[Ui::iconSize * Ui::iconSize];
};
} // namespace fredo
#include "assets.hpp"

extern "C" {
LV_FONT_DECLARE(fredo14)
LV_FONT_DECLARE(fredo22)
LV_FONT_DECLARE(fredo34)
LV_FONT_DECLARE(fredo48)
LV_FONT_DECLARE(fredo68)
}
namespace fredo {
static_assert(Ui::size == displaySize);
static_assert((Ui::size * sizeof(Ui::Pixel)) % LV_DRAW_BUF_STRIDE_ALIGN == 0,
              "Fredo requires tightly packed canvas rows");
constexpr int count = sizeof(apps) / sizeof(*apps);
constexpr int moods = sizeof(expressions) / sizeof(*expressions);
constexpr int step = 82;
int Ui::menuCount() const { return count + (robot_ ? int(robot_->saved()) : 0); }
float Ui::scrollLimit() const { return std::max(0,(menuCount()+2)/3-4)*step; }
const uint8_t *iconMask(const char *name) {
    for (const auto &app : apps)
        if (!std::strcmp(name, app.icon))
            return app.mask;
    for (const auto &icon : viewIcons)
        if (!std::strcmp(name, icon.name))
            return icon.mask;
    return nullptr;
}
void Ui::showView(View &view) {
    if (robot_ && &view != &robot_->mail && &view != &robot_->content) {
        if (robot_->reading()) robot_->closeMail();
        robot_->mode.clear();
        robot_->back.clear();
    }
    view_ = &view;
    screen_ = Screen::App;
    paged_ = now_;
    direction_ = 0;
    down_ = false;
    dirty_ = true;
    play(0);
}
int Ui::appCount() {
    return count;
}
int Ui::duration(int i) {
    return i >= 0 && i < moods ? expressions[i].duration : 0;
}
int Ui::expressionCount() {
    return moods;
}
const char *Ui::expressionName(int i) {
    return i >= 0 && i < moods ? expressions[i].name : "";
}
static Point slot(int i, float offset, int total) {
    const int cols = std::min(3, total - i / 3 * 3);
    float y = 78 + i / 3 * step - offset;
    float weight = sat(1 - std::abs(y - 202) / step);
    return {202 + (i % 3 - (cols - 1) * .5f) * 96 + 5 * weight * weight, y};
}
void Ui::mount(lv_obj_t *parent, Pixel (&buf)[pixels], uint32_t now) {
    buffer_ = buf;
    canvas_ = lv_canvas_create(parent);
    lv_canvas_set_buffer(canvas_, buf, size, size, format);
    lv_obj_center(canvas_);
    lv_obj_remove_flag(canvas_, LV_OBJ_FLAG_SCROLLABLE);
    now_ = last_ = started_ = idle_ = now;
    scrolled_ = now - 1500;
    update(now);
}
void Ui::play(int index) {
    settled_ = false;
    previous_ = mood_;
    mood_ = index;
    started_ = idle_ = now_;
    initial_ = pose_;
    startFeatures_ = features_;
    sleeping_ = false;
    dirty_ = true;
}
bool Ui::express(const char *name) {
    for (int i = 0; i < moods; i++)
        if (!strcmp(name, expressions[i].name)) {
            play(i);
            return true;
        }
    return false;
}
void Ui::attend() {
    if (sleeping_)
        play(0);
    if (looking_) {
        aimX_ = lookBackX_;
        aimY_ = lookBackY_;
        looking_ = false;
    }
    attention_ = now_;
    attending_ = true;
    settled_ = false;
    dirty_ = true;
}
bool Ui::ripple(float radius, float &out, float &opacity) const {
    const uint32_t t = now_ - attention_;
    if (!attending_ || t >= uint32_t(attention.badgeMs))
        return false;
    const float u = 1 - float(t) / attention.badgeMs, wave = 1 - u * u; // easeOut
    out = radius * (1 + (attention.rippleScale - 1) * wave);
    opacity = attention.rippleOpacity * (1 - wave);
    return true;
}
uint32_t Ui::remindMs(bool question, int step) {
    if (question)
        return attention.remindAskMs;
    return attention.remindCardMs[std::clamp(step, 0, 2)];
}
// Added to the emotion's pose and gaze, never replacing them. Hop keyframes:
// up at 45 %, down with the landing squash at 80 %, still at 100 %.
void Ui::applyAttention(uint32_t now) {
    if (!attending_)
        return;
    const int at = int(now - attention_);
    const int hops = attention.hops * attention.hopMs;
    if (at < hops) {
        const float p = float(at % attention.hopMs) / attention.hopMs;
        const float up = p < .45f ? smooth(p / .45f) : 1 - smooth((p - .45f) / .35f);
        const float squash = p < .45f ? 0 : p < .8f ? smooth((p - .45f) / .35f) : 1 - smooth((p - .8f) / .2f);
        pose_.y -= attention.hopPx * up;
        pose_.stretch += attention.squash * squash;
    }
    const float look = float(at - hops) / attention.lookMs;
    if (look >= 0 && look < 1) {
        if (!looking_) {
            lookBackX_ = aimX_;
            lookBackY_ = aimY_;
            looking_ = true;
        }
        const float tilt = look < .3f ? smooth(look / .3f) : look < .7f ? 1 : 1 - smooth((look - .7f) / .3f);
        pose_.degrees += attention.tiltDeg * tilt;
        aimX_ = attention.lookX;
        aimY_ = attention.lookY;
    } else if (look >= 1 && looking_) {
        // Back to where it looked, unless something else moved the eyes meanwhile.
        if (aimX_ == attention.lookX && aimY_ == attention.lookY) {
            aimX_ = lookBackX_;
            aimY_ = lookBackY_;
        }
        looking_ = false;
    }
    const int blinks = attention.blinks * (attention.blinkMs + attention.blinkGapMs);
    if (at >= hops + attention.lookMs + blinks && at >= attention.badgeMs)
        attending_ = false;
}
float Ui::attentionBlink() const {
    if (!attending_)
        return 0;
    const int at = int(now_ - attention_) - attention.hops * attention.hopMs - attention.lookMs;
    float closed = 0;
    for (int i = 0; i < attention.blinks; ++i) {
        const float p = float(at - i * (attention.blinkMs + attention.blinkGapMs)) / attention.blinkMs;
        if (p >= 0 && p < 1)
            closed = std::max(closed, smooth(1 - std::abs(2 * p - 1)));
    }
    return closed;
}
// The eyes hold the look while the status lasts, then return to where they were,
// unless something else moved them meanwhile. The mailbox's look wins while it runs.
void Ui::applyThinking() {
    const bool on = robot_ && robot_->status == "thinking";
    if (on && !thinking_) {
        thinkBackX_ = aimX_;
        thinkBackY_ = aimY_;
        thinkStart_ = now_;
        express(thinking.emotion);
    } else if (!on && thinking_) {
        if (aimX_ == thinking.lookX && aimY_ == thinking.lookY) {
            aimX_ = thinkBackX_;
            aimY_ = thinkBackY_;
        }
        // Back to rest, unless the answer already brought its own face (happy).
        if (!strcmp(expressions[mood_].name, thinking.emotion))
            express("neutral");
    }
    thinking_ = on;
    if (on && !looking_) {
        aimX_ = thinking.lookX;
        aimY_ = thinking.lookY;
    }
}
float Ui::gearsIn() const {
    return thinking_ ? smooth(float(now_ - thinkStart_) / thinking.inMs) : 0;
}
float Ui::thinkingBlink() const {
    if (!thinking_)
        return 0;
    const int at = int(now_ - thinkStart_) % thinking.blinkEveryMs - (thinking.blinkEveryMs - thinking.blinkMs);
    if (at < 0)
        return 0;
    const float p = float(at) / thinking.blinkMs;
    return smooth(1 - std::abs(2 * p - 1));
}
// Thinking's gears (face.json motion.thinking.gears, shapes from layers.gears):
// inside the head where the eyes look. They grow in, then turn without stopping.
void Ui::drawGears(Raster &r) const {
    if (!thinking_)
        return;
    const float t = float(now_ - thinkStart_), in = gearsIn();
    const float s = features_.scale * lerp(.5f, 1, in) * thinking.size / 72;
    const float x0 = features_.cx + thinking.x * features_.scale, y0 = features_.cy + thinking.y * features_.scale;
    for (const auto &gear : thinkingGears) {
        const float a = 2 * pi * t / gear.turnMs, cs = std::cos(a), sn = std::sin(a);
        const float cx = x0 + gear.x * s, cy = y0 + gear.y * s;
        Point pts[std::size(gear.pts)];
        for (int i = 0; i < gear.n; ++i) {
            const Point p = gear.pts[i];
            pts[i] = {cx + (p.x * cs - p.y * sn) * s, cy + (p.x * sn + p.y * cs) * s};
        }
        r.polygon(pts, gear.n, [&](int j, float left, float right) {
            for (int i = int(std::ceil(left - .5f)); i <= right + .5f; i++)
                r.pixel(i, j, thinking.color, in * sat(std::min(i - left, right - i) + .5f));
        });
        r.circle(cx, cy, gear.hole * s, thinking.hole, in);
    }
}
void Ui::open(int i, int dir) {
    oldApp_ = selected_;
    selected_ = (i + menuCount()) % menuCount();
    view_ = nullptr;
    direction_ = oldApp_ < menuCount()-count ? 0 : dir;
    paged_ = now_;
    screen_ = Screen::App;
    target_ = std::clamp(target_, float(std::max(0, selected_ / 3 - 3) * step),
                         std::min(scrollLimit(), float(selected_ / 3 * step)));
    if (robot_ && robot_->openModule(selected_)) return;
    aimX_ = 0;
    aimY_ = .6f;
    play(0);
}
void Ui::action(Action a) {
    idle_ = now_;
    dirty_ = true;
    settled_ = false;
    if (robot_ && robot_->action(a)) return;
    if (view_ && a != Action::Back) {
        if (a == Action::Next || a == Action::Down)
            view_->navigation = 1;
        if (a == Action::Previous || a == Action::Up)
            view_->navigation = -1;
        return;
    }
    if (a == Action::Back) {
        view_ = nullptr;
        keyboardFocus_ = false;
        if (screen_ == Screen::App) {
            screen_ = Screen::Menu;
            direction_ = 0;
        } else {
            screen_ = Screen::Face;
            play(0);
        }
        aimX_ = aimY_ = 0;
    } else if (a == Action::NextExpression && screen_ == Screen::Face) {
        cycle_ = cycle_ % (moods - 1) + 1;
        play(cycle_);
    } else if (screen_ == Screen::Face && (a == Action::Up || a == Action::Menu)) {
        play(0);
        screen_ = Screen::Menu;
        aimX_ = .65f;
    } else if (screen_ == Screen::Menu) {
        if (a == Action::Select) {
            open(selected_);
            return;
        }
        int d = a == Action::Next       ? 1
                : a == Action::Previous ? -1
                : a == Action::Down     ? 3
                : a == Action::Up       ? -3
                                        : 0;
        keyboardFocus_ = d != 0;
        selected_ = std::clamp(selected_ + d, 0, menuCount() - 1);
        target_ = std::clamp(target_, float(std::max(0, selected_ / 3 - 3) * step),
                             std::min(scrollLimit(), float(selected_ / 3 * step)));
        scrolled_ = now_;
    } else if (screen_ == Screen::App && (a == Action::Next || a == Action::Previous)) {
        int dir = a == Action::Next ? 1 : -1;
        open(selected_ + dir, dir);
    }
}
void Ui::pointerDown(int x, int y) {
    if (x < 0 || y < 0 || x >= size || y >= size)
        return;
    keyboardFocus_ = false;
    settled_ = false;
    down_ = true;
    dragging_ = false;
    pressed_ = moved_ = idle_ = now_;
    if (view_)
        view_->touch(View::Touch::Down, x / k, y / k, now_);
    downX_ = x / k;
    downY_ = lastY_ = y / k;
    startOffset_ = target_ = offset_;
    speed_ = 0;
}
void Ui::pointerMove(int x, int y) {
    float px = x / k, py = y / k;
    if (screen_ == Screen::Face && !sleeping_) {
        aimX_ = std::clamp((px - 202) / 150, -1.f, 1.f);
        aimY_ = std::clamp((py - 188) / 150, -1.f, 1.f);
    }
    if (screen_ == Screen::Menu) {
        aimX_ = sat((px - 27) / 280);
        aimY_ = std::clamp((py - 202) / 145, -1.f, 1.f);
    }
    if (!down_)
        return;
    if (view_ && view_->touch(View::Touch::Move, px, py, now_))
        return;
    dragging_ |= std::abs(px - downX_) + std::abs(py - downY_) > 10;
    if (screen_ == Screen::Face)
        lastY_ = std::abs(px - downX_) < downY_ - py ? py : downY_;
    if (dragging_ && screen_ == Screen::Menu) {
        float dt = float(std::max<uint32_t>(1, now_ - moved_));
        speed_ = lerp(speed_, (lastY_ - py) / dt, dt / (32 + dt));
        target_ = offset_ = std::clamp(startOffset_ + downY_ - py, 0.f, scrollLimit());
        lastY_ = py;
        moved_ = scrolled_ = now_;
    }
}
void Ui::pointerUp(int x, int y) {
    if (!down_)
        return;
    down_ = false;
    float px = x / k, py = y / k, dx = px - downX_, dy = py - downY_;
    if (robot_ && robot_->reading() && !dragging_ && now_ - pressed_ >= 600) {
        action(Action::Back);
        return;
    }
    if (view_ && view_->touch(View::Touch::Up, px, py, now_)) {
        dirty_ = true;
        return;
    }
    dragging_ |= std::abs(dx) + std::abs(dy) > 10;
    if (!dragging_ && now_ - pressed_ >= 600) {
        action(Action::Back);
        return;
    }
    if (robot_ && !dragging_ && !sleeping_ && robot_->tap(px,py)) return;
    if (adaptive() && screen_!=Screen::Face && !dragging_ && adaptive()->head(px,py)) {
        action(Action::Back);
        return;
    }
    if (screen_ == Screen::Face) {
        if (sleeping_) {
            play(0);
            return;
        }
        if (dy < -48 && -dy > std::abs(dx))
            action(Action::Menu);
        else if (!dragging_)
            action(Action::NextExpression);
    } else if (screen_ == Screen::App) {
        if (dy > 48 || (!adaptive() && !dragging_ && py < 72))
            action(Action::Back);
        else if (std::abs(dx) > 45)
            action(dx < 0 ? Action::Next : Action::Previous);
    } else if (dragging_) {
        float v = now_ - moved_ > 90 ? 0 : std::clamp(speed_, -2.5f, 2.5f);
        target_ = std::clamp(std::round((offset_ + v * 155) / step) * step, 0.f, scrollLimit());
        selected_ = int(target_ / step) * 3 + 4;
    } else if (!adaptive() && px < 58 && std::abs(py - 202) < 45)
        action(Action::Back);
    else
        for (int i = 0; i < menuCount(); i++) {
            auto p = slot(i, offset_, menuCount());
            if (adaptive()) p.y+=22;
            if (p.y >= (adaptive() ? 70 : 48) && p.y < (adaptive() ? 374 : 352) && std::hypot(px - p.x, py - p.y) < 40) {
                open(i);
                return;
            }
        }
}
void Ui::scroll(float delta) {
    // Same direction as the menu: the host's sign already follows the trackpad.
    if (view_) {
        view_->scroll(delta * .5f);
        return;
    }
    if (screen_ != Screen::Menu)
        return;
    keyboardFocus_ = false;
    settled_ = false;
    target_ = std::clamp(target_ + delta / k, 0.f, scrollLimit());
    scrolled_ = now_;
    aimY_ = delta > 0 ? .6f : -.6f;
    selected_ = int(std::round(target_ / step)) * 3 + 4;
}
bool Ui::update(uint32_t now) {
    now_ = now;
    applyThinking();
    const auto elapsed = now - last_;
    // A clip may already have ended while its eyes and lighting still return to neutral.
    const bool settling = previous_ != mood_ && now - started_ < 260;
    bool active = settling || (view_ && view_->scrolling()) || morph_ != (screen_ == Screen::Face ? 0 : 1) ||
                  orbit_ != (screen_ == Screen::App ? 1 : 0) || std::abs(target_ - offset_) > .05f ||
                  down_ || now - scrolled_ < 800 || now - paged_ < 660 || mood_ || attending_ || thinking_ ||
                  std::abs(gazeX_ - aimX_) + std::abs(gazeY_ - aimY_) > .02f;
    if (!dirty_ && elapsed < (active && !sleeping_ ? 16u : 33u))
        return false;
    last_ = now;
    dirty_ = false;
    float dt = float(elapsed);
    // Ease out from the displayed position in either direction, including reversals.
    auto advance = [dt](float value, bool forward, float duration) {
        const float remaining = forward ? 1 - value : value;
        if (remaining == 0 || dt == 0)
            return value;
        const float time = std::max(0.f, std::sqrt(remaining) - dt / duration);
        return forward ? 1 - time * time : time * time;
    };
    // Let the first part of an upward swipe drive the same timeline as release.
    if (screen_ == Screen::Face && down_ && dragging_ && !sleeping_) {
        const float preview = .56f * sat((downY_ - lastY_) / 115.f);
        morph_ = lerp(morph_, preview, 1 - std::exp(-dt / 22));
    } else {
        morph_ = advance(morph_, screen_ != Screen::Face, 355);
    }
    orbit_ = advance(orbit_, screen_ == Screen::App, 280);
    if (!down_ && now - scrolled_ > 110)
        target_ = std::round(target_ / step) * step;
    offset_ = lerp(offset_, target_, 1 - std::exp(-dt / 48));
    if (std::abs(offset_ - target_) < .05f)
        offset_ = target_;
    pull_ = lerp(pull_, now - scrolled_ < 360 ? 1.f : 0.f, 1 - std::exp(-dt / 110));
    if (pull_ < .001f)
        pull_ = 0;
    // A persistent desktop companion reserves gestures for input and notifications.
    if (!adaptive() && screen_ == Screen::Face && now - idle_ > 4500 && !mood_) {
        constexpr Mood idle[] = {Mood::curious, Mood::playful, Mood::shy,
                                 Mood::happy,   Mood::peek,    Mood::smug};
        play(int(idle[cycle_++ % 6]));
    }
    if (screen_ == Screen::App) {
        const float wave = std::sin(sat((now - paged_) / 440.f) * pi);
        aimX_ = direction_ * (-.72f) * wave + .32f * std::sin(now * .0019f);
        aimY_ = .65f;
    }
    auto &e = expressions[mood_];
    uint32_t t = now - started_;
    if (e.motion && t >= unsigned(e.duration)) {
        if (mood_ == int(Mood::sleepy))
            play(int(Mood::yawn));
        else if (mood_ == int(Mood::yawn))
            play(int(Mood::doze));
        else if (mood_ == int(Mood::doze))
            sleeping_ = true;
        else
            play(0);
    }
    const auto &current = expressions[mood_];
    if (current.motion) {
        pose_ = current.motion(now - started_, initial_);
    } else {
        const float remaining = 1 - smooth((now - started_) / 240.f);
        pose_ = {initial_.x * remaining, initial_.y * remaining, initial_.degrees * remaining,
                 initial_.stretch * remaining};
    }
    applyAttention(now);
    // Carry the color through interrupted clips instead of switching it on and off.
    const auto feeling = Mood(mood_);
    const float warmth = feeling == Mood::shy                           ? 1.f
                         : feeling == Mood::love                        ? .76f
                         : feeling == Mood::kiss && t > 210 && t < 2440 ? .85f
                                                                        : 0.f;
    blush_ += std::clamp(warmth - blush_, -dt / 265, dt / 480);
    const float follow = 1 - std::exp(-dt / 105);
    gazeX_ = lerp(gazeX_, aimX_, follow);
    gazeY_ = lerp(gazeY_, aimY_, follow);
    // Hold the app and grid pixels in the canvas when only the rim is alive.
    const bool stable = morph_ == 1 && ((screen_ == Screen::Menu && orbit_ == 0 && !down_ &&
                                         offset_ == target_ && now - scrolled_ > 760 && !pull_) ||
                                        (screen_ == Screen::App && orbit_ == 1 && now - paged_ > 500));
#ifdef FREDO_FLOATING
    if (adaptive_) {
        float w=350, h=screen_==Screen::Menu ? 394 : 300;
        if (view_) view_->measure(w,h);
        if (robot_ && view_==&robot_->content && !view_->expanded() &&
            (robot_->mode=="focus" || robot_->mode=="record")) w=248;
        adaptive_->advance(screen_!=Screen::Face,w,h,elapsed);
    }
#endif
    draw(!adaptive() && stable && settled_ && (!view_ || !view_->redraw(now)));
    settled_ = stable;
    return true;
}

static void eye(Raster &r, float x, float y, float w, float h, float radius, float gx, float gy,
                float closed, float bend, float lid, float slope, Color light, bool mini) {
    float hw = w * k * (1 - .17f * closed), hh = h * k;
    x *= k;
    y *= k;
    radius *= k;
    const float pupilX = x + gx * k, pupilY = y + gy * k;
    const float fold = lerp(closed, 1, smooth((closed - .61f) / .35f));
    const float height = hh * lerp(1, .115f, fold);
    const float invH = 1 / height, invR = 1 / radius;
    // The pupil disappears behind the lid before the eye becomes a thin arc.
    const float visible = 1 - smooth((closed - .58f) / .19f);
    const float glint = mini ? 1.f : radius * .196f;
    const float glintScale = .5f / glint;
    constexpr float edge = .65f;
    // Include fractional columns beyond the ellipse. Convert the implicit ellipse
    // equation to pixel distance along its normal, including the vertical sides.
    for (int i = int(std::ceil(x - hw - edge)); i <= x + hw + edge; i++) {
        const float u = (i - x) / hw, outer = (i - x) / (hw + edge);
        const float cy = y + bend * (u * u - .65f) * hh * closed;
        const float half = (height + edge) * std::sqrt(std::max(0.f, 1 - outer * outer));
        const float cut = cy + (-1 + 2 * lid + slope * u) * hh;
        const float top = std::max(cy - half, cut - edge);
        const float v2 = 1 - u * u;
        const float nx = u / hw;
        const float normal = .5f / std::sqrt(nx * nx + std::max(0.f, v2) * invH * invH);
        const float dxp = (i - pupilX) * invR;
        for (int j = int(std::ceil(top)); j <= cy + half; j++) {
            const float v = (j - cy) * invH;
            const float distance = std::min((v2 - v * v) * normal, j - cut);
            if (distance <= -edge)
                continue;
            Color c = light;
            if (!mini) {
                float dist = sat(u * u + (v + .19f) * (v + .19f));
                Color outer = mix(0x39e7fc, 0x00aede, sat(v));
                c = mix(0xf7ffff, outer, smooth(dist * .88f + .08f));
            }
            const float dyp = (j - pupilY) * invR;
            const float d = dxp * dxp + dyp * dyp;
            const float pupil = (1 - d) * radius * .5f;
            if (pupil > -edge && visible > 0) {
                Color ink =
                    mix(0x020820, 0x23477d, sat(1 - dxp * dxp * 1.8f - (dyp + .75f) * (dyp + .75f) * .85f));
                if (dxp < .1f && dyp < .2f) {
                    const float sx = (dxp + (mini ? .28f : .36f)) * radius;
                    const float sy = (dyp + (mini ? .35f : .45f)) * radius;
                    const float shine = (glint * glint - sx * sx - sy * sy) * glintScale;
                    const float dot = (dxp + .55f) * (dxp + .55f) + (dyp + .04f) * (dyp + .04f);
                    ink = mix(ink, 0xbffaff, sat((.009025f - dot) * radius * 5.26f + .5f));
                    if (shine > -edge)
                        ink = mix(ink, 0xffffff, .5f + shine / (2 * edge));
                }
                c = mix(c, ink, sat(.5f + pupil / (2 * edge)) * visible);
            }
            r.pixel(i, j, c, .5f + distance / (2 * edge));
        }
    }
}

static void symbol(Raster &r, float x, float y, float size, bool heart, int side = 0, float openness = 1) {
    Point pts[48];
    int n = heart ? 48 : 10;
    for (int i = 0; i < n; i++) {
        float a = 2 * pi * i / 48, s = std::sin(a), c = std::cos(a);
        if (heart)
            pts[i] = {x + size * s * s * s,
                      y - size * (13 * c - 5 * std::cos(2 * a) - 2 * std::cos(3 * a) - std::cos(4 * a)) /
                              16};
        else {
            const Point p = stars[side][i];
            pts[i] = {x + size * p.x, y + size * p.y};
        }
    }
    for (int i = 0; i < n; ++i)
        pts[i].y = lerp(y, pts[i].y, openness);
    r.polygon(pts, n, [&](int j, float l, float b) {
        const Color color = heart ? 0xff5388 : 0xffda38;
        for (int i = int(std::ceil(l - .5f)); i <= b + .5f; i++)
            r.pixel(i, j, color, sat(std::min(i - l, b - i) + .5f));
    });
}
static void drawGlint(Raster &r, Point center, float sx, float sy, float cs, float sn, Color tint,
                      float opacity) {
    const float w = 38 * sx * k, h = 34 * sy * k;
    const float dx = std::abs(cs) * w + std::abs(sn) * h;
    const float dy = std::abs(sn) * w + std::abs(cs) * h;
    const float x0 = center.x * k, y0 = center.y * k;
    const float ax = cs / (sx * k), ay = sn / (sx * k);
    const float bx = -sn / (sy * k), by = cs / (sy * k);
    const int start = int(x0 - dx);
    for (int y = int(y0 - dy); y <= y0 + dy; ++y) {
        float u = 37.5f + ax * (start - x0) + ay * (y - y0);
        float v = 33.5f + bx * (start - x0) + by * (y - y0);
        for (int x = start; x <= x0 + dx; ++x, u += ax, v += bx) {
            if (u < 0 || v < 0 || u >= 75 || v >= 67)
                continue;
            const int i = int(u), j = int(v);
            const auto *a = glintDistance[j] + i, *b = glintDistance[j + 1] + i;
            if (a[0] == 255 && a[1] == 255 && b[0] == 255 && b[1] == 255)
                continue;
            const float d = lerp(lerp(a[0], a[1], u - i), lerp(b[0], b[1], u - i), v - j) / 16.f;
            const float core = smooth((4.2f - d) / 1.4f);
            const float halo = 1 - smooth((d - 1) / 14);
            r.pixel(x, y, tint, opacity * (.68f * core + .17f * halo));
        }
    }
}

// A stationary 4x4 pattern distributes fractional RGB565 levels at the edges.
static Ui::Pixel quantize(Color c, int x, int y) {
    if constexpr (sizeof(Ui::Pixel) == 4)
        return pack(c);
    constexpr uint8_t threshold[] = {0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5};
    const unsigned d = threshold[(y & 3) * 4 + (x & 3)];
    return pack(c + (d >> 1) * 0x10001 + (d >> 2) * 0x100);
}

// Sample the baked contour with a fixed-point inverse transform. Only the
// silhouette needs fractional coverage. Draw contiguous rows into the canvas.
static void litHead(Raster &r, float cx, float cy, float sx, float sy, float cs, float sn, Color body,
                    Color rim, float blue, float relief) {
    constexpr int unit = 4096;
    const float ax = unit / (2 * sx * k), ay = unit / (2 * sy * k);
    const int du = int(std::round(cs * ax)), dv = int(std::round(-sn * ay));
    const float rx = k * (151 * sx * std::abs(cs) + 166 * sy * std::abs(sn)) + 3;
    const float ry = k * (151 * sx * std::abs(sn) + 166 * sy * std::abs(cs)) + 3;
    const int left = std::max(0, int(cx * k - rx)), right = std::min(Ui::size, int(cx * k + rx) + 1);
    const int top = std::max(0, int(cy * k - ry)), bottom = std::min(Ui::size, int(cy * k + ry) + 1);
#ifdef FREDO_FLOATING
    const float morph = r.layout ? smooth(r.layout->open.value) : 0;
#endif
    const float coverageScale = .25f * k * std::min(sx, sy) / 1.85f;
    Color tinted[64];
    if (blue < 1)
        for (int i = 0; i < 64; ++i)
            tinted[i] = mix(body, rim, .67f * i / 63);
    for (int y = top; y < bottom; ++y) {
        const float dy = y - cy * k;
        int u = 84 * unit + int(((left - cx * k) * cs + dy * sn) * ax);
        int v = 84 * unit + int((dy * cs - (left - cx * k) * sn) * ay);
        auto *row = r.data + y * Ui::size;
        for (int x = left; x < right; ++x, u += du, v += dv) {
            if (unsigned(u) >= 168 * unit || unsigned(v) >= 168 * unit)
                continue;
            const auto *a = headDistance + (v >> 12) * 169 + (u >> 12);
            int d = a[0];
            if (d < 15 && !r.layout)
                continue;
            // The inner area has no halo. Avoid three reads and two interpolations there.
            if (d < 200) {
                const int fx = (u >> 4) & 255, fy = (v >> 4) & 255;
                const int p = (256 - fx) * d + fx * a[1];
                const int q = (256 - fx) * a[169] + fx * a[170];
                d = ((256 - fy) * p + fy * q + 32768) >> 16;
            }
#ifdef FREDO_FLOATING
            if (r.layout) {
                // Blend the baked silhouette into a soft rectangle. Keep a shallow
                // waist and level the shoulders as the content grows.
                const float u0 = (u / float(unit) - 84) / 66.4f;
                const float v0 = (v / float(unit) - 84 + 5.5f) / 66.4f;
                const float ax0 = std::abs(u0), ay0 = std::abs(v0);
                const float hw = sx * 132.8f, hh = sy * 132.8f;
                const float radius = std::min(48.f, std::min(hw,hh)*.48f);
                const float waist = 1-sat(ay0*1.45f);
                const float pinch = 1-sat(ax0*1.6f);
                float qx = (ax0-1)*hw + radius + 4*waist*waist;
                float qy = (ay0-1)*hh + radius + (v0<0 ? 29.f : 5*pinch*pinch);
                if (v0<0) qy -= 3*u0*(1-morph);
                const float dx=std::max(qx,0.f), dy0=std::max(qy,0.f);
                const float card = radius - std::sqrt(dx*dx + dy0*dy0) - std::min(0.f,std::max(qx,qy));
                const float scale = std::min(sx,sy);
                const float distance = lerp((d-32)*.25f*scale,card,morph);
                if (distance < -1) continue;
                r.layout->alpha[y*Ui::size+x] = uint8_t(255*smooth(.5f+distance*k*.68f));
                d=std::clamp(int(32+4*distance/lerp(scale,.72f,morph)),0,255);
            }
#endif
            const int glow = haloIndex[d];
            Color c = blueSurface[(((v + unit) >> 13) << 6) + glow];
            if (blue < 1)
                c = blue <= 0 ? tinted[glow] : mix(tinted[glow], c, blue);
            if (relief < 1)
                c = mix(body, c, relief);
#ifdef FREDO_FLOATING
            if (r.layout && morph > 0) {
                const float rimLight = sat(1 - (d - 32) / 100.f);
                const Color matte = mix(mix(0x0b293c, 0x061c2b, sat(v / float(145 * unit))),
                                        0x308bb0, .24f * rimLight * rimLight);
                c = mix(c, matte, morph);
            }
#endif
            if (d < 44 && !r.layout)
                r.pixel(x, y, c, smooth(.5f + (d - 32) * coverageScale));
            else
                row[x] = quantize(c, x, y);
        }
    }
}

// A narrow, antialiased fold. Follow the circular rim in pixels.
// Restrict shading to the band itself, without a blur buffer or a second mask.
static void foldColumn(Raster &r, int x, float edge, float strength) {
    if (strength <= 0) return;
    for (int j = int(edge - 13*k); j <= edge + 10*k; ++j) {
        const float dy = j - edge;
        const float falloff = sat(1 - std::abs(dy) / ((dy < 0 ? 13 : 10)*k));
        const float line = sat(.5f + .54f*k - std::abs(dy));
        r.pixel(x, j, 0x79e8fa, strength * (.23f*falloff*falloff + .67f*line));
    }
}

#ifdef FREDO_FLOATING
// Two uneven lobes of the same gel. Sample the silhouette once per column;
// the short fade underneath joins the head to the card without a divider.
static void crest(Raster &r, float x, float top, float span, float reveal, float stretch) {
    if (reveal <= 0)
        return;
    const float shoulder = top + 29;
    const float height = 26 * stretch * reveal;
    for (int i = int((x - span) * k); i <= (x + span) * k; ++i) {
        const float u = (i / k - x) / span;
        const float peak = u < 0 ? .39f : .42f;
        const float amplitude = u < 0 ? .78f : 1.f;
        const float a = std::abs(u);
        const float lobe = a < peak ? lerp(.54f, amplitude, smooth(a / peak))
                                    : amplitude * (1 - smooth((a - peak) / (1 - peak)));
        const float edge = shoulder - height * lobe;
        const float fade = 1 - smooth((a - .48f) / .52f);
        const int end = std::min(Ui::size, int((shoulder + 30) * k));
        const int start = int(top * k) - 2;
        for (int j = std::max(0, start); j < end; ++j) {
            const float d = j / k - edge;
            const float cover = smooth(.5f + d * k * .68f);
            if (j <= shoulder * k + 2) {
                auto &alpha = r.layout->alpha[j * Ui::size + i];
                // Rebuild the animated strip over the cached, flat shoulders.
                if (r.layout->open.value >= 1)
                    alpha = uint8_t(255 * cover);
                else
                    alpha = std::max(alpha, uint8_t(255 * cover * reveal));
            }
            if (d < -1)
                continue;
            const float halo = sat(1 - d / 20);
            const float soft = sat(1 - d / 53);
            const float glow = fade * (.18f * soft * soft + .46f * halo * halo);
            const Color gel = mix(0x0b293c, 0x41d4fd, glow + .09f * halo * halo);
            r.pixel(i, j, gel, reveal * (1 - smooth((j / k - shoulder) / 29)));
        }
    }
    // A short reflection follows the crown of the higher lobe.
    if (reveal < .55f)
        return;
    const float shine = smooth((reveal - .55f) / .45f);
    Point prev{};
    for (int i = 0; i <= 8; ++i) {
        const float t = i / 8.f;
        Point p{x + span * (.44f + .16f * t), shoulder - height + 5 + 4 * t * t + t};
        if (i)
            r.line(prev.x, prev.y, p.x, p.y, 1.25f, 0x55ebf6, .74f * shine);
        prev = p;
    }
}

#endif

template <typename Features>
static void drawFace(Raster &r, const Expression &e, const Expression &prev, Mood mood, Pose pose, float t,
                     float phase, float m, float angle, float pull, float gazeX, float gazeY, float blink,
                     float reaction, float blush, const Features &start, Features &face) {
    const float breath = std::sin(phase) * (r.layout ? .25f : 1.f);
    float progress = smooth(t / 260);
    float s = lerp(1.f + .012f * breath, .18f, m);
    float turn = pose.degrees * pi / 180 * (1 - m), sn = std::sin(turn), cs = std::cos(turn);
    float ca = std::cos(angle), sa = std::sin(angle);
    float cx = 202 - (175 + 4 * pull) * m * ca + pose.x * (1 - m);
    float cy = lerp(188 + breath * 2 + pose.y, 202, m) - (175 + 4 * pull) * m * sa;
#ifdef FREDO_FLOATING
    if (auto *frame=r.layout) {
        m=sat(frame->open.value);
        const float free=1-m;
        turn=pose.degrees*pi/180*free;
        cs=std::cos(turn); sn=std::sin(turn);
        const float scale=140.f/265.6f;
        const float sx=frame->width/265.6f*lerp(pose.scale_x()*(1+.012f*breath),1,m);
        const float sy=frame->height/265.6f*lerp(pose.scale_y()*(1+.012f*breath),1,m);
        cx=202+pose.x*scale*free;
        cy=202+11*sy+(pose.y+2*breath)*scale*free;
        face.scale=std::min(sx,sy);
        face.cx=cx;
        face.cy=cy;
        const Color body=mix(mix(prev.top,e.top,progress),mix(prev.core,e.core,progress),.36f);
        const float blue=lerp(prev.top==expressions[0].top?1.f:0.f,e.top==expressions[0].top?1.f:0.f,progress);
        const bool settled = m == 1 && !frame->w.speed && !frame->h.speed;
        const bool badge = face.badge;
        if (settled && frame->cachedWidth == frame->width && frame->cachedHeight == frame->height &&
            frame->cachedBadge == badge) {
            std::copy_n(frame->background.data(), Ui::pixels, r.data);
        } else {
            // The crest rebuilds its own coverage strip after this cached pass.
            std::memset(frame->alpha, 0, Ui::pixels);
            litHead(r,cx,cy,sx,sy,cs,sn,body,mix(prev.rim,e.rim,progress),lerp(blue,1,m),1);
            frame->cachedWidth = settled ? frame->width : 0;
            frame->cachedHeight = frame->height;
            frame->cachedBadge = badge;
            if (settled)
                frame->background.assign(r.data, r.data + Ui::pixels);
        }
        const float gx=lerp(85.5f*sx,frame->width/2-39,m);
        const float gy=lerp(-107.5f*sy,-frame->height/2-11*sy+47,m);
        const float shine=lerp(scale,.46f,m);
        drawGlint(r,{cx+gx*cs-gy*sn,cy+gx*sn+gy*cs},shine,shine,cs,sn,mix(prev.glint,e.glint,progress),face.glint*(1-m));
        s=lerp(scale*(1+.012f*breath),.235f,m);
        cy=lerp(cy,frame->eyesY,m);
    }
#endif
    if (!r.layout) {
        face.scale = s;
        face.cx = cx;
        face.cy = cy;
    }
    auto local = [&](float x, float y) -> Point {
        return {cx + (x * cs - y * sn) * s, cy + (x * sn + y * cs) * s};
    };
    // The left half travels outside the round panel. The right cheek
    // lengthens into a flexible rim; the eyes counter-rotate independently.
    Point pts[120];
    float blend = smooth((m - .34f) / .66f);
    // Stretch along the left edge, then tuck in above an open card.
    const float cap = smooth((sa - .34f) / .66f);
    const float relief = 1 - smooth(m / .34f);
    const bool vertical = sa > .7071f;
    // Stretch on arrival and settle without pushing the eyes past the bezel.
    auto spring = [](float u) { return smooth((u - .60f) / .28f) * (1 - smooth((u - .88f) / .12f)); };
    const float flex = std::max(spring(m), spring(angle * 2 / pi));
    const float stretch =
        lerp(1.02f, 1.f, cap) * (1 - .025f * breath + .12f * pull * (1 - cap) + .07f * flex);
    const float width = 1 + .025f * breath - .09f * pull - .04f * flex;
    const float press = std::max(blink, reaction);
    if (!r.layout && blend > 0) {
        for (int i = 0; i < 120; i++) {
            float dx = outline[i].x - 202, dy = outline[i].y - 188;
            auto p = local(dx * pose.scale_x(), dy * pose.scale_y());
            const float ry = rimOutline[i].y * stretch;
            // Keep the cheeks and the small central pinch from the shared rim curve.
            const float reach = std::abs(rimOutline[i].y) / 134.f;
            const float depth = rimOutline[i].x * lerp(width, 1 + .016f * breath - .035f * flex, cap);
            float surface = depth;
            if (i <= 60 && reach > .46f) {
                const float edge = 202 - std::sqrt(202.f * 202 - ry * ry);
                const float u = (reach - .46f) / .36f;
                const float tail = edge + 11 * (1 - smooth(u)) - .6f - 8 * smooth(u - 1);
                const float side = lerp(depth - 6 * smooth((reach - .55f) / .45f), tail, smooth(u * 1.6f));
                // Follow the glass with vanishing thickness and slope at the tips.
                const float t = sat((134 - std::abs(rimOutline[i].y)) / 60);
                const float tip = edge + 11 * t * t * (.45f + .55f * t) - .5f;
                const float upper = lerp(depth, tip, smooth((reach - .49f) / .13f));
                surface = lerp(side, upper, cap);
            } else if (i > 60) {
                surface = lerp(depth - 6 * smooth((reach - .55f) / .45f), -12.f, cap);
            }
            surface -= 1.6f * press * cap * (1 - smooth(std::abs(ry) / 105.f));
            const float rx = surface - 27 + 4 * pull;
            p.x = lerp(p.x, cx + rx * ca - ry * sa, blend);
            p.y = lerp(p.y, cy + rx * sa + ry * ca, blend);
            const float tension = 4 * blend * (1 - blend);
            p.x -= tension * (62 * reach * reach * reach * reach - 8);
            pts[i] = vertical ? Point{p.y, p.x} : p;
        }
    }
    const Color faceColor = mix(mix(prev.top, e.top, progress), mix(prev.core, e.core, progress), .36f);
    const Color body = mix(faceColor, 0x092331, blend);
    const auto solid = pack(body);
    if (!r.layout && m <= .34f) {
        const float blue = lerp(prev.top == expressions[0].top ? 1.f : 0.f,
                                e.top == expressions[0].top ? 1.f : 0.f, progress);
        litHead(r, cx, cy, s * pose.scale_x(), s * pose.scale_y(), cs, sn, body,
                mix(prev.rim, e.rim, progress), blue, relief);
    } else if (!r.layout) {
        const Color base = unpack(solid);
        r.polygon(pts, 120, [&](int j, float left, float right) {
            const int first = int(std::ceil(left)), last = int(std::floor(right));
            const int l = std::max(0, first), end = std::min(Ui::size, last + 1);
            if (end <= l)
                return;
            auto paint = [&](int i, Color c, float coverage) {
                r.pixel(vertical ? j : i, vertical ? i : j, c, coverage);
            };
            const float x = (vertical ? j : right) / k - 202;
            const float y = (vertical ? right : j) / k - 202;
            const float along = std::abs(y * ca - x * sa);
            const float fade = blend * smooth((along - 56) / lerp(51.f, 66.f, cap));
            const Color fill = fade > 0 ? mix(base, 0, fade) : body;
            if (fade > 0) {
                for (int i = l; i < end; ++i) {
                    const int px = vertical ? j : i, py = vertical ? i : j;
                    r.data[py * Ui::size + px] = quantize(fill, px, py);
                }
            } else if (vertical) {
                for (int i = l; i < end; ++i)
                    r.data[i * Ui::size + j] = solid;
            } else {
                std::fill(r.data + j * Ui::size + l, r.data + j * Ui::size + end, solid);
            }
            paint(first - 1, fill, first - left);
            paint(last + 1, fill, right - last);
            if (blend > 0 && right > 0 && right < Ui::size) {
                const float ink = blend * (1 - fade) * (1 - smooth((along - 48) / lerp(52.f, 73.f, cap)));
                paint(last, expressions[0].rim, ink * (1 - (right - last)));
                paint(last + 1, expressions[0].rim, ink * (right - last));
                if (vertical && cap > 0 && along < 105) {
                    const float light = 1 - smooth(along / 105.f);
                    foldColumn(r, j, right, blend*cap*light*.78f);
                }
            }
        });
    }
    if (!r.layout && relief > 0) {
        const float sx = pose.scale_x(), sy = pose.scale_y();
        const auto center = local(85.5f * sx, -107.5f * sy);
        drawGlint(r, center, s * sx, s * sy, cs, sn, mix(prev.glint, e.glint, progress), relief * face.glint);
    }
    auto pulse = [&](float a, float b, float c, float d) {
        return smooth((t - a) / (b - a)) * (1 - smooth((t - c) / (d - c)));
    };
    const float yawn = mood == Mood::yawn ? pulse(420, 1600, 2260, 3430) : 0;
    const float kiss = mood == Mood::kiss ? pulse(250, 650, 2380, 3000) : 0;
    const float sleep = mood == Mood::doze
                            ? std::max({pulse(0, 850, 1240, 1680) * .56f,
                                        pulse(1750, 2640, 3070, 3560) * .84f, smooth((t - 3350) / 1500)})
                            : 0;
    // Soft cheek tint beneath the eyes. Restrict blending to two small ellipses.
    const float warmth = smooth(blush) * relief;
    if (warmth > 0) {
        const float rx = (22 + 9 * warmth) * s * k;
        const float ry = (13 + 6 * warmth) * s * k;
        const float invX = 1 / rx, invY = 1 / ry;
        for (int side : {-1, 1}) {
            auto p = local(side * 79, 54 - 3 * warmth);
            const float x = p.x * k, y = p.y * k;
            for (int j = int(y - ry); j <= y + ry; ++j) {
                const float v = (j - y) * invY;
                for (int i = int(x - rx); i <= x + rx; ++i) {
                    const float u = (i - x) * invX;
                    const float f = 1 - u * u - v * v;
                    if (f > 0)
                        r.pixel(i, j, 0xff7697, .54f * warmth * f * f);
                }
            }
        }
    }
    const float wink = mood == Mood::playful ? pulse(145, 335, 850, 1160) : 0;
    const float flinch = mood == Mood::sneeze ? pulse(1110, 1290, 1540, 1830) : 0;
    const float excite = mood == Mood::boo ? pulse(220, 570, 770, 960) : 0;
    // Ease from what was actually visible, even if the previous clip was interrupted.
    const float enter = smooth(t / 165);
    auto from = [&](float value, float target) { return lerp(value, target, enter); };
    const float happy = mood == Mood::happy     ? pulse(25, 190, 1010, 1320)
                        : mood == Mood::content ? pulse(0, 380, 915, 1300)
                                                : 0;
    float rest = 0;
    if (mood == Mood::sleepy)
        rest = .19f + .32f * pulse(650, 1150, 1250, 1550) + .36f * smooth((t - 1580) / 840);
    if (mood == Mood::yawn)
        rest = .55f - .20f * pulse(0, 465, 540, 875) + .14f * smooth((t - 3000) / 600);
    if (mood == Mood::doze)
        rest = std::max(.33f + .36f * (1 - smooth(t / 1550)) + .20f * smooth((t - 1550) / 1600), sleep);
    const float shut = std::max({rest, happy, yawn, flinch, excite * .92f});
    const bool smiling = mood == Mood::happy || mood == Mood::content;
    face.bend = from(start.bend, smiling ? .35f : -.28f);
    const float emblem = mood == Mood::starry ? -pulse(0, 235, 625, 875)
                         : mood == Mood::love ? pulse(20, 305, 1970, 2330)
                                              : kiss;
    face.emblem = from(start.emblem, emblem);
    const float amount = std::abs(face.emblem);
    const float unfold = smooth((amount - .43f) / .57f);
    float lookX = gazeX * 14, lookY = gazeY * 16;
    if (mood == Mood::suspicious) {
        lookX = lerp(lookX, -16 + 31 * smooth((t - 990) / 240), pulse(0, 340, 1770, 2280));
        lookY = 2;
    } else if (mood == Mood::dizzy) {
        const float orbit = pulse(0, 325, 1560, 2330);
        const float angle = t * .013f - .0000014f * t * t;
        lookX = lerp(lookX, std::sin(angle) * 18, orbit);
        lookY = lerp(lookY, std::cos(angle) * 16, orbit);
    } else if (mood == Mood::shy) {
        const float away = pulse(0, 490, 1460, 2220);
        lookX = lerp(lookX, -13 + 8 * smooth((t - 1210) / 420), away);
        lookY = lerp(lookY, 14, away);
    } else if (mood == Mood::peek || mood == Mood::curious) {
        const float interest = mood == Mood::peek ? pulse(150, 530, 1510, 1940) : pulse(0, 420, 900, 1360);
        lookX = lerp(lookX, mood == Mood::peek ? -17.f : 10.f, interest);
        lookY = lerp(lookY, -9, interest);
    } else if (mood == Mood::sleepy || mood == Mood::doze) {
        lookY = 8;
    }
    face.gx = from(start.gx, lookX);
    face.gy = from(start.gy, lookY);
#ifdef FREDO_FLOATING
    if (r.layout && m > .68f) {
        const float rise = smooth((m - .68f) / .32f);
        const float bounce = std::clamp((r.layout->open.value - 1) * 6, 0.f, .12f);
        const float lift = 1 + bounce + .032f * std::sin(phase) - .055f * std::max(blink, shut);
        crest(r, cx, r.layout->top(), r.layout->width * .255f, rise, lift);
        cy -= (lift - 1) * 12 * rise;
    }
#endif
    for (int i = 0; i < 2; i++) {
        const auto a = prev.eyes[i], b = e.eyes[i];
        auto pos = local(lerp(a.x, b.x, progress) - 202, lerp(a.y, b.y, progress) - 188);
        const float side = i ? 1.f : -1.f;
        face.closed[i] = from(start.closed[i], std::max(shut, i ? wink : 0.f));
        const float closed = std::max({blink, face.closed[i], reaction, smooth(amount / .43f)});
        float lid = 0, slope = 0;
        if (mood == Mood::angry) {
            lid = .38f;
            slope = -.32f * side;
        } else if (mood == Mood::worried) {
            lid = .26f;
            slope = .29f * side;
        } else if (mood == Mood::curious && !i) {
            lid = .21f;
            slope = .09f;
        } else if (mood == Mood::smug) {
            lid = i ? .025f : .20f;
            slope = side * .11f;
        } else if (mood == Mood::suspicious) {
            lid = (i ? .39f : .31f) + .08f * pulse(740, 960, 1090, 1340);
            slope = side * .095f;
        } else if (mood == Mood::sleepy || mood == Mood::yawn) {
            lid = .23f;
        }
        face.lid[i] = from(start.lid[i], lid);
        face.slope[i] = from(start.slope[i], slope);
        // Change shape at the narrowest point of a blink, never stack two eyes.
        if (unfold > 0) {
            const bool heart = face.emblem > 0;
            float beat = heart ? .96f + .055f * std::sin(t * .009f) : .96f + .06f * std::sin(t * .012f);
            symbol(r, pos.x, pos.y, s * lerp(30, heart ? 36.f : 49.f, unfold) * beat, heart, i,
                   .12f + .88f * unfold);
        } else {
            const float w = lerp(a.w, b.w, progress) * s * (1 - .11f * relief);
            const float h = lerp(a.h, b.h, progress) * s * (1 - .17f * relief);
            const float lidWeight = 1 - smooth(closed);
            eye(r, pos.x, pos.y, w, h, lerp(a.r, b.r, progress) * s * (1 - .06f * relief),
                lerp(face.gx, face.gx * .68f + 5, relief) * s,
                lerp(face.gy, face.gy * .56f + 1, relief) * s, closed,
                lerp(lerp(face.bend, .35f, reaction), 0, smooth(amount / .43f)), face.lid[i] * lidWeight,
                face.slope[i] * lidWeight, 0xD6F6FF, m > .8f);
        }
    }
    const float inhale =
        mood == Mood::sneeze ? pulse(110, 395, 455, 615) * .52f + pulse(640, 1050, 1130, 1300) : 0;
    const float surprise = mood == Mood::surprised ? pulse(0, 185, 460, 760)
                           : mood == Mood::boo     ? pulse(795, 1040, 1360, 1810)
                                                   : 0;
    const float blast = mood == Mood::sneeze ? pulse(1200, 1350, 1410, 1650) : 0;
    face.mouthW = from(start.mouthW, 22 * yawn + 9 * inhale + 23 * blast + 10 * surprise);
    face.mouthH = from(start.mouthH, 32 * yawn + 11 * inhale + 10 * blast + 13 * surprise);
    auto mouth = local(0, (65 + 3 * yawn) * pose.scale_y());
    if (face.mouthH > .5f && relief > 0) {
        const float w = face.mouthW * s * k, h = face.mouthH * s * k;
        const float extent = std::max(w, h) + 1;
        const float x = mouth.x * k, y = mouth.y * k;
        for (int j = int(y - extent); j <= y + extent; ++j)
            for (int i = int(x - extent); i <= x + extent; ++i) {
                const float u = ((i - x) * cs + (j - y) * sn) / w;
                const float v = ((j - y) * cs - (i - x) * sn) / h;
                const float alpha = sat(.5f + (1 - u * u - v * v) * .5f * std::min(w, h));
                if (alpha <= 0)
                    continue;
                const float tongue = smooth((v - .46f - .25f * u * u) * 8) * smooth(face.mouthH / 23);
                r.pixel(i, j, mix(0x030719, 0xf57495, tongue), alpha * relief);
            }
    }
    if (mood == Mood::playful && relief > 0) {
        const float grin = pulse(50, 265, 1130, 1370) * relief;
        const float open = pulse(160, 350, 1000, 1190);
        const float out = pulse(280, 555, 832, 1100);
        const float tip = pulse(365, 600, 790, 1070);
        const float flick = pulse(390, 515, 535, 750);
        mouth = local(1, 56);
        // Draw the lip and tongue in the same tilted frame, clipping the root
        // against the smile. The tip trails the jaw and curls back first.
        if (grin > .01f) {
            const float scale = k * s, span = 28 * grin;
            const float length = 20 * out + 5 * tip + 3 * flick;
            for (int j = int(mouth.y * k - 20 * scale); j <= mouth.y * k + 42 * scale; ++j) {
                const float dy = (j - mouth.y * k) / scale;
                for (int i = int(mouth.x * k - 38 * scale); i <= mouth.x * k + 38 * scale; ++i) {
                    const float dx = (i - mouth.x * k) / scale;
                    const float x = dx * cs + dy * sn, y = dy * cs - dx * sn;
                    const float u = x / span;
                    const float lip = -(6 * u * u + 2 * u) * grin;
                    const float lower = lip + 3 + 14 * open * (1 - u * u);
                    const float inside = std::min({span - std::abs(x), y - lip, lower - y});
                    if (inside > -1)
                        r.pixel(i, j, 0x020619, grin * sat(.5f + inside * scale));
                    if (length < .5f || y < 2 || y > length + 5)
                        continue;
                    const float v = sat((y - 4) / length);
                    const float center = 2 + (6 * tip + 3 * flick) * v * v;
                    const float half = (14 - 2 * v) * smooth(out * 3);
                    const float side = (x - center) / std::max(half, .1f);
                    const float cap = sat((v - .53f) / .47f);
                    const float edge = (1 - side * side - cap * cap) * half * .5f;
                    const float root = y - 4 - side * side * 3;
                    const float coverage = sat(.5f + std::min(edge, root) * scale);
                    if (coverage > 0) {
                        const float crease = sat(1.2f - std::abs(x - center)) * (1 - smooth(v * 1.8f));
                        const Color pink = mix(0xc94970, 0xff819c, smooth(v * 2));
                        r.pixel(i, j, mix(pink, 0x9a3158, crease * .7f), coverage * smooth(out * 4));
                    }
                }
            }
        }
    }
    if (mood == Mood::kiss && relief > 0) {
        // Each heart leaves on a forward nod and rises on its own arc.
        for (float launch : {720.f, 1660.f, 2460.f}) {
            const float a = sat((t - launch) / 685);
            if (a <= 0 || a >= 1)
                continue;
            const float size = 15 * pulse(launch, launch + 155, launch + 415, launch + 685) * relief;
            const float side = launch == 1660 ? -1.f : 1.f;
            symbol(r, mouth.x + side * 72 * smooth(a), mouth.y - 47 * a * a, size, true);
        }
    }
}

static void label(lv_layer_t &layer, const char *text, const lv_font_t *font, float x, float y, Color color,
                  float alpha) {
    lv_draw_label_dsc_t d;
    lv_draw_label_dsc_init(&d);
    d.font = font;
    d.text = text;
    d.align = LV_TEXT_ALIGN_CENTER;
    d.color = lv_color_hex(color);
    d.opa = uint8_t(255 * sat(alpha));
    constexpr int halfWidth = int(157 * k + .5f);
    int left = int(k * x) - halfWidth, top = int(k * y) - font->line_height / 2;
    lv_area_t area{left, top, left + 2 * halfWidth - 1, top + font->line_height * 2};
    lv_draw_label(&layer, &d, &area);
}

static void card(Raster &r, lv_obj_t *canvas, int i, float shift, float opacity) {
    if (opacity <= .005f)
        return;
    const auto &app = apps[i];
    const float x = 202 + shift;
    Color ink = mix(0, app.fg, opacity);
    bool graph = i == 0 || i == 1 || i == 4 || i == 6 || i == 7 || i == 8 || i == 9 || i == 10 || i == 12 ||
                 i == 15 || i == 16 || i == 17 || i == 18;
    float center = graph ? 183 : 202;
    const size_t len = std::strlen(app.title);
    const lv_font_t *title = len <= 5 ? &fredo68 : len <= 9 ? &fredo48 : &fredo34;
    float gap = len <= 5 ? 59 : 49;
    lv_point_t dimensions;
    lv_text_get_size(&dimensions, app.name, &fredo22, 0, 0, 360, LV_TEXT_FLAG_NONE);
    const float width = dimensions.x / k;
    r.mask(app.mask, x - width * .5f - 15, center - gap, 23, app.fg, opacity);
    lv_layer_t layer;
    lv_canvas_init_layer(canvas, &layer);
    label(layer, app.name, &fredo22, x + 15, center - gap, app.fg, opacity);
    label(layer, app.title, title, x, center, 0xf4f6fb, opacity);
    label(layer, app.detail, &fredo22, x, center + gap, 0xb6bac4, opacity);
    lv_canvas_finish_layer(canvas, &layer);
    float y = center + gap + 40;
    if (i == 0 || i == 17) {
        constexpr int heights[] = {4, 9,  6,  12, 19, 10, 5,  10, 16, 7, 13, 9,
                                   5, 12, 17, 10, 6,  9,  14, 8,  4,  7, 3};
        for (int j = 0; j < 23; j++)
            r.line(x - 88 + j * 8, y - heights[j], x - 88 + j * 8, y + heights[j], 1.8f,
                   i == 0 && j > 13 ? mix(0, ink, .25f) : ink);
    } else if (i == 8) {
        Point p[] = {{-91, 0}, {-55, 0}, {-46, -6}, {-38, 0}, {-25, 0}, {-15, 10}, {-6, -20},
                     {6, 18},  {14, 0},  {32, 0},   {39, -6}, {48, 0},  {90, 0}};
        for (int j = 1; j < 13; j++)
            r.line(x + p[j - 1].x, y + p[j - 1].y, x + p[j].x, y + p[j].y, 1.4f, ink);
    } else if (i == 1) {
        for (int j = 0; j < 13; j++) {
            float a = x - 67 + j * 12, b = y - 14 + j * 7 % 16;
            r.line(a, b, a - 4, b + 10, 1.4f, mix(0, ink, .42f + (j % 4) * .18f));
        }
    } else if (i == 7 || i == 12 || i == 18) {
        for (int j = 0; j < 5; j++)
            r.line(x - 86 + j * 36, y, x - 58 + j * 36, y, 2.5f,
                   j < (i == 7 ? 3 : 4) ? ink : mix(0, ink, .2f));
    } else if (i == 6 || i == 15) {
        r.line(x - 90, y + 12, x + 90, y + 12, 1, mix(0, ink, .35f));
        r.arc(x, y + 63, 80, -2.44f, -.70f, 1.2f, ink);
        r.circle(x + (i == 6 ? 0 : 46), y + (i == 6 ? -17 : -3), 5, ink);
    } else if (graph) {
        for (int j = -10; j <= 10; j++)
            r.line(x + j * 9, y + 8, x + j * 9, y - (j % 5 ? 0 : 7), 1.3f,
                   mix(0, ink, 1 - std::abs(j) * .075f));
        r.line(x - 4, y - 17, x, y - 13, 1.5f, ink);
        r.line(x, y - 13, x + 4, y - 17, 1.5f, ink);
    }
}
void Ui::draw(bool staticContent) {
    Raster r{buffer_};
#ifdef FREDO_FLOATING
    r.layout=adaptive();
#endif
    constexpr int band = 72;
    const bool top = screen_ == Screen::App;
    const auto backdrop = pack(!r.layout && top && view_ ? mix(0, surface, smooth(orbit_)) : 0);
    if (!staticContent)
        std::fill_n(buffer_, pixels, backdrop);
    else if (top)
        std::fill_n(buffer_, size * band, backdrop);
    else
        for (int y = 0; y < size; y++)
            std::fill_n(buffer_ + y * size, band, 0);
    const float m = morph_, o = orbit_;
    const float menu = r.layout ? (screen_==Screen::Menu ? smooth(r.layout->reveal)*(1-smooth(o)) : 0) : smooth((m - .21f) / .76f) * (1 - smooth(o / .53f));
    const int extra = menuCount()-count;
    const float page = smooth((now_ - paged_) / 175.f);
    const float sway = direction_ * (1 - page);
    auto face = [&]() {
        const int blinkPeriod = r.layout ? 7200 : 3530;
        const int untilBlink = blinkPeriod - 230 - int(now_ % blinkPeriod);
        const float blink = std::max(
            mood_ == 0 && now_ - started_ > 300 ? smooth(1 - std::abs(untilBlink) / 95.f) : 0.f,
            std::max(attentionBlink(), thinkingBlink()));
        const float t = now_ - paged_;
        float react = o * smooth((t - 460) / 170) * (1 - smooth((t - 840) / 230));
        const int sample = selected_-extra;
        if (view_ || (sample != 0 && sample != 2 && sample != 6 && sample != 8 && sample != 12 &&
            sample != 15 && sample != 18))
            react = 0;
        const float wave = direction_ * std::sin(sat(t / 440) * 2 * pi) * (1 - sat(t / 440));
        features_.glint = 1 - gearsIn();
        features_.badge = robot_ && robot_->badgeOutside();
        drawFace(r, expressions[mood_], expressions[previous_], Mood(mood_), pose_, now_ - started_,
                 (now_ % 8000) * pi / 4000, m, o * pi / 2 - .082f * wave, pull_, gazeX_, gazeY_, blink, react,
                 blush_, startFeatures_, features_);
    };
    if (r.layout) face();
    if (!staticContent && menu > 0) {
        for (int i = 0; i < menuCount(); i++) {
            auto p = slot(i, offset_, menuCount());
            if (r.layout) p.y+=22;
            if (p.y < -38 || p.y > 442)
                continue;
            const auto *saved = i<extra ? &robot_->modules[i] : nullptr;
            const auto &app = apps[saved ? i%count : i-extra];
            const float scale = r.layout ? menu*smooth((p.y-55)/44)*smooth((394-p.y)/44)
                                          : menu * smooth((p.y + 18) / 70) * smooth((419 - p.y) / 67);
            if (scale < .025f)
                continue;
            const float zoom = scale * (1 + .08f * smooth(1 - std::abs(p.y - 202) / step));
            float x = p.x + (1 - menu) * 20;
            bool active = (keyboardFocus_ && selected_ == i) ||
                          (down_ && !dragging_ && std::hypot(downX_ - p.x, downY_ - p.y) < 39);
            if (active)
                r.circle(x, p.y, 38 * zoom, 0x66eeed);
            r.circle(x, p.y, (active ? 35 : 37) * zoom, app.bg);
            auto mask = saved ? iconMask(saved->icon.c_str()) : app.mask;
            if (mask) r.mask(mask, x, p.y, 38 * zoom, app.fg, 1);
            else if (zoom>.5f) {
                lv_layer_t layer;
                lv_canvas_init_layer(canvas_,&layer);
                label(layer,saved->initials.c_str(),&fredo34,x,p.y,app.fg,zoom);
                lv_canvas_finish_layer(canvas_,&layer);
            }
        }
        float show = menu * (1 - smooth((float(now_ - scrolled_) - 480) / 220));
        if (scrollLimit() > 0 && show > 0) {
            float a = (-35 + 67 * offset_ / scrollLimit()) * pi / 180;
            if (r.layout) {
                float y=108+155*offset_/scrollLimit();
                r.line(357,y,357,y+37,1.5f,0x56e3dc,show);
            } else r.arc(202, 202, 194, a, a + .196f, 1.45f, mix(0, 0x56e3dc, show));
        }
    }
    const float appAlpha = r.layout ? (top ? smooth(r.layout->reveal)*smooth(o) : 0) : smooth((o - .43f) / .41f);
    if (!staticContent && view_ && appAlpha > 0) {
        view_->draw(r, canvas_, now_, appAlpha * smooth((now_ - paged_) / 195.f));
    } else if (!staticContent && appAlpha > 0 && selected_>=extra) {
        if (sway != 0)
            card(r, canvas_, oldApp_-extra, -direction_ * 300 * page, appAlpha * (1 - page));
        card(r, canvas_, selected_-extra, 300 * sway, appAlpha * (direction_ ? page : 1.f));
        const float position = lerp(oldApp_, selected_, direction_ ? page : 1);
        float a = 1.998f - .768f * (position-extra) / (count - 1);
        if (!r.layout) r.arc(202, 202, 191, 1.144f, 1.998f, 1.4f, mix(0, 0x222932, appAlpha));
        if (!r.layout) r.arc(202, 202, 191, a - .0854f, a, 1.6f, mix(0, apps[selected_-extra].fg, appAlpha));
    }
    if (!r.layout) face();
    if (robot_) {
        robot_->decorate(r);
        if (!robot_->badge.empty()) {
            lv_layer_t layer;
            lv_canvas_init_layer(canvas_, &layer);
            label(layer, robot_->badge.c_str(), robot_->badgeSmall ? &fredo14 : &fredo22, robot_->badgeX, robot_->badgeY, 0x000000, 1);
            lv_canvas_finish_layer(canvas_, &layer);
        }
    }
    if (!r.layout) r.finishCircle();
    if (staticContent) {
        lv_area_t area{0, 0, top ? size - 1 : band - 1, top ? band - 1 : size - 1};
        lv_obj_invalidate_area(canvas_, &area);
    } else
        lv_obj_invalidate(canvas_);
}
} // namespace fredo
