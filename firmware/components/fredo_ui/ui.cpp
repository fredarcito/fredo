#include "character.hpp"
#include "view.hpp"
#include "robot.hpp"
#include "raster.hpp"
#include "write.hpp"
#include <atomic>
#include <cstdio>
#include <utility>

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
    const char *icon;
    Color fg;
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
LV_FONT_DECLARE(fredo86)
LV_FONT_DECLARE(fredo108) // the clock's digits
}
namespace fredo {
static_assert(Ui::size == displaySize);
static_assert((Ui::size * sizeof(Ui::Pixel)) % LV_DRAW_BUF_STRIDE_ALIGN == 0,
              "Fredo requires tightly packed canvas rows");
constexpr int count = sizeof(apps) / sizeof(*apps);
constexpr int moods = sizeof(expressions) / sizeof(*expressions);
constexpr const char *appNames[] = {"Calendario", "Reloj", "Temporizador", "Configuración", "Pomodoro",
                                    "Laberinto", "Papa caliente", "ORBIT", "Wi-Fi", "Grabar"};
static_assert(std::size(appNames) == count);
bool Ui::showingSky() const {
    return screen_ == Screen::App && view_ && view_->hasSky();
}
int Ui::menuCount() const { return appCount() + (robot_ ? int(robot_->saved()) : 0); }
// The menu: three columns of icons or, if the person prefers it, a list with their names.
struct Grid { int columns, rows; float step, x, y; bool list; };
static Grid menuGrid(const Ui &ui) {
    return ui.adaptive() ? Grid{3, 3, 82, 202, 213, false} : ui.menuList ? Grid{1, 4, 84, 116, 202, true} : Grid{3, 3, 82, 214, 202, false};
}
float Ui::scrollLimit() const {
    const auto g = menuGrid(*this);
    return std::max(0, (menuCount() + g.columns - 1) / g.columns - g.rows) * g.step;
}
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
int Ui::appCount() const {
    return device ? count : count - 5; // the last ones need its motion sensor, its own Wi-Fi and its microphone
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
static Point slot(int i, float offset, int total, const Grid &g) {
    const int row = i / g.columns, cols = std::min(g.columns, total - row * g.columns);
    const float middle = std::min(g.rows - 1, (total - 1) / g.columns) * .5f;
    const float y = g.y + (row - middle) * g.step - offset;
    // The list follows the round screen: what is near the top or the bottom moves in.
    if (g.list) return {g.x + std::max(0.f, std::abs(y - g.y) - g.step * .5f) * .2f, y};
    return {g.x + (i % g.columns - (cols - 1) * .5f) * 96, y};
}
// Touch, keyboard and the eyes use the same grid, including partial rows.
static float slotScale(float y, const Grid &g) {
    return smooth((g.step * g.rows * .5f - std::abs(y - g.y)) / (g.step * .5f));
}
// A finger on an app: its disc or, in the list, its whole row.
static bool touches(float x, float y, Point p, const Grid &g) {
    const float scale = slotScale(p.y, g);
    return std::hypot(x - p.x, y - p.y) < 40 * scale ||
           (g.list && scale > .6f && x > p.x && std::abs(y - p.y) < g.step * .5f);
}

int Ui::menuFocus() const {
    const int total = menuCount(), selected = std::clamp(selected_, 0, total - 1);
    // Scrolling lets go of the selection, until an app is opened or a key picks one.
    // A press on the background, or a drag with nothing to scroll, keeps it: fading out and back in looks like a tap on it.
    const int kept = released_ ? -1 : selected;
    if (!down_) return kept;
    if (dragging_) return scrollLimit() > 0 ? -1 : kept;
    for (int i = 0; i < total; ++i) {
        const auto p = slot(i, offset_, total, menuGrid(*this));
        if (touches(downX_, downY_, p, menuGrid(*this))) return i;
    }
    return kept;
}

// The app in the middle of what is on the screen.
void Ui::selectShown() {
    const auto g = menuGrid(*this);
    selected_ = std::min(menuCount() - 1, int(std::round(target_ / g.step)) * g.columns + (g.list ? 1 : 4));
}
void Ui::revealSelection() {
    const auto grid = menuGrid(*this);
    const float step = grid.step;
    const int row = selected_ / grid.columns, last = grid.rows - 1;
    target_ = std::clamp(target_, float(std::max(0, row - last) * step),
                         std::min(scrollLimit(), float(row * step)));
}

#ifdef FREDO_FLOATING
void Ui::mount(lv_obj_t *parent, Pixel (&buf)[pixels], uint32_t now) {
    buffer_ = buf;
    canvas_ = lv_canvas_create(parent);
    lv_canvas_set_buffer(canvas_, buf, size, size, format);
    lv_obj_center(canvas_);
    lv_obj_remove_flag(canvas_, LV_OBJ_FLAG_SCROLLABLE);
    begin(now);
}
#else
void Ui::mount(lv_obj_t *parent, uint32_t now) {
    if (parent) {
        canvas_ = lv_obj_create(parent);
        lv_obj_remove_style_all(canvas_);
        lv_obj_set_size(canvas_, size, size);
        lv_obj_remove_flag(canvas_, lv_obj_flag_t(LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE));
        // It fills the screen: LVGL need not draw what is behind.
        lv_obj_add_event_cb(canvas_, [](lv_event_t *e) { lv_event_set_cover_res(e, LV_COVER_RES_COVER); },
                            LV_EVENT_COVER_CHECK, nullptr);
        lv_obj_add_event_cb(canvas_, [](lv_event_t *e) {
            static_cast<Ui *>(lv_event_get_user_data(e))->paint(lv_event_get_layer(e));
        }, LV_EVENT_DRAW_MAIN, this);
    }
    begin(now);
}
void Ui::paint(lv_layer_t *piece) {
    const auto &buf = piece->buf_area, &clip = piece->_clip_area;
    Raster r{};
    r.stride = int(piece->draw_buf->header.stride / sizeof(Pixel));
    r.data = reinterpret_cast<Pixel *>(piece->draw_buf->data) - buf.y1 * r.stride - buf.x1;
    r.clip = {int(clip.x1), int(clip.y1), int(clip.x2) + 1, int(clip.y2) + 1};
    r.layer = piece;
    paint(r, false);
}
float Ui::light() const { return hot() ? 1 : lerp(restOpacity, 100, smooth(morph_)) / 100; }
#endif
void Ui::begin(uint32_t now) {
    local_.context = this;
    local_.onChange = [](const char *key,int index,double value,void *ctx) {
        static_cast<Ui *>(ctx)->localChange(key,index,value);
    };
    now_ = last_ = started_ = idle_ = activity_ = used_ = now;
    pointerAt_ = scrolled_ = now - 1500;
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
    resting_ = false;
    dirty_ = true;
}
uint32_t Ui::idleMinMs() { return idleMotion.minMs; }
uint32_t Ui::idleMaxMs() { return idleMotion.maxMs; }
bool Ui::idleMove(int mood) {
    for (int i = 0; i < idleMotion.count; i++)
        if (int(idleMotion.moves[i]) == mood) return true;
    return false;
}
int Ui::idleBack() { return int(idleMotion.back); }
uint32_t Ui::sleepAfterMs() { return idleMotion.sleepAfterMs; }
uint32_t Ui::random() {
    seed_ ^= seed_ << 13;
    seed_ ^= seed_ >> 17;
    seed_ ^= seed_ << 5;
    return seed_;
}
// A new random wait in motion.idle.everyMs, counted from the last activity.
void Ui::restAgain() {
    seed_ ^= now_ * 2654435761u;
    idleWait_ = idleMotion.minMs + random() % (idleMotion.maxMs - idleMotion.minMs + 1);
}
// Animate small offsets on the neutral pose without starting an expression or
// changing the independent sleep and full idle motion timers.
void Ui::applyMicro(bool quiet, float dt) {
    constexpr uint32_t duration = 940;
    float strength = 0;
    if (!quiet) {
        microWait_ = 0;
        micro_ = Micro::None;
    } else if (!microWait_) {
        microSince_ = now_;
        microWait_ = idleMotion.microMin + random() % (idleMotion.microMax - idleMotion.microMin + 1);
    } else if (now_ - microSince_ >= microWait_) {
        const auto ms = now_ - microSince_ - microWait_;
        if (ms >= duration || (micro_ == Micro::None && idleWait_ - (now_ - idle_) < duration + 500)) {
            microWait_ = 0;
            micro_ = Micro::None;
        } else {
            if (micro_ == Micro::None) {
                constexpr Micro gestures[] = {Micro::Glance, Micro::Brow, Micro::Tilt};
                micro_ = gestures[microIndex_++ % 3];
            }
            const float t = float(ms);
            strength = smooth(t / 260) * (1 - smooth((t - 440) / 500));
        }
    }
    const float lift = micro_ == Micro::Brow ? 5 * strength : 0;
    features_.browLift = lerp(features_.browLift, lift, sat(dt / 95));
    if (micro_ == Micro::Glance) {
        aimX_ -= .55f * strength;
        aimY_ -= .33f * strength;
    } else if (micro_ == Micro::Tilt) {
        pose_.degrees -= .85f * strength;
        pose_.y -= 1.25f * strength;
    }
}

bool Ui::express(const char *name) {
    for (int i = 0; i < moods; i++)
        if (!strcmp(name, expressions[i].name)) {
            // Explicit reactions count as activity. Autonomous clips call play directly.
            activity_ = now_;
            play(i);
            return true;
        }
    return false;
}
void Ui::attend() {
    activity_ = now_;
    // Mail interrupts the whole sleep sequence, including the first heavy lids.
    const auto mood = Mood(mood_);
    if (mood == Mood::sleepy || mood == Mood::yawn || mood == Mood::doze)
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
    const bool on = robot_ && !hot() && (robot_->status == "thinking" || robot_->working) && !robot_->hearing;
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
// He listens: his head leans a little to one side, his eyes go to the person and his brows
// rise. When they pause he nods, slowly.
void Ui::applyListening(float dt) {
    const bool on = robot_ && robot_->listening() && !robot_->dictating() && screen_ == Screen::Face && !hot();
    listening_ = std::clamp(listening_ + (on ? dt : -dt) / 320, 0.f, 1.f);
    if (!listening_) {
        voice_ = phrase_ = 0;
        return;
    }
    voice_ = lerp(voice_, on ? level_ : 0.f, 1 - std::exp(-dt / (level_ > voice_ ? 45 : 130)));
    phrase_ = lerp(phrase_, voice_, 1 - std::exp(-dt / 420));
    const float in = attentive(), pause = sat((phrase_ - voice_ - .06f) / .3f);
    pose_.degrees += in * (4 + .8f * std::sin(now_ * .0011f));
    pose_.y += in * 5 * smooth(pause);
    if (on && !down_) aimX_ = .06f, aimY_ = -.1f;
}
float Ui::gearsIn() const {
    return thinking_ ? smooth(float(now_ - thinkStart_) / thinking.inMs) : 0;
}
float Ui::restingBlink() const {
    if (mood_ || now_ - started_ <= 300)
        return 0;
    const int period = adaptive() ? 7200 : 3530, until = period - 230 - int(now_ % period);
    return smooth(1 - std::abs(until) / 95.f);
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
    released_ = false;
    selected_ = (i + menuCount()) % menuCount();
    view_ = nullptr;
    direction_ = oldApp_ < menuCount()-appCount() ? 0 : dir;
    paged_ = now_;
    screen_ = Screen::App;
    revealSelection();
    if (robot_ && robot_->openModule(selected_)) return;
    month_ = 0;
    recordEnd_ = Recorder::End::None;
    section_ = listed_ = Section::Main;
    local_.listAt(0);
    checkedAt_ = now_ - 1000;
    if (builtin() == Timer) timer_.alarm = false;
    if (builtin() == Pomodoro) pomodoro_.alarm = false;
    maze.home();
    potato.home();
    orbit.home();
    if (builtin() == Spaceship) Orbit::prepare();
    tickLocal(now_);
    if (builtin() != Clock && builtin() != Spaceship) {
        view_ = &local_;
        refreshLocal();
    }
    aimX_ = 0;
    aimY_ = .6f;
    play(0);
}
static Sound voiceOf(Mood mood) {
    switch (mood) {
    case Mood::happy: case Mood::love: case Mood::starry: case Mood::kiss: case Mood::content: case Mood::playful:
        return Sound::Happy;
    case Mood::surprised: case Mood::boo: case Mood::sneeze: return Sound::Surprised;
    case Mood::dizzy: return Sound::Dizzy;
    case Mood::doze: case Mood::sleepy: return Sound::Sleep;
    case Mood::yawn: return Sound::Yawn;
    default: return Sound::Touch;
    }
}
void Ui::action(Action a) {
    idle_ = activity_ = used_ = now_;
    dirty_ = true;
    settled_ = false;
    if (hot()) {
        if (a == Action::Back) showPotato();
        return;
    }
    if (view_ == &power_) {
        if (a == Action::Back) closePower();
        return;
    }
    if (robot_ && robot_->action(a)) return;
    if (playing()) {
        if (a == Action::Back) showMaze();
        return;
    }
    if (flying()) {
        if (a == Action::Back) pauseOrbit();
        return;
    }
    if (view_ && view_ != &local_ && a != Action::Back) {
        if (a == Action::Next || a == Action::Down)
            view_->navigation = 1;
        if (a == Action::Previous || a == Action::Up)
            view_->navigation = -1;
        return;
    }
    if (a == Action::Back && view_ == &local_ && section_ != Section::Main) {
        section_ = section_ == Section::Color ? Section::Character :
                   section_ == Section::SleepBattery || section_ == Section::SleepCable ? Section::Screen : section_ >= Section::Wifi ? Section::Network : Section::Main;
        refreshLocal();
        return;
    }
    if (a == Action::Back) {
        view_ = nullptr;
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
        sound(voiceOf(Mood(cycle_)));
    } else if (screen_ == Screen::Face && (a == Action::Up || a == Action::Menu)) {
        play(0);
        screen_ = Screen::Menu;
        aimX_ = .65f;
    } else if (screen_ == Screen::Menu) {
        if (released_) { // the first key only shows where it is
            released_ = false;
            scrolled_ = now_;
            return;
        }
        if (a == Action::Select) {
            open(selected_);
            return;
        }
        int d = a == Action::Next       ? 1
                : a == Action::Previous ? -1
                : a == Action::Down     ? menuGrid(*this).columns
                : a == Action::Up       ? -menuGrid(*this).columns
                                        : 0;
        selected_ = std::clamp(selected_ + d, 0, menuCount() - 1);
        revealSelection();
        scrolled_ = now_;
    } else if (screen_ == Screen::App && (a == Action::Next || a == Action::Previous)) {
        int dir = a == Action::Next ? 1 : -1;
        open(selected_ + dir, dir);
    }
}
void Ui::rub(float x, float y) {
    const float dx = x - rubX_, dy = y - rubY_;
    if (std::hypot(dx, dy) < 14) return; // about a millimeter and a half of the board
    rubX_ = x;
    rubY_ = y;
    if (dx * strokeX_ + dy * strokeY_ > 0) return; // still the same stroke
    strokes_ = now_ - strokeAt_ < 450 ? strokes_ + 1 : 1;
    strokeAt_ = now_;
    strokeX_ = dx;
    strokeY_ = dy;
    constexpr int laugh = int(Mood::happy);
    // Swiping up and changing one's mind is two strokes. He laughs while it lasts.
    if (strokes_ < 4 || (mood_ == laugh && now_ - laughedAt_ < uint32_t(duration(laugh)))) return;
    laughedAt_ = now_;
    tickled_ = true;
    play(laugh);
    sound(Sound::Laugh);
}
bool Ui::shakable() const {
    return hot() || (screen_ == Screen::Face && !view_ && !thinking_ && !connecting() && !(robot_ && (robot_->listening() || robot_->reading())));
}
void Ui::shake(float x, float y, float z) {
    if (hot()) return potato.feel(now_, x, y, z);
    const float now[3] = {x, y, z};
    // The first measure in a while: nothing to compare it with.
    const bool fresh = !shookAt_ || now_ - shookAt_ > 500;
    const float dt = fresh ? 0 : float(now_ - shookAt_);
    shookAt_ = now_ | 1;
    float force = 0, along = 0;
    for (int i = 0; i < 3; ++i) {
        still_[i] = fresh ? now[i] : still_[i] + (now[i] - still_[i]) * std::min(1.f, dt / 600);
        const float pull = now[i] - still_[i];
        force += pull * pull;
        along += pull * tug_[i];
    }
    if (fresh) pulls_ = 0;
    // A walk stays well under this, and picking him up is one pull or two.
    if (force < 900.f * 900) return;
    const bool going = pulls_ && now_ - pullAt_ < 400;
    if (going && along > 0) return; // still the same pull
    pulls_ = going ? pulls_ + 1 : 1;
    pullAt_ = now_;
    for (int i = 0; i < 3; ++i) tug_[i] = now[i] - still_[i];
    constexpr int dizzy = int(Mood::dizzy);
    if (pulls_ < 5 || (mood_ == dizzy && now_ - dizzyAt_ < uint32_t(duration(dizzy)))) return;
    dizzyAt_ = now_;
    use();
    play(dizzy);
    sound(Sound::Dizzy);
}
void Ui::pauseOrbit() {
    if (orbit.moment() == Orbit::Moment::Crash) return;
    view_ = &local_;
    paged_ = now_;
    refreshLocal();
}
void Ui::fly(uint32_t now) {
    if (!inOrbit()) return;
    const auto events = orbit.advance(now);
    if (events & Orbit::Crashed) {
        sound(Sound::Boom);
        if (orbit.record() && onSetting) onSetting("orbit", 0, 0, settingContext);
    } else if (events & (Orbit::Crystal | Orbit::Smash)) sound(Sound::Tick);
    else if (events & Orbit::Lap) sound(Sound::Tock);
    if (events & Orbit::Finished) {
        paged_ = now;
        if (orbit.record()) sound(Sound::Happy);
    }
}
// A round, frame by frame: he starts out enjoying it, then he is startled, then afraid.
void Ui::warm(uint32_t now) {
    if (!hot()) return;
    const auto event = potato.advance(now);
    if (event == Potato::Event::Tick) sound(Sound::Tick);
    if (event == Potato::Event::Tock) sound(Sound::Tock);
    if (event == Potato::Event::Boom) sound(Sound::Boom);
    if (event == Potato::Event::Finished) {
        play(0);
        screen_ = Screen::App;
        morph_ = orbit_ = 1;
        direction_ = 0;
        view_ = &local_;
        paged_ = now;
        refreshLocal();
        return;
    }
    const float heat = potato.heat();
    const int mood = int(heat < .4f ? Mood::playful : heat < .72f ? Mood::surprised : Mood::worried);
    if (mood_ != mood && (mood_ || now - started_ > 350)) play(mood);
}
bool Ui::inApp() const {
    if (screen_ != Screen::App || playing() || flying() || (robot_ && robot_->reading())) return false;
    return !view_ || view_ == &local_ || (robot_ && view_ == &robot_->content && !view_->expanded() && robot_->inModule());
}
bool Ui::backArrow() const { return inApp() || ((answering() || (robot_ && robot_->onTask())) && view_ == &robot_->content && !view_->expanded()); }
constexpr float slideSpan = Ui::size + 24; // between the centers of two tasks
#ifdef FREDO_FLOATING // the pet has no rim
void Ui::takePicture() {}
void Ui::liftCard() {}
void Ui::moveCard(float) {}
void Ui::drawCard(Raster &) const {}
void Ui::takeSlide(bool) {}
bool Ui::beginSlide(int) { return false; }
void Ui::moveSlide(float) {}
void Ui::endSlide() {}
void Ui::drawSlide(Raster &) const {}
#else
static FREDO_LARGE Ui::Pixel picture[Ui::pixels];
// Every pixel becomes the average of itself and the three to its right and below, once:
// then picking one of each few still shrinks it smoothly.
static FREDO_HOT void soften(int from, int to) {
    auto half = [](uint32_t a, uint32_t b) { return (a & b) + (((a ^ b) & 0xf7de) >> 1); };
    for (int y = from; y < to; ++y) {
        auto *row = picture + y * Ui::size;
        const auto *below = y + 1 < Ui::size ? row + Ui::size : row;
        uint32_t left = half(wire(row[0]), wire(below[0]));
        for (int x = 0; x + 1 < Ui::size; ++x) {
            const uint32_t right = half(wire(row[x + 1]), wire(below[x + 1]));
            row[x] = wire(uint16_t(half(left, right)));
            left = right;
        }
    }
}
static FREDO_LARGE Ui::Pixel arrival[Ui::pixels];
// One of the two screens, as it is now.
void Ui::takeSlide(bool arrives) {
    const Box painted = painted_, area = area_;
    withoutDots_ = true;
    Raster r{};
    r.dry = true;
    paint(r, false); // it works out what the stripes paint
    struct Job {
        Ui *ui;
        Pixel *to;
        std::atomic<int> next;
    } job{this, arrives ? arrival : picture, {0}};
    auto stripes = [](void *with) {
        auto &job = *static_cast<Job *>(with);
        lv_draw_buf_t buffer;
        lv_draw_buf_init(&buffer, size, size, format, size * sizeof(Pixel), job.to, sizeof picture);
        for (int y; (y = job.next.fetch_add(Crossings::rows)) < size;) {
            lv_layer_t layer;
            lv_layer_init(&layer);
            layer.draw_buf = &buffer;
            layer.color_format = format;
            layer.buf_area = {0, 0, size - 1, size - 1};
            layer._clip_area = layer.phy_clip_area = {0, y, size - 1, std::min(size, y + Crossings::rows) - 1};
            job.ui->paint(&layer);
        }
    };
    both ? both(stripes, &job) : stripes(&job);
    painted_ = painted, area_ = area;
    withoutDots_ = false;
}
bool Ui::beginSlide(int dir) {
    if (slide_.dir || !robot_ || !robot_->slides()) return false;
    if (!pictured_) takeSlide(false);
    pictured_ = false;
    const bool down = down_; // a page that opens lets go of the finger, and it is still there
    robot_->turnTask(dir);
    down_ = down;
    takeSlide(true);
    slide_ = {dir, true, screen_ == Screen::App, 0, 0};
    dragging_ = true;
    settled_ = false;
    dirty_ = true;
    return true;
}
// It stays where the finger left it; not far enough, it goes back.
void Ui::endSlide() {
    const bool down = down_;
    if (slide_.dir && slide_.aim == 0 && robot_ && robot_->slides()) robot_->turnTask(-slide_.dir);
    down_ = down;
    slide_ = {};
    settled_ = false;
    dirty_ = true;
}
void Ui::moveSlide(float dt) {
    if (!slide_.dir) return;
    settled_ = false;
    // Something took the screen meanwhile.
    if (slide_.page != (screen_ == Screen::App) || !robot_ || !robot_->slides()) {
        slide_ = {};
        return;
    }
    slide_.x = lerp(slide_.x, slide_.aim, 1 - std::exp(-dt / (slide_.held ? 16.f : 62.f)));
    if (!slide_.held && std::abs(slide_.x - slide_.aim) < 2) endSlide();
}
FREDO_HOT void Ui::drawSlide(Raster &r) const {
    const int at = int(std::lround(slide_.x));
    for (int y = r.clip.y0; y < r.clip.y1; ++y) {
        Pixel *row = r.data + y * r.stride;
        flood(row + r.clip.x0, r.clip.x1 - r.clip.x0, 0);
        for (const auto &[from, x] : {std::pair<const Pixel *, int>{picture, at}, {arrival, at + slide_.dir * int(slideSpan)}}) {
            const int x0 = std::max(r.clip.x0, x), x1 = std::min(r.clip.x1, x + size);
            if (x1 > x0) std::memcpy(row + x0, from + y * size + x0 - x, sizeof(Pixel) * size_t(x1 - x0));
        }
    }
    // They say which one it is: past the middle, the one that comes.
    robot_->drawSlideDots(r, std::abs(slide_.x) > slideSpan / 2 ? 0 : -slide_.dir);
}
void Ui::takePicture() {
    lv_draw_buf_t buffer;
    lv_draw_buf_init(&buffer, size, size, format, size * sizeof(Pixel), picture, sizeof picture);
    lv_layer_t layer;
    lv_layer_init(&layer);
    layer.draw_buf = &buffer;
    layer.color_format = format;
    layer.buf_area = {0, 0, size - 1, size - 1};
    snapping_ = true;
    for (int y = 0; y < size; y += Crossings::rows) {
        layer._clip_area = layer.phy_clip_area = {0, y, size - 1, std::min(size, y + Crossings::rows) - 1};
        paint(&layer);
        soften(std::max(0, y - 1), std::min(size, y + Crossings::rows) - 1);
    }
    snapping_ = false;
}
void Ui::liftCard() {
    card_ = Card::Held;
    lift_ = sway_ = fly_ = 0;
    cardPose_ = {202, 202, 1, 1};
}
void Ui::moveCard(float dt) {
    if (card_ == Card::None) return;
    settled_ = false;
    if (card_ == Card::Flying) {
        fly_ += dt / 280;
        if (fly_ >= 1 || screen_ != Screen::Menu) card_ = Card::None;
    } else {
        const bool held = card_ == Card::Held;
        const float follow = 1 - std::exp(-dt / (held ? 24 : 55));
        lift_ = lerp(lift_, held ? liftAim_ : 0, follow);
        sway_ = lerp(sway_, held ? swayAim_ : 0, follow);
        if (!inApp() || (!held && lift_ < .6f)) card_ = Card::None;
    }
    const Place up{202 + sway_ * .35f, 202 - lift_ * .35f, 1 - .5f * (1 - std::exp(-lift_ / 95)), 1};
    const float t = 1 - (1 - sat(fly_)) * (1 - sat(fly_));
    const auto icon = slot(selected_, offset_, menuCount(), menuGrid(*this));
    cardPose_ = {lerp(up.x, icon.x, t), lerp(up.y, icon.y, t), lerp(up.scale, 37 / 202.f, t), 1 - smooth((fly_ - .4f) / .6f)};
}
FREDO_HOT void Ui::drawCard(Raster &r) const {
    const auto &p = cardPose_;
    const float cx = p.x * k, cy = p.y * k, radius = size * .5f * p.scale, each = 1 / p.scale;
    const int step = int(each * 65536);
    const auto mask = uint8_t(255 * sat(p.opacity));
    for (int y = std::max(r.clip.y0, int(cy - radius)); y < std::min<int>(r.clip.y1, int(cy + radius) + 1); ++y) {
        const float dy = y + .5f - cy, wide = radius * radius - dy * dy;
        if (wide <= 0) continue;
        const float reach = std::sqrt(wide);
        const int x0 = std::max(r.clip.x0, int(cx - reach + .5f)), x1 = std::min<int>(r.clip.x1, int(cx + reach + .5f));
        const int v = std::clamp(int(dy * each + size * .5f), 0, size - 1);
        const Pixel *row = picture + v * size;
        int u = std::max(0, int(((x0 + .5f - cx) * each + size * .5f) * 65536));
        Pixel *out = r.data + y * r.stride + x0;
        const int end = std::min(x1, x0 + ((size << 16) - 1 - u) / step + 1);
        if (mask == 255) {
            for (int x = x0; x < end; ++x, u += step) *out++ = row[u >> 16];
            continue;
        }
        for (int x = x0; x < end; ++x, ++out, u += step)
            *out = wire(lv_color_16_16_mix(wire(row[u >> 16]), wire(*out), mask));
    }
    if (const float shown = p.opacity * sat((1 - p.scale) * 8); shown > .02f)
        r.arc(p.x, p.y, 202 * p.scale, -pi / 2, pi * 1.5f, 1.2f, mix(0, surfaceEdge, shown));
}
#endif
int Ui::tone() const { return robot_ ? robot_->taskTone(color) : color; }
bool Ui::answering() const { return robot_ && robot_->mode == "view"; }
bool Ui::robotReading() const { return robot_->reading(); }
// The button that pauses the voice: below what an answer shows.
constexpr float aloudX = 202, aloudY = 364, aloudRadius = 24;
void Ui::pointerDown(int x, int y) {
    if (x < 0 || y < 0 || x >= size || y >= size)
        return;
    // Hands are all over the glass while he goes around, and for a moment after it.
    if (hot() || (potato.moment() == Potato::Moment::Over && now_ - paged_ < 700))
        return;
    if (flying()) { // at once: here a moment counts
        const auto events = orbit.press(x / k, y / k);
        if (events & Orbit::Pause) pauseOrbit();
        if (events & Orbit::Boost) sound(Sound::Touch);
        return;
    }
    if (aloudButton() && std::hypot(x / k - aloudX, y / k - aloudY) < aloudRadius + 10) {
        aloudPressed_ = true;
        used_ = now_;
        return;
    }
    if (slide_.dir) endSlide();
    settled_ = false;
    down_ = true;
    dragging_ = false;
    pressed_ = moved_ = idle_ = activity_ = used_ = now_;
    napNow_ = false;
    // About 6 mm along the lower rim.
    edge_ = !adaptive() && inApp() && y / k > 290 && std::hypot(x / k - 202, y / k - 202) > 148;
    if (edge_) takePicture(); // now, while the finger is still
    pictured_ = false;
    if (view_ && !edge_)
        view_->touch(View::Touch::Down, x / k, y / k, now_);
    downX_ = rubX_ = x / k;
    downY_ = lastY_ = rubY_ = y / k;
    strokes_ = 0;
    strokeX_ = strokeY_ = 0;
    tickled_ = false;
    startOffset_ = target_ = offset_;
    speed_ = 0;
}
void Ui::pointerMove(int x, int y) {
    if (hot()) return;
    float px = x / k, py = y / k;
    used_ = now_;
    if (!sleeping_) activity_ = now_; // hovering keeps it awake, but does not wake it
    if (screen_ == Screen::Face && !sleeping_ && !thinking_ && !looking_) {
        pointerAt_ = now_;
        const float half = adaptive() ? 70 : 150;
        aimX_ = std::clamp((px - 202) / half, -1.f, 1.f);
        aimY_ = std::clamp((py - (adaptive() ? 202 : 188)) / half, -1.f, 1.f);
    }
    const bool slides = robot_ && robot_->slides(); // then a finger to the side is for them, not to tickle him
    if ((screen_ == Screen::Face || slide_.dir) && !sleeping_) rub(px, py);
    if (!down_)
        return;
    if (slides && !edge_ && strokes_ > 2) { // to and fro: they pet him
        if (slide_.dir) slide_.aim = 0, endSlide();
    } else if (slides && !edge_) {
        const float dx = px - downX_;
        // Painting it takes a few frames' time: a tap does not pay for it.
        if (!pictured_ && !slide_.dir && std::abs(dx) > 4 && std::abs(dx) <= 12) takeSlide(false), pictured_ = true;
        if (slide_.dir && dx * slide_.dir > 12) slide_.aim = 0, endSlide(); // the other way
        if (!slide_.dir && std::abs(dx) > 12 && std::abs(dx) > 1.4f * std::abs(py - downY_)) beginSlide(dx < 0 ? 1 : -1);
        if (slide_.dir) {
            slide_.aim = std::clamp(dx * k, slide_.dir > 0 ? -slideSpan : 0.f, slide_.dir > 0 ? 0.f : slideSpan);
            dirty_ = true;
            return;
        }
    }
    if (edge_) {
        const float dx = std::abs(px - downX_), dy = std::abs(py - downY_);
        if (card_ == Card::Held) {
            liftAim_ = std::max(0.f, downY_ - py);
            swayAim_ = px - downX_;
            return;
        }
        const bool began = !dragging_;
        dragging_ |= dx + dy > 10;
        if (began && dragging_ && dy > dx && py < downY_) {
            liftCard();
            liftAim_ = dy;
            return;
        }
        if (!dragging_ || dx >= dy || py < downY_) {
            rimAim_ = std::clamp(std::atan2(px - 202, std::max(1.f, py - 202)), -.6f, .6f);
            return;
        }
        // Down: it was for what the app shows.
        edge_ = false;
        if (view_) view_->touch(View::Touch::Down, downX_, downY_, now_);
    }
    if (view_ && view_->touch(View::Touch::Move, px, py, now_))
        return;
    dragging_ |= std::abs(px - downX_) + std::abs(py - downY_) > 10;
    if (screen_ == Screen::Face)
        lastY_ = !tickled_ && std::abs(px - downX_) < downY_ - py ? py : downY_;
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
    if (holding_) return; // the minutes it was adding: not a long press
    if (playing()) {
        // Fingers touch the glass while they lean it: only a tap on him leaves.
        if (!dragging_ && now_ - pressed_ < 600 && std::hypot(downX_ - 202, downY_ - 202) < Maze::core)
            action(Action::Back);
        return;
    }
    float px = x / k, py = y / k, dx = px - downX_, dy = py - downY_;
    // Far enough, or a quick flick, also one too quick to have moved.
    if (!edge_ && strokes_ < 3 && robot_ && robot_->slides() && (slide_.dir || (std::abs(dx) > 45 && std::abs(dx) > std::abs(dy)))) {
        if (!slide_.dir) beginSlide(dx < 0 ? 1 : -1);
        const float far = -dx * slide_.dir;
        slide_.held = false;
        slide_.aim = far > 90 || (far > 24 && now_ - pressed_ < 320) ? -slide_.dir * slideSpan : 0;
        settled_ = false;
        dirty_ = true;
        return;
    }
    pictured_ = false;
    if (edge_) {
        edge_ = false;
        if (card_ == Card::Held) {
            // Far enough, or a quick flick.
            if (-dy > 60 || (-dy > 28 && now_ - pressed_ < 260)) {
                section_ = Section::Main; // from any page of Settings
                action(Action::Back);
                card_ = Card::Flying;
            } else card_ = Card::Dropping;
            dirty_ = true;
            return;
        }
        if (std::abs(dx) > 45 && std::abs(dx) > std::abs(dy)) {
            const int dir = dx < 0 ? 1 : -1;
            idle_ = activity_ = used_ = now_;
            dirty_ = true;
            open(selected_ + dir, dir);
            return;
        }
        if (view_) view_->touch(View::Touch::Down, downX_, downY_, now_);
    }
    if (robot_ && robot_->reading() && !dragging_ && now_ - pressed_ >= 600) {
        action(Action::Back);
        return;
    }
    if (view_ && view_->touch(View::Touch::Up, px, py, now_)) {
        if (refresh_ && view_==&local_) refreshLocal();
        dirty_ = true;
        return;
    }
    dragging_ |= std::abs(dx) + std::abs(dy) > 10;
    if (!dragging_ && now_ - pressed_ >= 600) {
        action(Action::Back);
        return;
    }
    if (robot_ && !dragging_ && !sleeping_ && robot_->tap(px,py)) return;
    if (inOrbit() && !dragging_ && py >= 72) {
        if (orbit.moment() == Orbit::Moment::Home && py > 332) {
            orbit.saved.touch = !orbit.saved.touch;
            if (onSetting) onSetting("orbit", 0, 0, settingContext);
        } else if (orbit.moment() == Orbit::Moment::Home || now_ - paged_ > 700) // not the last tap of the game
            orbit.play(now_, random());
        dirty_ = true;
        return;
    }
    if (adaptive() && screen_!=Screen::Face && !dragging_ && adaptive()->head(px,py)) {
        action(Action::Back);
        return;
    }
    if (screen_ == Screen::Face) {
        if (sleeping_) {
            play(0);
            sound(Sound::Wake);
            return;
        }
        if (tickled_) return;
        if (dy < -48 && -dy > std::abs(dx))
            action(Action::Menu);
        else if (device && strokes_ < 2 && dy > 48 && dy > std::abs(dx)) // one stroke: not a tickle
            showQuick();
        else if (!dragging_)
            action(Action::NextExpression);
    } else if (showing(Over::Quick)) {
        if (dy < -48 || (!dragging_ && py < 72))
            action(Action::Back);
    } else if (screen_ == Screen::App) {
        if (robot_ && view_ == &robot_->content && dy < -48 && -dy > std::abs(dx) && robot_->turnMap(true)) return;
        if (dy > 48 || (!adaptive() && !dragging_ && py < 72))
            action(Action::Back);
        else if (std::abs(dx) > 45 && (adaptive() ? builtin() != Settings : !inApp())) // apps change along the rim
            action(dx < 0 ? Action::Next : Action::Previous);
    } else if (dragging_) {
        const float v = now_ - moved_ > 90 ? 0 : std::clamp(speed_, -2.5f, 2.5f);
        offset_ = std::clamp(startOffset_ - dy, 0.f, scrollLimit()); // a quick one may end without a move
        const float step = menuGrid(*this).step, from = std::round(startOffset_ / step);
        float row = std::round((offset_ + v * 155) / step);
        // A short swipe still moves a row: going back to where it was looks like it was missed.
        if (row == from && std::abs(dy) > 20) row -= std::copysign(1.f, dy);
        target_ = std::clamp(row * step, 0.f, scrollLimit());
        scrolled_ = now_;
        if (scrollLimit() > 0) {
            selectShown(); // where the keys start from
            released_ = true;
        }
    } else if (!adaptive() && px < 58 && std::abs(py - 202) < 45)
        action(Action::Back);
    else
        for (int i = 0; i < menuCount(); i++) {
            auto p = slot(i, offset_, menuCount(), menuGrid(*this));
            if (touches(px, py, p, menuGrid(*this))) {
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
    if (screen_ != Screen::Menu || scrollLimit() == 0)
        return;
    settled_ = false;
    target_ = std::clamp(target_ + delta / k, 0.f, scrollLimit());
    scrolled_ = now_;
    aimY_ = delta > 0 ? .6f : -.6f;
    selectShown();
    released_ = true;
}
bool Ui::resting(uint32_t now) const {
    if (napNow_) return true;
    const auto mood = Mood(mood_);
    if (screen_==Screen::Face && !sleeping_ && (mood==Mood::sleepy || mood==Mood::yawn || mood==Mood::doze))
        return false; // let him finish the yawn
    if (recorder_.on) return int32_t(now-used_) >= (robot_ && robot_->reading() ? questionNap : recordingNap)*1000;
    const int limit = battery_.level >= 0 && !battery_.plugged ? napOnBattery : napOnCable;
    return limit && int32_t(now-used_) >= limit*1000;
}
bool Ui::update(uint32_t now) {
    now_ = now;
    tickLocal(now);
    applyThinking();
    // Ease back to a sidelong glance after the pointer leaves the face.
    if (screen_ == Screen::Face && !thinking_ && !looking_ && now - pointerAt_ > 650) {
        aimX_ = mood_ ? 0.f : .43f;
        aimY_ = 0;
    }
    const auto elapsed = now - last_;
    const bool listening = robot_ && robot_->listening();
    // On the battery the screen waits for the person, not for the agents: they may work for hours.
    const bool busy = plugged() ? thinking_ || listening : robot_ && (robot_->hearing || robot_->dictating() || robot_->expecting(now));
    if (leaning() || hot() || busy || connecting()) used_ = now;
    // A clip may already have ended while its eyes and lighting still return to neutral.
    const bool settling = previous_ != mood_ && now - started_ < 260;
    bool active = settling || card_ != Card::None || slide_.dir || (view_ && view_->scrolling()) || morph_ != (screen_ == Screen::Face ? 0 : 1) ||
                  orbit_ != (screen_ == Screen::App ? 1 : 0) || std::abs(target_ - offset_) > .05f ||
                  playing() || inOrbit() || hot() || down_ || now - scrolled_ < 800 || now - paged_ < 1000 || micro_ != Micro::None || mood_ || attending_ || thinking_ || listening || listening_ > 0 || restingBlink() > 0 ||
                  std::abs(gazeX_ - aimX_) + std::abs(gazeY_ - aimY_) > .02f;
    if (!dirty_ && elapsed < (active && !sleeping_ ? 16u : 33u))
        return false;
    last_ = now;
    dirty_ = false;
    float dt = float(elapsed);
    if (playing()) {
        const auto event = maze.advance(now);
        if (event == MazeGame::Event::Arrived) {
            sound(Sound::Happy);
            if (onSetting) onSetting("maze", 0, 0, settingContext);
        } else if (event == MazeGame::Event::Finished) {
            view_ = &local_;
            paged_ = now;
            refreshLocal();
        }
    }
    warm(now);
    fly(now);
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
    if (screen_ == Screen::Menu || !morph_) throughMenu_ = true;
    else if (screen_ == Screen::App && orbit_ > .53f) throughMenu_ = false; // the icons are gone
    moveCard(dt);
    moveSlide(dt);
    if (const float to = aloudButton(); aloudShown_ != to) {
        aloudShown_ = advance(aloudShown_, aloudButton(), 180);
        settled_ = false;
    }
    if (const bool held = edge_ && dragging_ && card_ == Card::None; held || rim_ || rimLit_) {
        const float follow = 1 - std::exp(-dt / 45);
        rim_ = lerp(rim_, held ? rimAim_ : 0.f, follow);
        rimLit_ = lerp(rimLit_, held ? 1.f : 0.f, follow);
        if (!held && std::abs(rim_) + rimLit_ < .01f) rim_ = rimLit_ = 0;
        settled_ = false;
    }
    if (!down_ && now - scrolled_ > 110)
        target_ = std::round(target_ / menuGrid(*this).step) * menuGrid(*this).step;
    offset_ = lerp(offset_, target_, 1 - std::exp(-dt / 48));
    if (std::abs(offset_ - target_) < .05f)
        offset_ = target_;
    pull_ = lerp(pull_, now - scrolled_ < 360 ? 1.f : 0.f, 1 - std::exp(-dt / 110));
    if (pull_ < .001f)
        pull_ = 0;
    // Life at rest, the same on the board and the pet: now and then one move on the
    // plain face, at a random moment, never while something waits in the mailbox.
    if (!idleWait_) restAgain();
    // Away from the plain face, busy or with mail, it stays awake; else it dozes off.
    const bool calm = screen_ == Screen::Face && !hot() && !thinking_ && !listening && (!robot_ || robot_->inbox.empty());
    if (!calm) activity_ = now;
    if (calm && !mood_ && !sleeping_ && now - activity_ > idleMotion.sleepAfterMs) {
        play(int(Mood::sleepy));
        sound(Sound::Sleep);
    }
    if (calm && !mood_ && !sleeping_ &&
        now - idle_ > idleWait_) {
        int total = 0;
        for (int i = 0; i < idleMotion.count; i++)
            if (int(idleMotion.moves[i]) != lastIdle_) total += idleMotion.weights[i];
        int roll = int(random() % uint32_t(std::max(1, total)));
        int pick = int(idleMotion.moves[0]);
        for (int i = 0; i < idleMotion.count; i++) {
            if (int(idleMotion.moves[i]) == lastIdle_) continue;
            pick = int(idleMotion.moves[i]);
            if ((roll -= idleMotion.weights[i]) < 0) break;
        }
        play(pick);
        resting_ = true;
        lastIdle_ = pick;
        restAgain();
    }
    if (screen_ == Screen::Menu) {
        const int focus = menuFocus();
        if (focus != lastFocus_) {
            lastFocus_ = focus;
            focusChanged_ = now;
            settled_ = false;
        }
        if (focus >= 0) {
            const auto p = slot(focus, offset_, menuCount(), menuGrid(*this));
            aimX_ = adaptive() ? (p.x - 202) / 110 : .8f;
            aimY_ = adaptive() ? .65f : std::clamp((p.y - 202) / 135, -.8f, .8f);
        } else if (!down_ && now - scrolled_ > 480) { // back to looking at the whole grid
            aimX_ = adaptive() ? 0 : .8f;
            aimY_ = adaptive() ? .65f : 0;
        }
    } else if (screen_ == Screen::App) {
        const float wave = std::sin(sat((now - paged_) / 440.f) * pi);
        aimX_ = direction_ * (-.72f) * wave + .32f * std::sin(now * .0019f);
        aimY_ = .65f;
        if (showingSky()) {
            const float glance = smooth((float(now - paged_) - 160) / 290);
            aimX_ = lerp(aimX_, 1.f, glance);
            aimY_ = lerp(.65f, .33f, glance);
        }
    }
    auto &e = expressions[mood_];
    uint32_t t = now - started_;
    if (e.motion && t >= unsigned(e.duration)) {
        if (mood_ == int(Mood::sleepy)) {
            play(int(Mood::yawn));
            sound(Sound::Yawn);
        } else if (mood_ == int(Mood::yawn) && !resting_)
            play(int(Mood::doze));
        else if (resting_)
            play(int(idleMotion.back));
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
    applyMicro(calm && !mood_ && !sleeping_ && !attending_ && !down_ && !morph_ &&
                   now - pointerAt_ > 650 && now - idle_ < idleWait_, dt);
    applyAttention(now);
    applyListening(dt);
    if (hot() && potato.heat() > .72f) { // he trembles
        const float much = (potato.heat() - .72f) / .28f;
        pose_.x += (2 + 4 * much) * std::sin(now * .071f);
        pose_.y += (1 + 2 * much) * std::sin(now * .097f);
    }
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
    const bool stable = !playing() && !inOrbit() && morph_ == 1 && ((screen_ == Screen::Menu && orbit_ == 0 && !down_ &&
                                         offset_ == target_ && now - focusChanged_ > 180 && now - scrolled_ > 760 && !pull_) ||
                                        (screen_ == Screen::App && orbit_ == 1 && now - paged_ > 500));
#ifdef FREDO_FLOATING
    if (adaptive_) {
        float w=350, h=screen_==Screen::Menu ? (menuCount() <= 6 ? 260 : 338) : 300;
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

// Each side has its own pose in eye-local units. Positive tilt lowers the
// right tip. Store the interpolated pose so interrupted clips resume smoothly.
template <class Brow>
static void eyebrow(Raster &r, Point pos, float scale, float visible, const Brow &b) {
    const float opacity = visible * b.opacity;
    if (opacity < .01f) return;
    const float unit = scale * k;
    const float cx = pos.x * k, cy = pos.y * k - b.height * unit;
    const float width = b.width * unit;
    const float reach = (std::abs(b.tilt) + std::abs(b.arch) + 5) * unit + 1;
    if (!r.covers(cx - width, cy - reach, cx + width, cy + reach)) return;
    for (int i = std::max(r.clip.x0, int(cx-width)); i < r.clip.x1 && i <= cx+width; ++i) {
        const float u = (i-cx)/width;
        if (std::abs(u) >= 1) continue;
        const float arc = 1 - u*u;
        const float center = cy + (b.tilt*u - b.arch*arc) * unit;
        const float radius = 3.7f * unit * std::sqrt(arc);
        for (int j = std::max(r.clip.y0, int(center-radius)); j < r.clip.y1 && j <= center+radius+1; ++j)
            r.pixel(i, j, paper, opacity * sat(radius + .5f - std::abs(j-center)));
    }
}

// Square root good to float precision, without the library call on the board.
static inline float root(float x) {
#ifdef ESP_PLATFORM
    if (x <= 0) return 0;
    uint32_t bits;
    std::memcpy(&bits, &x, 4);
    bits = 0x5f3759df - (bits >> 1);
    float inverse;
    std::memcpy(&inverse, &bits, 4);
    for (int i = 0; i < 3; ++i)
        inverse *= 1.5f - .5f * x * inverse * inverse;
    return x * inverse;
#else
    return std::sqrt(x);
#endif
}
// An eye, column by column. The dry run shapes it once per frame, then every stripe
// paints its rows. Each column knows its rows of plain white and plain pupil, one row
// short of where any blend starts; the others are shaded.
struct EyeShape {
    struct Column {
        float center, cut, reach, normal; // the lens here: its middle, the lid, 1 - u * u, and pixels per unit
        int16_t top, bottom;              // the rows it covers
        int16_t whiteTop, whiteEnd;       // plain: all that follows, from the first row to before the last
        int16_t haloTop, haloEnd;         // white above and below these, whatever the pupil does
        int16_t inkTop, inkEnd;
    };
    float left = 0, right = 0, up = 0, down = 0; // bounds
    float invH = 0, invR = 0, pupilX = 0, pupilY = 0, radius = 0, stroke = 0, visible = 0;
    float glint = 0, glintX = 0, glintY = 0;
    Color light = 0;
    int first = 0, count = 0;
    Column *const columns; // room for `most`; the widest eye takes 97 on the board
    const int most;

    template <int n> constexpr explicit EyeShape(Column (&room)[n]) : columns(room), most(n) {}
    void build(float x, float y, float w, float h, float r, float gx, float gy, float closed, float bend,
               float lid, float slope, Color ink, bool mini);
    void paint(Raster &r) const;
};
constexpr float eyeEdge = .65f;
FREDO_HOT void EyeShape::build(float x, float y, float w, float h, float r, float gx, float gy, float closed, float bend,
                     float lid, float slope, Color ink, bool mini) {
    constexpr float edge = eyeEdge;
    const float hw = w * k * (1 - .17f * closed), hh = h * k;
    x *= k;
    y *= k;
    radius = r * k;
    light = ink;
    pupilX = x + gx * k, pupilY = y + gy * k;
    const float fold = lerp(closed, 1, smooth((closed - .61f) / .35f));
    const float height = hh * lerp(1, .115f, fold);
    invH = 1 / height, invR = 1 / radius;
    // The pupil disappears behind the lid before the eye becomes a thin arc.
    visible = 1 - smooth((closed - .58f) / .19f);
    glint = radius * (mini ? .21f : .24f);
    glintX = mini ? .28f : .36f, glintY = mini ? .35f : .45f;
    stroke = hw * .083f * (1 - fold);
    const float rise = std::abs(bend) * hh * closed + height + 2;
    left = x - hw - edge, right = x + hw + edge, up = y - rise, down = y + rise;
    first = std::max(0, int(std::ceil(left)));
    count = std::clamp(int(std::floor(right)) + 1 - first, 0, std::min(most, Ui::size - first));
    // Include fractional columns beyond the ellipse. Convert the implicit ellipse
    // equation to pixel distance along its normal, including the vertical sides.
    const float invW = 1 / hw, invOuter = 1 / (hw + edge), rim = std::max(edge, stroke + .5f);
    auto whole = [](float value) { return int16_t(std::clamp(value, -1000.f, 1000.f)); };
    for (int n = 0; n < count; ++n) {
        auto &c = columns[n];
        const int i = first + n;
        const float u = (i - x) * invW, outer = (i - x) * invOuter;
        c.center = y + bend * (u * u - .65f) * hh * closed;
        const float half = (height + edge) * root(std::max(0.f, 1 - outer * outer));
        c.cut = c.center + (-1 + 2 * lid + slope * u) * hh;
        c.reach = 1 - u * u;
        const float nx = u * invW;
        const float slant = 2 * root(nx * nx + std::max(0.f, c.reach) * invH * invH);
        c.normal = 1 / slant;
        c.top = whole(std::ceil(std::max(c.center - half, c.cut - edge)));
        c.bottom = whole(std::floor(c.center + half));
        auto span = [&](float center, float squared, float scale, int16_t &top, int16_t &end) {
            const float reach = squared > 0 ? root(squared) * scale - 1 : -1;
            top = whole(std::floor(center - reach) + 1), end = whole(std::ceil(center + reach));
        };
        const float dxp = (i - pupilX) * invR;
        span(c.center, c.reach - rim * slant, height, c.whiteTop, c.whiteEnd);
        c.whiteTop = std::max(c.whiteTop, whole(std::floor(c.cut + rim + 1) + 1));
        const float outside = 1 + 2 * edge * invR - dxp * dxp, halo = outside > 0 ? root(outside) * radius + 1 : 0;
        c.haloTop = whole(std::ceil(pupilY - halo)), c.haloEnd = visible > 0 ? whole(std::floor(pupilY + halo) + 1) : int16_t(-1000);
        span(pupilY, 1 - 2 * edge * invR - dxp * dxp, radius, c.inkTop, c.inkEnd);
        if (visible < 1)
            c.inkEnd = c.inkTop;
        else if (dxp < .1f) // below the catchlight
            c.inkTop = std::max(c.inkTop, whole(std::floor(pupilY + .2f * radius + 1) + 1));
    }
}
FREDO_HOT void EyeShape::paint(Raster &r) const {
    constexpr float edge = eyeEdge, perEdge = 1 / (2 * edge);
    if (!r.covers(left, up, right, down))
        return;
    const auto whiteInk = pack(light), pupilInk = pack(inkBlack);
    const float glint2 = glint * glint, glintScale = .5f / glint;
    for (int n = std::max(0, r.clip.x0 - first), last = std::min(count, r.clip.x1 - first); n < last; ++n) {
        const auto &c = columns[n];
        const int i = first + n, bottom = std::min<int>(r.clip.y1 - 1, c.bottom);
        const float dxp = (i - pupilX) * invR;
        for (int j = std::max<int>(r.clip.y0, c.top); j <= bottom; ++j) {
            if (!r.masked() && j >= c.whiteTop && j < c.whiteEnd) {
                int end = 0;
                auto ink = whiteInk;
                if (j >= c.haloEnd)
                    end = c.whiteEnd;
                else if (j < c.haloTop)
                    end = std::min(c.whiteEnd, c.haloTop);
                else if (j >= c.inkTop && j < c.inkEnd) {
                    end = std::min(c.whiteEnd, c.inkEnd);
                    ink = pupilInk;
                }
                if (end > j) {
                    end = std::min(end, bottom + 1);
                    for (auto *at = r.data + j * r.stride + i; j < end; ++j, at += r.stride)
                        *at = ink;
                    --j;
                    continue;
                }
            }
            const float v = (j - c.center) * invH;
            const float distance = std::min((c.reach - v * v) * c.normal, j - c.cut);
            if (distance <= -edge)
                continue;
            Color ink = mix(inkBlack, light, .5f + distance - stroke);
            const float dyp = (j - pupilY) * invR;
            const float pupil = (1 - dxp * dxp - dyp * dyp) * radius * .5f;
            if (pupil > -edge && visible > 0) {
                Color dark = inkBlack;
                if (dxp < .1f && dyp < .2f) {
                    const float sx = (dxp + glintX) * radius, sy = (dyp + glintY) * radius;
                    const float shine = (glint2 - sx * sx - sy * sy) * glintScale;
                    if (shine > -edge)
                        dark = mix(dark, paper, .5f + shine * perEdge);
                }
                ink = mix(ink, dark, sat(.5f + pupil * perEdge) * visible);
            }
            r.blend(i, j, ink, .5f + distance * perEdge);
        }
    }
}

// A heart of size 1, traced once when the program starts.
static const struct Heart {
    Point outline[48];
    Heart() {
        for (int i = 0; i < 48; ++i) {
            const float a = 2 * pi * i / 48, s = std::sin(a);
            const float rise = 13 * std::cos(a) - 5 * std::cos(2 * a) - 2 * std::cos(3 * a) - std::cos(4 * a);
            outline[i] = {s * s * s, -rise / 16};
        }
    }
} oneHeart;
static void symbol(Raster &r, float x, float y, float size, bool heart, int side = 0, float openness = 1) {
    Point pts[48];
    const Point *outline = heart ? oneHeart.outline : stars[side];
    const int n = heart ? 48 : 10;
    for (int i = 0; i < n; ++i)
        pts[i] = {x + size * outline[i].x, y + size * openness * outline[i].y};
    const Color color = heart ? 0xff5388 : 0xffda38;
    r.polygon(pts, n, [&](int j, float l, float b) {
        // Whole pixels go in one run.
        const int from = int(std::ceil(l + .5f)), to = int(std::floor(b - .5f)) + 1;
        const bool solid = from < to && !r.masked();
        for (int i = int(std::ceil(l - .5f)); i <= b + .5f; ++i)
            if (solid && i == from) {
                r.span(j, from, to, pack(color));
                i = to - 1;
            } else
                r.pixel(i, j, color, sat(std::min(i - l, b - i) + .5f));
    });
}
FREDO_HOT static void cheek(Raster &r, float x, float y, float rx, float ry, float amount) {
    if (!r.covers(x - rx, y - ry, x + rx, y + ry))
        return;
    const float invX = 1 / rx, invY = 1 / ry;
    for (int j = std::max(r.clip.y0, int(y - ry)); j < r.clip.y1 && j <= y + ry; ++j) {
        const float v = (j - y) * invY, room = 1 - v * v;
        if (room <= 0)
            continue;
        const float half = rx * std::sqrt(room);
        const int end = std::min(r.clip.x1 - 1, int(x + half));
        int i = std::max(r.clip.x0, int(x - half));
        for (float u = (i - x) * invX; i <= end; ++i, u += invX)
            if (const float f = room - u * u; f > 0)
                r.blend256(i, j, 0xff7697, unsigned(amount * f * f * 256));
    }
}
// The playful smile: a lip, and a tongue that comes out of it and curls.
struct Lick {
    float grin, open, length, curl, wide, shown;
};
FREDO_HOT static void drawLick(Raster &r, float cx, float cy, float scale, float cs, float sn, const Lick &m) {
    if (!r.covers(cx - 38 * scale, cy - 20 * scale, cx + 38 * scale, cy + 42 * scale))
        return;
    const float span = 28 * m.grin, perSpan = 1 / span, per = 1 / scale;
    const float perLength = 1 / std::max(m.length, .5f), reach = 14 * m.wide + 1;
    const int left = std::max(r.clip.x0, int(cx - 38 * scale));
    const int end = std::min(r.clip.x1 - 1, int(cx + 38 * scale));
    for (int j = std::max(r.clip.y0, int(cy - 20 * scale)); j < r.clip.y1 && j <= cy + 42 * scale; ++j) {
        const float dy = (j - cy) * per;
        float x = (left - cx) * per * cs + dy * sn, y = dy * cs - (left - cx) * per * sn;
        for (int i = left; i <= end; ++i, x += per * cs, y -= per * sn) {
            if (const float room = span - std::abs(x); room > -1) {
                const float u = x * perSpan;
                const float lip = -(6 * u * u + 2 * u) * m.grin;
                const float inside = std::min({room, y - lip, lip + 3 + 14 * m.open * (1 - u * u) - y});
                if (inside > -1)
                    r.pixel(i, j, 0x020619, m.grin * sat(.5f + inside * scale));
            }
            if (m.length < .5f || y < 2 || y > m.length + 5)
                continue;
            const float v = sat((y - 4) * perLength);
            const float off = x - 2 - m.curl * v * v;
            if (std::abs(off) > reach)
                continue;
            const float half = (14 - 2 * v) * m.wide;
            const float side = off / std::max(half, .1f);
            const float cap = sat((v - .53f) * (1 / .47f));
            const float edge = (1 - side * side - cap * cap) * half * .5f;
            const float root = y - 4 - side * side * 3;
            const float coverage = sat(.5f + std::min(edge, root) * scale);
            if (coverage <= 0)
                continue;
            const float crease = sat(1.2f - std::abs(off)) * (1 - smooth(v * 1.8f));
            const Color pink = mix(0xc94970, 0xff819c, smooth(v * 2));
            r.pixel(i, j, mix(pink, 0x9a3158, crease * .7f), coverage * m.shown);
        }
    }
}
FREDO_HOT static void drawGlint(Raster &r, Point center, float sx, float sy, float cs, float sn, Color tint,
                                float opacity) {
    const float w = 38 * sx * k, h = 34 * sy * k;
    const float dx = std::abs(cs) * w + std::abs(sn) * h;
    const float dy = std::abs(sn) * w + std::abs(cs) * h;
    const float x0 = center.x * k, y0 = center.y * k;
    if (!r.covers(x0 - dx, y0 - dy, x0 + dx, y0 + dy))
        return;
    const float ax = cs / (sx * k), ay = sn / (sx * k);
    const float bx = -sn / (sy * k), by = cs / (sy * k);
    const float reach = .85f / std::max(std::abs(ax), std::abs(bx));
    const int start = int(x0 - dx);
    for (int y = std::max(r.clip.y0, int(y0 - dy)); y < r.clip.y1 && y <= y0 + dy; ++y) {
        float u = 37.5f + ax * (start - x0) + ay * (y - y0);
        float v = 33.5f + bx * (start - x0) + by * (y - y0);
        for (int x = start; x <= x0 + dx; ++x, u += ax, v += bx) {
            if (u < 0 || v < 0 || u >= 75 || v >= 67)
                continue;
            const int i = int(u), j = int(v);
            const auto *a = glintDistance[j] + i, *b = glintDistance[j + 1] + i;
            // Past 4.2 texels it is transparent; the value also says how far to jump.
            if (std::min({a[0], a[1], b[0], b[1]}) >= 68) {
                const int run = std::min(int((a[0] * (1 / 16.f) - 6.8f) * reach), int(x0 + dx) - x);
                if (run > 0) {
                    x += run;
                    u += ax * run;
                    v += bx * run;
                }
                continue;
            }
            const float d = lerp(lerp(a[0], a[1], u - i), lerp(b[0], b[1], u - i), v - j) / 16.f;
            const float core = smooth((4.2f - d) / 1.4f);
            r.pixel(x, y, tint, opacity * core);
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

#ifndef FREDO_FLOATING
// The round screen's head. Same picture as the pet's version below, but the baked
// field is a distance: each row jumps over what is flat and, near a change of color,
// samples every fourth pixel and goes straight between samples. Everything that
// depends on a sample is a table, built once per frame by the dry run.
static struct HeadTables {
    // Pixels to the nearest change of color, by headZone's half units; 0 when it is near.
    uint8_t hop[64];
    // By sample, in whole quarters of a unit, 32 on the contour: which flat part it is
    // (3 blends two of them), and the ink its shifted sample gives (0 blends).
    enum Part : uint8_t { Outside, Outline, Inside, Blend };
    uint8_t part[256], shade[256];
    uint16_t coverage[256], rim[256]; // to 256
    Color inner[256];
    Color outlineColor;
    Ui::Pixel inks[4]; // by headZone's colors: none, outline, crescent of depth, body
    int left, right, top, bottom, origin, blend;

    void build(float cx, float cy, float sx, float sy, float cs, float sn, Color body, Color rimColor,
               float blue, float relief, float bodyOpacity) {
        constexpr int N = Ui::size;
        // The outline fits in 272 x 273 design units, higher above its center than below.
        const float hx = 136 * sx, up = -147 * sy, down = 126 * sy;
        const float wide = hx * std::abs(cs), tall = hx * std::abs(sn);
        const float x0 = std::min(-up * sn, -down * sn), x1 = std::max(-up * sn, -down * sn);
        const float y0 = std::min(up * cs, down * cs), y1 = std::max(up * cs, down * cs);
        left = std::clamp(int((cx + x0 - wide) * k) - 2, 0, N);
        right = std::clamp(int((cx + x1 + wide) * k) + 3, left, N);
        top = std::clamp(int((cy + y0 - tall) * k) - 2, 0, N);
        bottom = std::clamp(int((cy + y1 + tall) * k) + 3, top, N);
        // Step from a column that does not depend on the bounds, so they never move the edge.
        origin = std::max(0, int(cx * k - k * (151 * sx * std::abs(cs) + 166 * sy * std::abs(sn)) - 3));

        const float aa = std::min(sx, sy) * k, coverageScale = aa / 1.85f;
        const Color fill = mix(0, mix(body, gel, blue * relief), bodyOpacity);
        const Color deep = mix(0, mix(body, mix(rimColor, gelEdge, blue), relief), bodyOpacity);
        outlineColor = mix(body, inkBlack, relief);
        inks[1] = pack(outlineColor), inks[2] = pack(deep), inks[3] = pack(fill);
        const float cover = std::max(.5f / coverageScale, .5f / aa);
        for (int i = 0; i < 64; ++i) {
            const int run = int((i * .5f - cover - .3f) * aa * .97f);
            hop[i] = uint8_t(run > 4 ? run : 0);
        }
        blend = 256;
        for (int i = 255; i >= 0; --i) {
            const float d = (i - 32) * .25f, turn = d < 5 ? .5f + (d - 4) * aa : 1;
            coverage[i] = d < 3 ? uint16_t(smooth(.5f + d * coverageScale) * 256) : 256;
            rim[i] = uint16_t(sat(turn) * 256);
            inner[i] = mix(deep, fill, turn);
            shade[i] = turn >= 1 ? 3 : turn <= 0 ? 2 : 0;
            part[i] = !coverage[i] ? Outside : coverage[i] < 256 ? Blend : !rim[i] ? Outline : rim[i] < 256 ? Blend : Inside;
            if (rim[i])
                blend = i;
        }
    }
} head;

FREDO_HOT static void litHead(Raster &r, float cx, float cy, float sx, float sy, float cs, float sn, Color body,
                              Color rim, float blue, float relief) {
    constexpr int unit = 4096, step = 4;
    if (r.dry)
        head.build(cx, cy, sx, sy, cs, sn, body, rim, blue, relief, r.bodyOpacity);
    const auto &h = head;
    if (h.left == h.right || h.top == h.bottom || !r.covers(h.left, h.top, h.right - 1, h.bottom - 1))
        return;
    const float ax = unit / (2 * sx * k), ay = unit / (2 * sy * k);
    const int du = int(std::round(cs * ax)), dv = int(std::round(-sn * ay));
    const int from = std::max(h.left, r.clip.x0), end = std::min(h.right, r.clip.x1);
    auto within = [](int u, int v) { return unsigned(u) < 168 * unit && unsigned(v) < 168 * unit; };
    auto sample = [&](int u, int v) {
        if (!within(u, v))
            return 0;
        const auto *a = headDistance + (v >> 12) * 169 + (u >> 12);
        const int fx = (u >> 4) & 255, fy = (v >> 4) & 255;
        const int p = (a[0] << 8) + fx * (a[1] - a[0]);
        const int q = (a[169] << 8) + fx * (a[170] - a[169]);
        return ((p << 8) + fy * (q - p) + 32768) >> 16;
    };
    // The same contour 10 units left and 16 up, for a hard crescent of depth.
    auto shifted = [&](int u, int v) { return sample(u + 5 * unit, v + 8 * unit); };
    // How far everything is flat from here, and in which ink.
    auto jump = [&](int u, int v, int &ink) {
        if (!within(u, v))
            return 0;
        const int zone = headZone[(v >> 12) * 169 + (u >> 12)];
        ink = zone & 3;
        return int(h.hop[zone >> 2]);
    };
    for (int y = std::max(h.top, r.clip.y0), last = std::min(h.bottom, r.clip.y1); y < last; ++y) {
        const float dy = y - cy * k;
        int u = 84 * unit + int(((h.origin - cx * k) * cs + dy * sn) * ax) + du * (from - h.origin);
        int v = 84 * unit + int((dy * cs - (h.origin - cx * k) * sn) * ay) + dv * (from - h.origin);
        auto *row = r.data + y * r.stride;
        int x = from, ink = 0, length = jump(u, v, ink);
        while (x < end) {
            if (length) {
                length = std::min(length, end - x);
                if (ink)
                    flood(row + x, length, h.inks[ink]);
                x += length, u += du * length, v += dv * length;
                length = jump(u, v, ink);
                continue;
            }
            int edge = sample(u, v), inner = -1;
            do {
                const int u1 = u + du * step, v1 = v + dv * step, edge1 = sample(u1, v1);
                const int part = h.part[edge], n = std::min(step, end - x);
                const bool same = part == h.part[edge1];
                int inner1 = -1;
                ink = 0;
                if (same && part < HeadTables::Inside) {
                    ink = part; // nothing, or the outline
                } else if (std::max(edge, edge1) < h.blend) {
                    for (int i = 0; i < n; ++i)
                        if (const unsigned cover = h.coverage[(edge * (step - i) + edge1 * i + step / 2) / step])
                            r.blend256(x + i, y, h.outlineColor, cover);
                } else {
                    if (inner < 0)
                        inner = shifted(u, v);
                    inner1 = shifted(u1, v1);
                    if (same && part == HeadTables::Inside && h.shade[inner] == h.shade[inner1])
                        ink = h.shade[inner];
                    if (!ink)
                        for (int i = 0; i < n; ++i) {
                            const int at = (edge * (step - i) + edge1 * i + step / 2) / step;
                            const Color c = h.inner[(inner * (step - i) + inner1 * i + step / 2) / step];
                            if (const unsigned cover = h.coverage[at])
                                r.blend256(x + i, y, mix256(h.outlineColor, c, h.rim[at]), cover);
                        }
                }
                if (ink)
                    flood(row + x, n, h.inks[ink]);
                x += step, u = u1, v = v1, edge = edge1, inner = inner1;
                length = jump(u, v, ink);
            } while (x < end && !length);
        }
    }
}
#else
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
    const float coverageScale = k * std::min(sx, sy) / 1.85f;
    const Color fill = mix(0, mix(body, gel, blue * relief), r.layout ? 1.f : r.bodyOpacity);
    const Color depth = mix(0, mix(body, mix(rim, gelEdge, blue), relief), r.layout ? 1.f : r.bodyOpacity);
    const Color outline = mix(body, inkBlack, relief);
    const float aa = std::min(sx, sy) * k;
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
            // Sample the same contour shifted 10 units left and 16 up for a hard
            // crescent of depth. Interior texels need neither interpolation nor shading.
            const int fx = (u >> 4) & 255, fy = (v >> 4) & 255;
            auto sampleDistance = [&](const uint8_t *src) {
                const int p = (256 - fx) * src[0] + fx * src[1];
                const int q = (256 - fx) * src[169] + fx * src[170];
                return (((256 - fy) * p + fy * q + 32768) >> 16) - 32;
            };
            float edge = d < 140 ? sampleDistance(a) * .25f : (d - 32) * .25f;
            float inner = edge;
            if (d < 140)
                inner = u < 163 * unit && v < 160 * unit ? sampleDistance(a + 8 * 169 + 5) * .25f : -8.f;
#ifdef FREDO_FLOATING
            if (r.layout) {
                // Blend the baked silhouette into a soft rectangle. Keep a shallow
                // waist and level the shoulders as the content grows.
                const float u0 = (u / float(unit) - 84) / 66.4f;
                const float v0 = (v / float(unit) - 84 + 5.5f) / 66.4f;
                const float ax0 = std::abs(u0), ay0 = std::abs(v0);
                const float hw = sx * 132.8f, hh = sy * 132.8f;
                const float radius = std::min(66.f, std::min(hw,hh)*.48f);
                const float waist = 1-sat(ay0*1.45f);
                const float pinch = 1-sat(ax0*1.6f);
                float qx = (ax0-1)*hw + radius + 9*smooth(waist);
                float qy = (ay0-1)*hh + radius + (v0<0 ? 29.f : 9*smooth(pinch));
                if (v0<0) qy -= 3*u0*(1-morph);
                auto rounded = [radius](float x, float y) {
                    const float dx = std::max(x, 0.f), dy = std::max(y, 0.f);
                    return radius - std::sqrt(dx*dx + dy*dy) - std::min(0.f, std::max(x,y));
                };
                const float scale = std::min(sx,sy);
                const float distance = lerp(edge * scale, rounded(qx,qy), morph);
                if (distance < -1) continue;
                r.layout->alpha[y*Ui::size+x] = uint8_t(255*r.bodyOpacity*smooth(.5f+distance*k*.68f));
                edge = distance / scale;
                inner = lerp(inner, rounded(qx + (u0 > 0 ? 9 : -9), qy + (v0 > 0 ? 13 : -13)) / scale, morph);
            }
#endif
            Color c = inner >= 5 ? fill : mix(depth, fill, .5f + (inner - 4) * aa);
            if (edge < 5)
                c = mix(outline, c, .5f + (edge - 4) * aa);
            if (edge < 3 && !r.layout)
                r.pixel(x, y, c, smooth(.5f + edge * coverageScale));
            else
                row[x] = pack(c);
        }
    }
}
#endif

// A narrow, antialiased fold: a line and a faint light around it, by the distance to
// the rim's edge in parts of a pixel. To 256.
struct Fold {
    static constexpr int parts = 32, above = int(13 * k * parts), below = int(10 * k * parts);
    uint8_t light[above + below + 1];
    constexpr Fold() : light{} {
        for (int i = 0; i <= above + below; ++i) {
            const float at = float(i - above) / parts, dy = at < 0 ? -at : at;
            const float falloff = 1 - dy / ((at < 0 ? 13 : 10) * k), line = std::clamp(.5f + .54f * k - dy, 0.f, 1.f);
            light[i] = uint8_t(256 * (.13f * falloff * falloff + .85f * line));
        }
    }
};
constexpr Fold fold;

// A row of the rim, or a column of it over an open app.
struct Rim {
    float left, right, fade, ink, light;
    Color fill;
    int at;
};
FREDO_HOT static void paintRim(Raster &r, const Rim &run, bool vertical, Ui::Pixel solid, Color edge) {
    const int j = run.at;
    const float left = run.left, right = run.right;
    const int first = int(std::ceil(left)), last = int(std::floor(right));
    const int l = std::max(vertical ? r.clip.y0 : r.clip.x0, first);
    const int end = std::min(vertical ? r.clip.y1 : r.clip.x1, last + 1);
    auto paint = [&](int i, Color c, float coverage) {
        r.pixel(vertical ? j : i, vertical ? i : j, c, coverage);
    };
    if (run.fade > 0) {
        for (int i = l; i < end; ++i) {
            const int px = vertical ? j : i, py = vertical ? i : j;
            r.data[py * r.stride + px] = quantize(run.fill, px, py);
        }
    } else if (vertical) {
        for (int i = l; i < end; ++i)
            r.data[i * r.stride + j] = solid;
    } else {
        r.span(j, l, end, solid);
    }
    paint(first - 1, run.fill, first - left);
    paint(last + 1, run.fill, right - last);
    paint(last, edge, run.ink * (1 - (right - last)));
    paint(last + 1, edge, run.ink * (right - last));
    if (run.light <= 0)
        return;
    const auto strength = unsigned(run.light * 256);
    const int from = std::max(r.clip.y0, int(std::ceil(right - 13 * k)));
    int at = int((from - right) * Fold::parts + Fold::above);
    for (int i = from; i < r.clip.y1 && at < int(std::size(fold.light)); ++i, at += Fold::parts)
        r.blend256(j, i, edge, fold.light[std::max(0, at)] * strength >> 8);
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
        const int end = std::min(Ui::size, int((shoulder + 7) * k));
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
            r.pixel(i, j, mix(inkBlack, gel, .5f + (d - 4) * k), reveal);
        }
    }
}

#endif

static Expression tinted(Expression e, int color) {
    if (color && e.top == expressions[0].top) {
        const auto &tone = characterTones[color];
        e.top = tone[0], e.core = tone[1], e.base = tone[2], e.rim = tone[3], e.glint = tone[4];
    }
    return e;
}
template <typename Features>
static void drawFace(Raster &r, const Expression &e, const Expression &prev, Mood mood, Pose pose, float t,
                     float phase, float m, float angle, float pull, float gazeX, float gazeY, float blink,
                     float reaction, float clockWink, float menuSpread, Color accent, float blush, const Features &start, Features &face,
                     [[maybe_unused]] Color skin, [[maybe_unused]] Color edge) {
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
        if (!r.bodyOpacity) {
            std::memset(frame->alpha, 0, Ui::pixels);
            frame->cachedWidth = 0;
        } else if (settled && frame->cachedWidth == frame->width && frame->cachedHeight == frame->height &&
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
        const float gx=lerp(85.5f*sx,frame->width/2-46,m);
        const float gy=lerp(-107.5f*sy,-frame->height/2-11*sy+55,m);
        const float shine=lerp(scale,.64f,m);
        drawGlint(r,{cx+gx*cs-gy*sn,cy+gx*sn+gy*cs},shine,shine,cs,sn,mix(mix(prev.glint,e.glint,progress),accent,m),face.glint*r.bodyOpacity);
        if (r.bodyOpacity < 1) r.eyeMask = frame->alpha;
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
    // The dry run shapes it once per frame, then every stripe fills it.
#ifdef FREDO_FLOATING
    Point pts[120];
#else
    static Point pts[120];
#endif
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
    if (!r.layout && blend > 0 && r.dry) {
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
            pts[i] = vertical ? Point{p.y * k, p.x * k} : Point{p.x * k, p.y * k};
        }
    }
    const Color faceColor = mix(mix(prev.top, e.top, progress), mix(prev.core, e.core, progress), .36f);
    const Color body = mix(faceColor, skin, blend);
    const auto solid = pack(body);
    if (!r.layout && r.bodyOpacity > 0 && m <= .34f) {
        const float blue = lerp(prev.top == expressions[0].top ? 1.f : 0.f,
                                e.top == expressions[0].top ? 1.f : 0.f, progress);
        litHead(r, cx, cy, s * pose.scale_x(), s * pose.scale_y(), cs, sn, body,
                mix(prev.rim, e.rim, progress), blue, relief);
    } else if (!r.layout && r.bodyOpacity > 0) {
        const Color base = unpack(solid);
        // Everything that depends only on the row, or the column over an open app.
        auto shape = [&](int j, float left, float right) {
            const float x = (vertical ? j : right) / k - 202;
            const float y = (vertical ? right : j) / k - 202;
            const float along = std::abs(y * ca - x * sa);
            const float fade = blend * smooth((along - 56) / lerp(51.f, 66.f, cap));
            Rim run{left, right, fade, 0, 0, fade > 0 ? mix(base, 0, fade) : body, j};
            if (blend > 0 && right > 0 && right < Ui::size) {
                run.ink = blend * (1 - fade) * (1 - smooth((along - 48) / lerp(52.f, 73.f, cap)));
                if (vertical && cap > 0 && along < 105)
                    run.light = blend * cap * (1 - smooth(along / 105.f)) * .78f;
            }
            return run;
        };
#ifdef FREDO_FLOATING
        constexpr bool cached = false;
#else
        const bool cached = vertical;
#endif
        if (!cached)
            r.scan(pts, 120, [&](int j, float left, float right) {
                if (std::floor(right) >= 0)
                    paintRim(r, shape(j, left, right), vertical, solid, edge);
            });
#ifndef FREDO_FLOATING
        else {
            // Every stripe crosses all the columns: the dry run finds their edges once.
            static FREDO_LARGE Rim runs[Ui::size + 64];
            static int used;
            if (r.dry) {
                used = 0;
                Raster whole = r;
                whole.dry = false;
                whole.clip = {0, 0, Ui::size, Ui::size};
                whole.scan(pts, 120, [&](int j, float left, float right) {
                    if (std::floor(right) >= 0 && used < int(std::size(runs)))
                        runs[used++] = shape(j, left, right);
                }, true);
                float low = 0;
                for (int i = 0; i < used; ++i)
                    low = std::max(low, runs[i].right);
                r.box.add(0, 0, Ui::size, std::min(Ui::size, int(low + 10 * k) + 3));
            } else {
                const float above = r.clip.y0 - 10 * k - 2, below = r.clip.y1 + 13 * k + 2;
                for (int i = 0; i < used; ++i)
                    if (runs[i].right >= above && runs[i].left <= below && runs[i].at >= r.clip.x0 && runs[i].at < r.clip.x1)
                        paintRim(r, runs[i], true, solid, edge);
            }
        }
#endif
    }
    if (!r.layout && relief > 0 && r.bodyOpacity > 0) {
        const float sx = pose.scale_x(), sy = pose.scale_y();
        const auto center = local(85.5f * sx, -107.5f * sy);
        drawGlint(r, center, s * sx, s * sy, cs, sn, mix(prev.glint, e.glint, progress), relief * face.glint * r.bodyOpacity);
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
    const float warmth = smooth(blush) * relief * r.bodyOpacity;
    if (warmth > 0) {
        const float rx = (22 + 9 * warmth) * s * k;
        const float ry = (13 + 6 * warmth) * s * k;
        for (int side : {-1, 1}) {
            auto p = local(side * 79, 54 - 3 * warmth);
            cheek(r, p.x * k, p.y * k, rx, ry, .54f * warmth);
        }
    }
    const float wink = mood == Mood::playful ? pulse(145, 335, 850, 1160) : clockWink;
    const float inhale =
        mood == Mood::sneeze ? pulse(110, 395, 455, 615) * .52f + pulse(640, 1050, 1130, 1300) : 0;
    const float surprise = mood == Mood::surprised ? pulse(0, 185, 460, 760)
                           : mood == Mood::boo     ? pulse(795, 1040, 1360, 1810)
                                                   : 0;
    const float blast = mood == Mood::sneeze ? pulse(1200, 1350, 1410, 1650) : 0;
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
    // Keep a slight downward bias while the face is at rest.
    if (mood == Mood::neutral) {
        lookX += 2 * gazeX * relief;
        lookY += 6 * relief;
    }
    if (mood == Mood::smug) {
        lookX = lerp(lookX, 13, pulse(0, 260, 950, 1300));
        lookY = 4;
    } else if (mood == Mood::suspicious) {
        lookX = lerp(lookX, -16 + 31 * smooth((t - 990) / 240), pulse(0, 340, 1770, 2280));
        lookY = 9;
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
    // Brow beats anticipate the mouth and follow the existing motion timeline.
    constexpr float kisses[] = {720.f, 1660.f, 2460.f};
    auto browPose = [&](int i, float lift, float closed) -> typename Features::Brow {
        const float side = i ? 1.f : -1.f;
        switch (mood) {
        case Mood::neutral:
            return {45 + 2*lift - 3*closed + (i ? face.browLift : 0), side, 8 + lift, 20, 1};
        case Mood::smug: {
            const float cock = pulse(60, 250, 410, 590) + .75f*pulse(520, 670, 770, 1000);
            if (i) return {48 + 9*cock, -4, 10, 22, 1};
            return {35, 3, 3, 20, 1};
        }
        case Mood::playful:
            if (i) return {51 - 21*wink, -3, 8, 20, 1};
            return {47 + 10*pulse(90, 270, 510, 890), 5, 9, 21, 1};
        case Mood::happy:
            return {51 - 15*happy + 7*pulse(490, 690, 785, 980), -4*side, 8 - 4*happy, 21 - 4*happy, 1 - .23f*happy};
        case Mood::content:
            return {46 - 14*happy, 2*side, 3, 17, 1 - .50f*happy};
        case Mood::curious:
            if (i) return {54 + 11*pulse(40, 310, 770, 1260), -5, 11, 22, 1};
            return {34, 5, 4, 20, 1};
        case Mood::peek:
            return {49 + 8*lift, 3*side, 5 + 5*lift, 20, 1};
        case Mood::suspicious:
            return {29 + 10*lift, -4*side, 2 + 4*lift, 23, 1};
        case Mood::angry:
            return {27 - 4*pulse(120, 310, 770, 1170), -9*side, 1, 25, 1};
        case Mood::worried:
            return {34 + 4*pulse(40, 330, 820, 1240), 10*side, 3, 22, 1};
        case Mood::surprised:
            return {55 + 9*surprise, 0, 10, 18, 1};
        case Mood::boo:
            return {49 - 20*excite + 11*surprise, -5*side*excite, 6 + 4*surprise, 22, 1};
        case Mood::dizzy: {
            const float wobble = side * face.gx / 18;
            return {54 + 5*wobble, 7*wobble, 7, 19, 1};
        }
        case Mood::shy:
            return {52 + 3*side, 7*side, 4, 17, .9f};
        case Mood::starry:
            return {49 + 7*amount, 0, 9, 18, 1 - .35f*amount};
        case Mood::love:
            return {48 + 3*std::sin(t*.009f), 4*side, 7, 19, 1};
        case Mood::kiss: {
            float send = 0;
            for (float launch : kisses)
                send += pulse(launch-200, launch, launch+70, launch+360);
            return {43 + 8*send, 3*side, 7, 18, 1};
        }
        case Mood::sneeze:
            return {48 + 12*inhale - 22*flinch, side*(4*inhale - 9*blast), 6 - 4*flinch, 22, 1};
        case Mood::sleepy:
            return {33 - 12*rest, 4*side, 3, 20, 1 - .5f*rest};
        case Mood::yawn:
            return {33 + 9*yawn, 7*side, 5 + 4*yawn, 19, .75f};
        case Mood::doze:
            return {37 - 14*rest, 3*side, 3, 18, .72f*(1 - sleep)};
        }
        return {};
    };
    for (int i = 0; i < 2; i++) {
        const auto a = prev.eyes[i], b = e.eyes[i];
        auto pos = local(lerp(a.x, b.x, progress) - 202, lerp(a.y, b.y, progress) - 188);
        const float side = i ? 1.f : -1.f;
        pos.x += side * menuSpread;
        face.closed[i] = from(start.closed[i], std::max(shut, i ? wink : 0.f));
        const float closed = std::max({blink, face.closed[i], reaction, smooth(amount / .43f)});
        float lid = 0, slope = 0;
        const float lift = mood == Mood::smug ? float(i) : smooth(.5f + side * face.gx / 28);
        if (mood == Mood::neutral) {
            lid = .025f * (1 - lift) * relief;
        } else if (mood == Mood::angry) {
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
            lid = .32f - .1f * lift + .07f * pulse(740, 960, 1090, 1340);
            slope = side * .095f;
        } else if (mood == Mood::sleepy || mood == Mood::yawn) {
            lid = .23f;
        }
        face.lid[i] = from(start.lid[i], lid);
        face.slope[i] = from(start.slope[i], slope);
        const auto &before = start.brows[i];
        const auto target = browPose(i, lift, closed);
        auto &brow = face.brows[i];
        brow = {from(before.height, target.height), from(before.tilt, target.tilt),
                from(before.arch, target.arch), from(before.width, target.width),
                from(before.opacity, target.opacity)};
        // Shape and eyelid transitions have different durations. Leave a gap
        // above the visible eye even if a larger expression is interrupted.
        const float h = lerp(a.h, b.h, progress) * (1 - .22f * relief);
        const float lidWeight = 1 - smooth(closed);
        const float exposed = 1 - std::max(.88f * closed, 2 * face.lid[i] * lidWeight);
        brow.height = std::max(brow.height, h * exposed + 7);
        eyebrow(r, pos, s, relief, brow);
        // Change shape at the narrowest point of a blink, never stack two eyes.
        if (unfold > 0) {
            const bool heart = face.emblem > 0;
            float beat = heart ? .96f + .055f * std::sin(t * .009f) : .96f + .06f * std::sin(t * .012f);
            symbol(r, pos.x, pos.y, s * lerp(30, heart ? 36.f : 49.f, unfold) * beat, heart, i,
                   .12f + .88f * unfold);
        } else {
            const float w = lerp(a.w, b.w, progress) * s * (1 - .21f * relief);
            static EyeShape::Column columns[2][128];
            static EyeShape shapes[2]{EyeShape(columns[0]), EyeShape(columns[1])};
            if (r.dry || r.layout)
                shapes[i].build(pos.x, pos.y, w, h * s, lerp(a.r, b.r, progress) * s * (1 - .27f * relief),
                    face.gx * s,
                    lerp(face.gy, face.gy * .56f + 1, relief) * s, closed,
                    lerp(lerp(face.bend, .35f, std::max(reaction, i ? clockWink : 0.f)), 0, smooth(amount / .43f)), face.lid[i] * lidWeight,
                    face.slope[i] * lidWeight, paper, m > .8f);
            shapes[i].paint(r);
        }
    }
    if (!r.bodyOpacity) return;
    face.mouthW = from(start.mouthW, 22 * yawn + 9 * inhale + 23 * blast + 10 * surprise);
    face.mouthH = from(start.mouthH, 32 * yawn + 11 * inhale + 10 * blast + 13 * surprise);
    auto mouth = local(0, (65 + 3 * yawn) * pose.scale_y());
    if (face.mouthH > .5f && relief > 0) {
        const float w = face.mouthW * s * k, h = face.mouthH * s * k;
        const float extent = std::max(w, h) + 1;
        const float x = mouth.x * k, y = mouth.y * k;
        const float edge = .5f * std::min(w, h), reach = 1 + .5f / edge, wet = smooth(face.mouthH / 23);
        const float du = cs / w, dv = -sn / h;
        const int left = int(x - extent);
        if (r.covers(x - extent, y - extent, x + extent, y + extent))
        for (int j = std::max(r.clip.y0, int(y - extent)); j < r.clip.y1 && j <= y + extent; ++j) {
            float u = ((left - x) * cs + (j - y) * sn) / w, v = ((j - y) * cs - (left - x) * sn) / h;
            for (int i = left; i <= x + extent; ++i, u += du, v += dv) {
                const float d = u * u + v * v;
                if (d >= reach)
                    continue;
                const float tongue = v - .46f - .25f * u * u;
                r.pixel(i, j, tongue > 0 ? mix(0x030719, 0xf57495, smooth(tongue * 8) * wet) : 0x030719,
                        sat(.5f + (1 - d) * edge) * relief);
            }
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
            Lick lick{};
            lick.grin = grin;
            lick.open = open;
            lick.length = 20 * out + 5 * tip + 3 * flick;
            lick.curl = 6 * tip + 3 * flick;
            lick.wide = smooth(out * 3);
            lick.shown = smooth(out * 4);
            drawLick(r, mouth.x * k, mouth.y * k, k * s, cs, sn, lick);
        }
    }
    if (mood == Mood::kiss && relief > 0) {
        // Each heart leaves on a forward nod and rises on its own arc.
        for (float launch : kisses) {
            const float a = sat((t - launch) / 685);
            if (a <= 0 || a >= 1)
                continue;
            const float size = 15 * pulse(launch, launch + 155, launch + 415, launch + 685) * relief;
            const float side = launch == 1660 ? -1.f : 1.f;
            symbol(r, mouth.x + side * 72 * smooth(a), mouth.y - 47 * a * a, size, true);
        }
    }
}

static void label(Raster &r, lv_obj_t *canvas, const char *text, const lv_font_t *font, float x, float y, Color color,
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
#ifndef FREDO_FLOATING
    if (plainText(text, font))
        return inkText(r, d, area, 0, Ui::size);
#endif
    TextLayer ink(r, canvas);
    lv_draw_label(&ink.layer, &d, &area);
}

static const Art *artOf(const char *icon) {
    char word[40];
    Write(word) << ' ' << icon << ' ';
    for (const auto &art : appArt)
        if (*icon && std::strstr(art.icons, word)) return &art;
    return nullptr;
}
// What goes on a menu disc. The clock's hands and the calendar's day are today's.
constexpr const Art &calendarArt = appArt[0], &clockArt = appArt[1];
static void paintArt(Raster &r, const Art &art, const std::tm &date, float x, float y, float radius) {
    const float unit = radius / 32, u = unit * artScale;
    const bool known = date.tm_year > 120;
    if (art.main) r.mask(art.main, x, y, 2 * radius, 0xffffff, 1, artSize);
    if (art.extra) r.mask(art.extra, x, y, 2 * radius, art.second, 1, artSize);
    if (&art == &clockArt) {
        constexpr Color ink = 0x10202c;
        const float minutes = known ? date.tm_min : 10, hours = (known ? date.tm_hour % 12 : 10) + minutes / 60;
        auto hand = [&](float turn, float length, float width) {
            const float a = turn * 2 * pi;
            r.line(x, y, x + std::sin(a) * length * u, y - std::cos(a) * length * u, width * u, ink);
        };
        hand(hours / 12, 9, 1.8f);
        hand(minutes / 60, 15, 1.2f);
        r.circle(x, y, 2.8f * u, art.second);
    } else if (&art == &calendarArt) {
        if (!known) return r.mask(iconMask("calendar-days"), x, y, 38 * unit, art.second);
        const float side = 32 * u;
        r.mask(weekdays[std::clamp(date.tm_wday, 0, 6)], x, y - 13 * u, side, art.second, 1, dayMaskSize);
        const int tens = date.tm_mday / 10, ones = date.tm_mday % 10;
        auto digit = [&](int n, float left) { // from the left edge of its ink
            r.mask(dayDigits[n], x + (left + 16 - dayInk[n][0]) * u, y + 8.5f * u, side, 0x16202c, 1, dayMaskSize);
            return dayInk[n][1] - dayInk[n][0];
        };
        auto wide = [](int n) { return dayInk[n][1] - dayInk[n][0]; };
        constexpr float gap = 2.4f;
        const float total = wide(ones) + (tens ? wide(tens) + gap : 0);
        const float left = tens ? -total / 2 + digit(tens, -total / 2) + gap : -total / 2;
        digit(ones, left);
    }
}
// Each disc is painted once, with what is on it, and then copied: the menu moves whole.
constexpr float discRadius = 37;
constexpr int discSide = int(discRadius * k) * 2 + 5; // odd, with a margin for its edge
static const Ui::Pixel *discPicture(int i, Color top, Color bottom, const Art *art, const uint8_t *mask, const std::tm &date) {
    constexpr int kept = 16; // more than fit on the screen
    struct Key {
        Color top, bottom;
        const void *drawing;
        int moment;
        bool operator==(const Key &o) const { return top == o.top && bottom == o.bottom && drawing == o.drawing && moment == o.moment; }
    };
    static Key keys[kept];
    static FREDO_LARGE Ui::Pixel pictures[kept][discSide * discSide];
    const int moment = art == &clockArt ? 1 + date.tm_hour * 60 + date.tm_min :
                       art == &calendarArt ? 1 + date.tm_year * 400 + date.tm_yday : 1;
    const Key key{top, bottom, art ? static_cast<const void *>(art) : mask, moment};
    auto *picture = pictures[i % kept];
    if (keys[i % kept] == key) return picture;
    keys[i % kept] = key;
    Raster r{};
    r.data = picture;
    r.stride = discSide;
    r.clip = {0, 0, discSide, discSide};
    constexpr int middle = discSide / 2;
    for (int y = 0; y < discSide; ++y)
        flood(picture + y * discSide, discSide, pack(mix(top, bottom, sat(((y - middle) / (discRadius * k) + 1) * .5f))));
    if (art) paintArt(r, *art, date, middle / k, middle / k, discRadius);
    else if (mask) r.mask(mask, middle / k, middle / k, 40, 0xffffff, 1);
    return picture;
}
void Ui::write(Raster &r, const char *text, float x, float y, uint32_t color, bool large) const {
    label(r, canvas_, text, large ? &fredo34 : &fredo22, x, y, color, 1);
}

void Ui::paintOrbit(Raster &r, float shown) {
    orbit.paint(r, shown, [](Raster &r, void *ui, const char *text, int size, float x, float y, uint32_t color, float opacity) {
        const lv_font_t *font = size >= 86 ? &fredo86 : size >= 68 ? &fredo68 : size >= 34 ? &fredo34 : &fredo22;
        label(r, static_cast<Ui *>(ui)->canvas_, text, font, x, y, color, opacity);
    }, this);
}

// Only ten large glyphs are stored in flash. Draw the accent separator separately.
static void clockCard(Raster &r, lv_obj_t *canvas, const std::tm &date, float x, float opacity) {
    static constexpr const char *days[] = {"domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"};
    static constexpr const char *months[] = {"enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
                                             "agosto", "septiembre", "octubre", "noviembre", "diciembre"};
    char hours[8], minutes[8], day[48];
    Write(hours).digits(date.tm_hour, 2);
    Write(minutes).digits(date.tm_min, 2);
    Write(day) << days[std::clamp(date.tm_wday, 0, 6)] << ' ' << date.tm_mday << " de " << months[std::clamp(date.tm_mon, 0, 11)];
    label(r, canvas, hours, &fredo108, x - 77, 192, paper, opacity);
    label(r, canvas, minutes, &fredo108, x + 77, 192, paper, opacity);
    label(r, canvas, day, &fredo34, x, 268, 0x96c9e6, opacity);
    for (int side : {-1, 1}) r.circle(x, 192 + side * 17, 9, popCoral, opacity);
}

#ifdef FREDO_FLOATING
void Ui::draw(bool staticContent) {
    Raster r{buffer_};
    r.layout=adaptive();
    paint(r, staticContent);
    lv_obj_invalidate(canvas_);
}
#else
// Only says what changed: the host, or LVGL, then asks for those stripes and paint()
// fills them.
void Ui::draw(bool staticContent) {
    auto send = [&](int l, int t, int r, int b) {
        lv_area_t area{l, t, r - 1, b - 1};
        if (canvas_ && l < r && t < b)
            lv_obj_invalidate_area(canvas_, &area);
    };
    if (view_)
        view_->partial = staticContent;
    Raster r{};
    r.dry = true;
    paint(r, staticContent);
    constexpr int band = 72;
    if (staticContent) {
        const bool top = screen_ == Screen::App;
        area_ = {0, 0, top ? size : band, top ? band : size};
        return send(area_.x0, area_.y0, area_.x1, area_.y1);
    }
    // The plain face leaves most of the round screen black: send only what it paints.
    // Anything else takes the whole circle, in steps that skip the hidden corners.
    // The maze says what moves in it.
    if ((screen_ != Screen::Face || morph_ != 0 || orbit_ != 0 || view_) && !(playing() && orbit_ == 1 && morph_ == 1))
        r.box = {0, 0, size, size};
    const Box before = painted_;
    painted_ = r.box;
    Box now = r.box;
    now.add(before.x0, before.y0, before.x1, before.y1);
    area_ = now;
    constexpr int steps[] = {0, 30, 68, 110, size - 110, size - 68, size - 30, size};
    for (int i = 0; i + 1 < int(std::size(steps)); ++i) {
        const int edge = steps[i + 1] <= size / 2 ? steps[i + 1] : steps[i] >= size / 2 ? size - steps[i] : size / 2;
        const float d = size * .5f - edge;
        const int pad = int(size * .5f - std::sqrt(size * size * .25f - d * d));
        send(std::max(now.x0, pad), std::max(now.y0, steps[i]), std::min(now.x1, size - pad), std::min(now.y1, steps[i + 1]));
    }
}
#endif

#ifndef FREDO_FLOATING
// Every pixel of the stripe, so each channel's few values are worked out once.
static void dim(Raster &r, float light) {
    uint16_t red[32], green[64], blue[32];
    for (int i = 0; i < 64; ++i) green[i] = pack(mix(0, unpack(wire(uint16_t(i << 5))), light));
    for (int i = 0; i < 32; ++i) {
        red[i] = pack(mix(0, unpack(wire(uint16_t(i << 11))), light));
        blue[i] = pack(mix(0, unpack(wire(uint16_t(i))), light));
    }
    Ui::Pixel last = 0, dimmed = 0;
    for (int y = r.clip.y0; y < r.clip.y1; ++y)
        for (auto *at = r.data + y * r.stride + r.clip.x0, *end = at + r.clip.x1 - r.clip.x0; at < end; ++at) {
            if (*at != last) { // long runs share a color
                last = *at;
                const uint16_t c = wire(last);
                dimmed = red[c >> 11] | green[(c >> 5) & 63] | blue[c & 31];
            }
            *at = dimmed;
        }
}
#endif

// The whole scene, clipped to the raster. The pet keeps its content while only the
// head moves (staticContent); stripes always hold everything they cover.
void Ui::paint(Raster &r, bool staticContent) {
#ifndef FREDO_FLOATING
    if (sliding()) {
        if (r.dry) { r.box = {0, 0, size, size}; return; }
        drawSlide(r);
        r.finishCircle();
        if (!dimsPanel && light() < 1) dim(r, light());
        return;
    }
#endif
    const int color = tone();
    constexpr int band = 72;
    const bool top = screen_ == Screen::App;
    // Behind an open app. While it fades in, the board follows it on every other frame:
    // a whole new screen on each is more than the panel's bus can carry. All of it at
    // once, or the strips would show.
    auto backdrop = pack(!r.layout && top && (view_ ? !view_->hasSky() : playing()) ? mix(0, surface, smooth(orbit_)) : 0);
#ifndef FREDO_FLOATING
    if (!canvas_) {
        odd_ ^= r.dry;
        if (r.dry && (odd_ || !backdrop || orbit_ == 1)) backdrop_ = backdrop;
        backdrop = backdrop_;
    }
#endif
    const bool carried = card_ != Card::None && !snapping_;
    if (carried) backdrop = 0;
    auto clear = [&] {
        if (r.dry)
            return;
        if (!staticContent || top)
            for (int y = r.clip.y0, end = staticContent ? band : r.clip.y1; y < end; ++y)
                r.span(y, 0, size, backdrop);
        else
            for (int y = 0; y < size; y++)
                r.span(y, 0, band, 0);
    };
    const float m = morph_, o = orbit_;
    const float menu = r.layout ? (screen_==Screen::Menu ? smooth(r.layout->reveal)*(1-smooth(o)) : 0) : !throughMenu_ ? 0 : smooth((m - .21f) / .76f) * (1 - smooth(o / .53f));
    const int own = appCount(), extra = menuCount()-own;
    const float page = smooth((now_ - paged_) / 175.f);
    const int sample = selected_ - extra;
    const bool clock = top && !view_ && sample == Clock;
    const int focus = screen_ == Screen::Menu ? lastFocus_ : -1;
    const float highlight = smooth((now_ - focusChanged_) / (down_ ? 65.f : 150.f));
    // Both cores run it: only the dry run (or the pet) keeps the features it computes.
    auto face = [&] {
        Features features = features_;
        const float blink = std::max({restingBlink(), attentionBlink(), thinkingBlink()});
        const float t = now_ - paged_;
        float react = o * smooth((t - 460) / 170) * (1 - smooth((t - 840) / 230));
        // One wink on entry. Keep the other eye open during the gesture.
        const float wink = clock ? smooth((t-320)/155) * (1-smooth((t-810)/180)) : 0;
        Color target = popAqua;
        if (clock || showingSky()) target = popGold;
        else if (focus >= 0) target = apps[focus < extra ? focus % own : focus-extra].fg;
        else if (top && !view_ && sample >= 0 && sample < own) target = apps[sample].fg;
        if (target != accent_) {
            previousAccent_ = accent_ ? mix(previousAccent_, accent_, smooth((now_-accentChanged_)/160.f)) : target;
            accent_ = target;
            accentChanged_ = now_;
        }
        const Color accent = mix(previousAccent_, accent_, smooth((now_-accentChanged_)/160.f));
        if (view_ != &local_ || sample != Timer) react = 0;
        const float wave = direction_ * std::sin(sat(t / 440) * 2 * pi) * (1 - sat(t / 440));
        features.glint = 1 - gearsIn();
        features.browLift = std::max(features.browLift, 6 * attentive());
        r.bodyOpacity = eyesOnly ? smooth((r.layout ? r.layout->open.value : m) / .34f) : 1;
        features.badge = robot_ && robot_->badgeOutside();
        const auto &tone = characterTones[color];
        auto look = [&](int mood) {
            auto e = tinted(expressions[mood], color);
            if (hot()) {
                Color hue[5];
                potato.tone(hue);
                e.top = hue[0], e.core = hue[1], e.base = hue[2], e.rim = hue[3], e.glint = hue[4];
            }
            return e;
        };
        drawFace(r, look(mood_), look(previous_), Mood(mood_), pose_, now_ - started_,
                 (now_ % 8000) * pi / 4000, m, o * pi / 2 - .082f * wave, pull_, gazeX_, gazeY_, blink * (1-wink), react, wink, 2.2f * smooth(m) * (1 - smooth(o)), accent,
                 blush_, startFeatures_, features,
                 // Beside the menu and over an app the head keeps the character's color.
                 color ? mix(tone[0], tone[1], .36f) : gel, color ? tone[3] : gelEdge);
        if (r.dry || r.layout)
            features_ = features;
        // In an app, a touch on the head goes back: an arrow beside the eyes says so.
        const float back = backArrow() ? smooth((o - .75f) / .25f) : 0; // once the head is up there
        if (back > 0) {
            const float x = (r.layout ? r.layout->x : 202) - 37, y = r.layout ? r.layout->eyesY : 27;
            for (const float tip : {-6.5f, 6.5f}) r.line(x + 4, y + tip, x - 3, y, 1.4f, paper, back);
        }
    };
    // The menu's discs, worked out once per frame.
    struct Disc {
        float x, y, zoom, radius, lit, nameX;
        const Art *art;
        Color top, bottom;
        const uint8_t *mask;
        const char *initials;
        const Pixel *picture;
        char name[48];
    };
    static Disc discs[15]; // five rows show at most
    static int discCount;
    const bool grid = !staticContent && menu > 0;
    const auto shape = menuGrid(*this);
    auto placeIcons = [&] {
        discCount = 0;
        for (int i = 0; i < menuCount() && discCount < int(std::size(discs)); i++) {
            const auto p = slot(i, offset_, menuCount(), shape);
            if (p.y < -38 || p.y > 442)
                continue;
            const float scale = menu * slotScale(p.y, shape);
            if (scale < .025f)
                continue;
            const auto *saved = i<extra ? &robot_->modules[i] : nullptr;
            const char *icon = saved ? saved->icon.c_str() : apps[i-extra].icon;
            const float lit = focus == i ? highlight : 0.f;
            auto &d = discs[discCount++];
            d = {p.x + (1 - menu) * 20, p.y, scale, discRadius * scale, lit, 0, artOf(icon), 0, 0, nullptr, nullptr, nullptr, {}};
            if (d.art) d.top = d.art->top, d.bottom = d.art->bottom;
            else {
                unsigned sum = 0;
                for (const char c : saved->name) sum = sum * 31 + uint8_t(c);
                const auto &pair = otherDiscs[sum % std::size(otherDiscs)];
                d.top = pair[0], d.bottom = pair[1];
                d.mask = iconMask(icon);
                d.initials = saved->initials.c_str();
            }
            d.picture = discPicture(i, d.top, d.bottom, d.art, d.mask, date_);
            if (!shape.list) continue;
            // Its name, up to where the round screen ends.
            const float left = p.x + 46, dy = std::abs(p.y - 202) + 10;
            const float room = (202 + std::sqrt(std::max(0.f, 200 * 200 - dy * dy)) - left) * k;
            const char *full = saved ? saved->name.c_str() : appNames[i-extra];
            lv_point_t wide;
            size_t bytes = std::min(std::strlen(full), sizeof d.name - 4);
            for (;;) {
                while (bytes && (full[bytes] & 0xc0) == 0x80) --bytes; // whole letters
                std::memcpy(d.name, full, bytes);
                std::strcpy(d.name + bytes, full[bytes] ? "…" : "");
                lv_text_get_size(&wide, d.name, &fredo34, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
                if (wide.x <= room || !bytes) break;
                --bytes;
            }
            d.nameX = left + (1 - menu) * 20 + wide.x / k / 2;
        }
    };
    auto icons = [&] {
        for (int i = 0; i < discCount; ++i) {
            const auto &d = discs[i];
            if (!r.layout && ((d.y + d.radius + 6) * k + 2 < r.clip.y0 || (d.y - d.radius - 6) * k - 2 > r.clip.y1))
                continue;
            if (d.lit > 0 && r.layout) r.ring(d.x, d.y, d.radius + 3.2f * d.zoom, 2 * d.zoom, paper, d.lit);
            else if (d.lit > 0) { // on black, two discs are cheaper than a ring
                r.circle(d.x, d.y, d.radius + 4.2f * d.zoom, mix(0, paper, d.lit));
                r.circle(d.x, d.y, d.radius + 2.2f * d.zoom, 0);
            }
            r.sprite(d.picture, discSide, discRadius, d.x, d.y, d.radius);
            if (!d.art && !d.mask && d.zoom > .5f) label(r, canvas_, d.initials, &fredo34, d.x, d.y, 0xffffff, d.zoom);
            if (shape.list && d.zoom > .5f) label(r, canvas_, d.name, &fredo34, d.nameX, d.y, paper, sat((d.zoom - .5f) / .4f));
        }
    };
    clear();
    if (r.layout) face();
    if (grid && (r.dry || r.layout))
        placeIcons();
    if (grid && !r.dry) {
        icons();
        float show = menu * (1 - smooth((float(now_ - scrolled_) - 480) / 220));
        if (scrollLimit() > 0 && show > 0) {
            float a = (-35 + 67 * offset_ / scrollLimit()) * pi / 180;
            if (r.layout) {
                float y=128+128*offset_/scrollLimit();
                r.line(346,y,346,y+37,2.5f,0x56e3dc,show);
            } else r.arc(202, 202, 194, a, a + .196f, 1.45f, mix(0, 0x56e3dc, show));
        }
    }
    const float appAlpha = r.layout ? (top ? smooth(r.layout->reveal)*smooth(o) : 0) : smooth((o - .43f) / .41f);
    if (r.dry) {
        if (!staticContent && view_ && appAlpha > 0) {
            Raster nothing = r;
            nothing.clip = {0, 0, 0, 0};
            view_->draw(nothing, canvas_, now_, appAlpha * smooth((now_ - paged_) / 195.f));
        }
    } else if (carried) {
        drawCard(r);
    } else if (!staticContent && view_ && appAlpha > 0) {
        const float shown = appAlpha * smooth((now_ - paged_) / 195.f);
        if (robot_ && robot_->onMap() && view_ == &robot_->content && !r.layout) robot_->drawMap(r, shown);
        else view_->draw(r, canvas_, now_, shown);
        if (!r.layout) paintPulse(r, surface, shown);
    } else if (!staticContent && appAlpha > 0 && sample==Clock) {
        clockCard(r, canvas_, date_, 202 + direction_ * 300 * (1-page), appAlpha * (direction_ ? page : 1.f));
    } else if (!staticContent && appAlpha > 0 && inOrbit() && !orbit.running())
        paintOrbit(r, appAlpha * page);
    if (potato.moment() == Potato::Moment::Boom) {
        potato.paint(r);
        if (r.dry) faceBox_ = {};
        else label(r, canvas_, "¡Bum!", &fredo48, 202, 202, 0x3a0d08, 1);
    } else if (playing()) {
        maze.paint(r, color, eyesOnly);
        if (r.dry) faceBox_ = {};
    } else if (flying()) {
        paintOrbit(r, 1);
        if (r.dry) faceBox_ = {};
    } else if (r.dry) {
        const Box before = r.box;
        r.box = {};
        face();
        faceBox_ = r.box;
        r.box.add(before.x0, before.y0, before.x1, before.y1);
    } else if (!r.layout && !snapping_ && r.clip.y0 < faceBox_.y1 && r.clip.y1 > faceBox_.y0) {
        face(); // the strips of an open app are mostly below it
    }
    if (potato.moment() == Potato::Moment::Burning) potato.paint(r);
    // The handle to change the app, along the rim.
    if (!r.dry && !r.layout && !carried && appAlpha > 0 && inApp()) {
        constexpr float half = 11 * pi / 180;
        const float at = pi / 2 - rim_;
        r.arc(202, 202, 189, at - half, at + half, 2.5f + .5f * rimLit_, mix(backdrop ? surface : 0, mix(0x4a6677, paper, rimLit_), appAlpha));
    }
    if (!r.dry && !r.layout && !staticContent && !carried && aloudShown_ > 0) {
        const bool paused = aloud_ == Aloud::Paused;
        const float grown = smooth(aloudShown_);
        r.circle(aloudX, aloudY, aloudRadius * grown, paused ? 0x13e6df : 0x2a3f52);
        r.mask(iconMask(paused ? "play" : "pause"), aloudX, aloudY, 30 * grown, paused ? 0x08101b : paper);
    }
    // The panel's handle: it closes upwards.
    if (!r.dry && showing(Over::Quick) && appAlpha > 0) r.line(182, 356, 222, 356, 2.5f, mix(0, 0x294251, appAlpha));
    if (robot_ && !snapping_ && !hot()) {
        robot_->decorate(r);
        if (!robot_->badge.empty() && !r.dry) {
            label(r, canvas_, robot_->badge.c_str(), robot_->badgeSmall ? &fredo14 : &fredo22, robot_->badgeX, robot_->badgeY, 0x000000, 1);
        }
    }
    if (!r.layout && !r.dry) {
        r.finishCircle();
#ifndef FREDO_FLOATING
        // The round panel composites onto black. Keep cards fully legible.
        if (!dimsPanel && light() < 1) dim(r, light());
#endif
    }
}
int characterColors() { return int(std::size(characterTones)); }
int Ui::colors() { return characterColors(); }
Color characterSwatch(int color) { return color ? characterTones[color][3] : popAqua; }
#ifdef FREDO_FLOATING
void drawCharacter(Raster &, float, float, float, int, bool, const Look &) {} // the pet has no such section yet
#else
void drawCharacter(Raster &r, float x, float y, float s, int color, bool eyesOnly, const Look &look) {
    const auto e = tinted(expressions[0], color);
    const float sx = s * (1 + look.squash), sy = s * (1 - look.squash);
    if (!eyesOnly) {
        litHead(r, x, y, sx, sy, 1, 0, mix(e.top, e.core, .36f), e.rim, color ? 0.f : 1.f, 1);
        drawGlint(r, {x + 85.5f * sx, y - 107.5f * sy}, sx, sy, 1, 0, e.glint, 1);
    }
    static EyeShape::Column columns[2][48];
    static EyeShape shapes[2]{EyeShape(columns[0]), EyeShape(columns[1])};
    for (int i = 0; i < 2; ++i) {
        const auto &side = e.eyes[i];
        const float ex = x + (side.x - 202) * sx, ey = y + (side.y - 188) * sy;
        if (look.stars >= 0) {
            symbol(r, ex, ey, 50 * s * (1 + .1f * std::sin(look.stars * 9 + side.x)), false, i);
            continue;
        }
        if (r.dry)
            shapes[i].build(ex, ey, side.w * s, side.h * s, side.r * s, look.x * 17 * s, look.y * 20 * s,
                look.closed, -.28f, 0, 0, paper, true);
        shapes[i].paint(r);
    }
}
#endif
} // namespace fredo
