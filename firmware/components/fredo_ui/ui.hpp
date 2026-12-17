#pragma once
#include <lvgl.h>
#include <cstdint>
#include "motion.hpp"
#include "view.hpp"
#include <ctime>

namespace fredo {
struct Adaptive;
struct Raster;
class View;
class Robot;
// Call from the LVGL thread. Storage and monotonic time belong to the host.
class Ui {
  public:
#ifdef FREDO_FLOATING
    using Pixel = uint32_t;
    static constexpr int size = 606, iconSize = 72;
    static constexpr auto format = LV_COLOR_FORMAT_XRGB8888;
#else
    using Pixel = uint16_t;
    static constexpr int size = 466, iconSize = 48;
    static constexpr auto format = LV_COLOR_FORMAT_RGB565;
#endif
    static constexpr int pixels = size * size;
    enum class Screen { Face, Menu, App };
    enum class Action { Menu, Back, Next, Previous, Up, Down, Select, NextExpression };
#ifdef FREDO_FLOATING
    void setAdaptive(Adaptive *frame) { adaptive_ = frame; dirty_ = true; }
    Adaptive *adaptive() const { return adaptive_; }
#else
    constexpr Adaptive *adaptive() const { return nullptr; }
#endif
    void mount(lv_obj_t *parent, Pixel (&buffer)[pixels], uint32_t now);
    bool update(uint32_t now);
    void action(Action action);
    // The caller owns the live view until Back is received.
    void showView(View &view);
    bool showingView(const View &v) const { return view_ == &v; }
    bool showingView() const { return view_ != nullptr; }
    void pointerDown(int x, int y);
    void pointerMove(int x, int y);
    void pointerUp(int x, int y);
    void scroll(float pixels);
    bool express(const char *name);
    // The mailbox's call for attention (face.json motion.attention): hops, a
    // tilted look at the badge and blinks, on top of the current emotion.
    void attend();
    bool attending() const { return attending_; }
    // Badge ripple around a dot of `radius`: false when it is not running.
    bool ripple(float radius, float &out, float &opacity) const;
    // Next reminder: questions keep their pace; cards slow down, never stop.
    static uint32_t remindMs(bool question, int step);
    Screen screen() const { return screen_; }
    int selected() const { return selected_; }
    int expression() const { return mood_; }
    // motion.idle, for tests: the wait range, whether a mood is one of its moves, the mood it goes back to.
    static uint32_t idleMinMs();
    static uint32_t idleMaxMs();
    static bool idleMove(int mood);
    static int idleBack();
    static uint32_t sleepAfterMs();
    enum class Micro { None, Glance, Brow, Tilt };
    Micro microGesture() const { return micro_; }
    bool asleep() const { return sleeping_; }
    static int appCount();
    uint32_t timerRemaining(bool pomodoro = false) const { return pomodoro ? pomodoro_.remaining : timer_.remaining; }
    bool eyesOnly = false;
    int restSize = 140, restOpacity = 100;
    View::Callback onSetting = nullptr;
    void *settingContext = nullptr;
    static int expressionCount();
    static int duration(int i);
    static const char *expressionName(int i);

  private:
    friend class Robot;
#ifdef FREDO_FLOATING
    Adaptive *adaptive_ = nullptr;
#endif
    Robot *robot_ = nullptr;
    int menuCount() const;
    float scrollLimit() const;
    View *view_ = nullptr;
    View local_;
    enum Builtin { Calendar, Clock, Timer, Settings, Pomodoro };
    int builtin() const { return selected_ - (menuCount() - appCount()); }
    void refreshLocal();
    void localChange(const char *key, int index, double value);
    void nextPhase(bool reset);
    void tickLocal(uint32_t now);
    std::tm date_{};
    int month_ = 0;
    uint32_t checkedAt_ = 0;
    struct Countdown {
        uint32_t duration, remaining = duration, deadline = 0;
        bool running = false, alarm = false;
    };
    Countdown timer_{300000}, pomodoro_{1500000};
    int phase_ = 0; // even phases focus, odd phases rest
    bool refresh_ = false;
    int appliedOpacity_ = 100;
    lv_obj_t *canvas_ = nullptr;
    Pixel *buffer_ = nullptr;
    Screen screen_ = Screen::Face;
    uint32_t now_ = 0, last_ = 0, started_ = 0, idle_ = 0, pressed_ = 0, moved_ = 0, scrolled_ = 0,
             paged_ = 0, pointerAt_ = 0;
    int mood_ = 0, previous_ = 0, selected_ = 0, oldApp_ = 0, direction_ = 0, cycle_ = 0;
    struct Features {
        float closed[2]{}, lid[2]{}, slope[2]{};
        struct Brow {
            float height = 42, tilt = 0, arch = 6, width = 20, opacity = 0;
        } brows[2];
        float bend = -.28f, emblem = 0, gx = 0, gy = 0;
        float mouthW = 0, mouthH = 0;
        float scale = 1, cx = 202, cy = 188; // the head's center and scale, for the gears
        float browLift = 0;
        float glint = 1;                      // the head's glint gives way to the gears
        bool badge = false;                   // the pet's mailbox badge is outside the head
    };
    Features features_{}, startFeatures_{};
    float blush_ = 0;
    float gazeX_ = 0, gazeY_ = 0, aimX_ = 0, aimY_ = 0;
    float morph_ = 0, orbit_ = 0, offset_ = 0, target_ = 0, speed_ = 0, pull_ = 0;
    float downX_ = 0, downY_ = 0, lastY_ = 0, startOffset_ = 0;
    bool down_ = false, dragging_ = false, sleeping_ = false, dirty_ = true;
    // Life at rest (motion.idle): the next random wait, the last move and whether
    // the clip playing is one of them (a lone yawn goes back instead of dozing).
    uint32_t idleWait_ = 0, seed_ = 0x9e3779b9u;
    uint32_t activity_ = 0; // the last touch, pointer move or message: falls asleep after sleepAfterMs
    int lastIdle_ = -1;
    bool resting_ = false;
    Micro micro_ = Micro::None;
    uint32_t microSince_ = 0, microWait_ = 0;
    unsigned microIndex_ = 0;
    void applyMicro(bool quiet, float dt);
    uint32_t random();
    void restAgain();
    Pose pose_{}, initial_{};
    void play(int index);
    void open(int index, int direction = 0);
    void draw(bool staticContent);
    uint32_t attention_ = 0;
    bool attending_ = false, looking_ = false;
    float lookBackX_ = 0, lookBackY_ = 0;
    void applyAttention(uint32_t now);
    float attentionBlink() const;
    // Thinking (face.json motion.thinking): a look up to one side and a slow blink.
    bool thinking_ = false;
    uint32_t thinkStart_ = 0;
    float thinkBackX_ = 0, thinkBackY_ = 0;
    void applyThinking();
    float thinkingBlink() const;
    void drawGears(Raster &r) const;
    float gearsIn() const;
    bool showingSky() const;
    int menuFocus() const;
    void revealSelection();
    int lastFocus_ = -1;
    uint32_t focusChanged_ = 0;
    uint32_t accent_ = 0, previousAccent_ = 0, accentChanged_ = 0;
    bool settled_ = false;
};
} // namespace fredo
