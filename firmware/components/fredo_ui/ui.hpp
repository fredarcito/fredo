#pragma once
#include <string>
#include <utility>
#include <vector>
#include <lvgl.h>
#include <cstdint>
#include "voice.hpp"
#include "maze.hpp"
#include "potato.hpp"
#include "pulse.hpp"
#include "orbit.hpp"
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
    // A half-open area of the canvas; empty until something is added.
    struct Box {
        int x0 = size, y0 = size, x1 = 0, y1 = 0;
        void add(int l, int t, int r, int b) {
            x0 = l < x0 ? l : x0;
            y0 = t < y0 ? t : y0;
            x1 = r > x1 ? r : x1;
            y1 = b > y1 ? b : y1;
        }
    };
    enum class Screen { Face, Menu, App };
    enum class Action { Menu, Back, Next, Previous, Up, Down, Select, NextExpression };
#ifdef FREDO_FLOATING
    void setAdaptive(Adaptive *frame) { adaptive_ = frame; dirty_ = true; }
    Adaptive *adaptive() const { return adaptive_; }
#else
    constexpr Adaptive *adaptive() const { return nullptr; }
#endif
#ifdef FREDO_FLOATING
    void mount(lv_obj_t *parent, Pixel (&buffer)[pixels], uint32_t now);
#else
    // Draws straight into LVGL's stripes: no canvas of its own. Without a parent, the
    // host paints: when update() returns true, it calls paint() for every piece of
    // area(). Pieces can be painted at the same time, each on its own core.
    void mount(lv_obj_t *parent, uint32_t now);
    const Box &area() const { return area_; }
    void paint(lv_layer_t *piece);
    // The brightness of the whole screen, 0 to 1: the resting face is dimmer the lower
    // restOpacity is. A host that dims its own panel sets `dimsPanel`.
    float light() const;
    bool dimsPanel = false;
    // The board runs a job on its two cores at once.
    void (*both)(void (*job)(void *), void *with) = nullptr;
#endif
    bool update(uint32_t now);
    void action(Action action);
    // The caller owns the live view until Back is received.
    void showView(View &view);
    bool showingView(const View &v) const { return view_ == &v; }
    bool showingView() const { return view_ != nullptr; }
    void pointerDown(int x, int y);
    // Fredo reads an answer aloud, or they paused him: the host says so on every frame, and
    // asks whether they touched his button. Leaving the answer is up to the host too.
    enum class Aloud { No, Speaking, Paused };
    void aloud(Aloud now) { settled_ &= now == aloud_; aloud_ = now; }
    bool aloudPressed() { return std::exchange(aloudPressed_, false); }
    // An answer or another view of the hub's is open, maybe under the mailbox.
    bool answering() const;
    // Beside his eyes there is an arrow: a touch there goes back, whatever the eyes do.
    bool backArrow() const;
    void pointerMove(int x, int y);
    void pointerUp(int x, int y);
    void scroll(float pixels);
    bool express(const char *name);
    // The mailbox's call for attention (face.json motion.attention): hops, a
    // tilted look at the badge and blinks, on top of the current emotion.
    void attend();
    // The host plays them. Life at rest and reminders stay silent.
    void (*onSound)(Sound sound) = nullptr;
    void sound(Sound s) { if (onSound && soundOn && !recorder_.on) onSound(s); }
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
    int appCount() const;
    uint32_t timerRemaining(bool pomodoro = false) const { return pomodoro ? pomodoro_.remaining : timer_.remaining; }
    bool eyesOnly = false;
    /// The pet can connect agents itself. Not when the desktop app opened it.
    bool agentSetup = true;
    // The maze, only on the board. While leaning() is true, the host tells it where gravity
    // points, and it keeps `maze.saved` when onSetting says "maze".
    MazeGame maze;
    bool leaning() const { return (playing() && maze.moment() == MazeGame::Moment::Play) || flying(); }
    void lean(float x, float y, float z) { flying() ? orbit.lean(x, y, z) : maze.lean(x, y, z); }
    // ORBIT, only on the board. The host keeps `orbit.saved` when onSetting says "orbit".
    // Action::Back pauses it.
    Orbit orbit;
    bool flying() const { return inOrbit() && orbit.running(); }
    // The hot potato, only on the board. While a round lasts nothing else gets the screen:
    // no touches, and messages wait (Robot::handle). Action::Back leaves it.
    Potato potato;
    bool hot() const { return potato.running(); }
    // Shaken on his face, he gets dizzy. While shakable() is true, the host tells it once per
    // frame what the motion sensor measures, in thousandths of gravity, on any axes.
    bool shakable() const;
    void shake(float x, float y, float z);
    int restSize = 140, restOpacity = 100;
    // The board's battery, in percent: -1 without one. Plugging it in shows how it charges,
    // and running low, a warning.
    struct Battery {
        int level = -1;
        bool plugged = false, charging = false;
        bool operator==(const Battery &) const = default;
    };
    const Battery &battery() const { return battery_; }
    void setBattery(Battery battery);
    // Seconds without use until the screen may go off; 0 is never. Any touch, a question or
    // a game counts as use, and so does what the host tells with use().
    int napOnBattery = 30, napOnCable = 300;
    bool menuList = false; // the menu as a list with names, not in the pet
    void use() {
        used_ = activity_ = now_;
        napNow_ = false;
    }
    // Rest now, until something counts as use.
    void sleepNow() { napNow_ = true; }
    bool resting(uint32_t now) const;
    // While the screen is off the host calls tick() instead of update(), then wake().
    void tick(uint32_t now) { now_ = now; tickLocal(now); }
    void wake();
    // The meeting recorder, only on the board. The host records, keeps the files and says how
    // it goes; onRecord asks it to start or to end. Meanwhile the screen goes off after a few
    // seconds and nothing sounds, but a question or a reminder still shows.
    struct Recorder {
        enum class End { None, Saved, Full, Battery, Failed };
        bool on = false;
        int room = -1;   // seconds that still fit; -1: there is nowhere to keep them
        int waiting = 0; // recordings that the computer does not have yet
        End end = End::None; // why the last one ended
        int sent = -1;   // % of the one that is going to the computer; -1: none is
        bool operator==(const Recorder &) const = default;
    };
    const Recorder &recorder() const { return recorder_; }
    void setRecorder(const Recorder &now);
    void showRecorder();
    // How loud it is now, 0..1, while he records.
    void hear(float level);
    float loudness() const { return level_; }
    // While they talk to him: how much he attends, 0..1, and their voice, without its jumps.
    float attentive() const { return listening_ * listening_ * (3 - 2 * listening_); }
    float voice() const { return voice_; }
    void (*onRecord)(bool on) = nullptr;
    static constexpr int recordingNap = 5, questionNap = 30, leastRoom = 60, lowRoom = 600; // seconds
    bool plugged() const { return battery_.level < 0 || battery_.plugged; }
    bool counting() const { return timer_.running || pomodoro_.running; }
    // Fredo owns the screen, speaker and network (the board): Settings has a
    // section for each. Elsewhere they belong to the computer.
    bool device = false;
    bool soundOn = true;
    int volume = 70, brightness = 100; // 10 to 100
    // The resting color (character.hpp). Emotions with a color of their own keep it.
    int color = 0;
    static int colors();
    enum class Wifi { Off, Connecting, Connected, Setup };
    // In Setup, `name` is Fredo's own network and `key` its password.
    void setWifi(Wifi state, const char *name = "", const char *key = "");
    void openWifi();
    // The computer with the hub. Pairing: `text` is the code to type there;
    // otherwise, the computer's name. onHub: open or drop a pairing.
    enum class Hub { Unpaired, Pairing, Connecting, Connected };
    void setHub(Hub state, const char *text = "");
    // Who can answer what the person says, each with its model (empty until it is known), and
    // the id of who does. The hub's list: empty without one.
    struct Assistant { std::string id, name, model; };
    void setAssistants(std::vector<Assistant> all, const std::string &selected);
    /** The models that can drive the computer, and the one that does. */
    void setHands(std::vector<Assistant> all, const std::string &selected);
    // In the middle of getting connected: the screen shows the steps, or the pairing code.
    bool connecting() const { return wifi_ == Wifi::Setup || hub_ == Hub::Pairing; }
    void (*onHub)(bool pairing) = nullptr;
    // true starts the setup; false leaves it.
    void (*onWifi)(bool setup) = nullptr;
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
    enum Builtin { Calendar, Clock, Timer, Settings, Pomodoro, Labyrinth, HotPotato, Spaceship, Guests, Meeting };
    int builtin() const { return selected_ - (menuCount() - appCount()); }
    Aloud aloud_ = Aloud::No;
    float level_ = 0;
    float listening_ = 0, voice_ = 0, phrase_ = 0; // how much he attends; their voice now, and over the last second
    bool aloudPressed_ = false;
    float aloudShown_ = 0; // his button, as it comes and goes
    bool aloudButton() const { return aloud_ != Aloud::No && robot_ && answering() && !robotReading(); }
    bool robotReading() const;
    bool playing() const { return screen_ == Screen::App && !view_ && builtin() == Labyrinth && maze.running(); }
    bool inOrbit() const { return screen_ == Screen::App && !view_ && builtin() == Spaceship; }
    void fly(uint32_t now);
    void pauseOrbit();
    void paintOrbit(Raster &r, float shown);
    Recorder recorder_;
    Recorder::End recordEnd_ = Recorder::End::None; // told once, until the app is opened again
    uint32_t recordingSince_ = 0;
    int recorded_ = -1; // seconds of it that the screen shows
    Pulse pulse_;
    uint32_t pulsedAt_ = 0;
    void paintPulse(Raster &r, uint32_t back, float alpha) const;
    void tickRecorder(uint32_t now);
    std::string recordedTime() const;
    bool recordingElsewhere() const { return recorder_.on && !(view_ == &local_ && builtin() == Meeting); }
    void showMaze();
    void showPotato();
    void warm(uint32_t now);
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
    void addMinutes(int minutes);
    void holdMinutes();
    int holding_ = 0; // the side of the timer that a finger holds
    uint32_t heldAt_ = 0;
    int localPage_ = -1; // the tool on the screen, and when it came
    uint32_t localAt_ = 0;
    int phase_ = 0; // even phases focus, odd phases rest
    bool refresh_ = false;
    enum class Section { Main, Character, Screen, Menu, Sound, Assistants, Hands, Network, SleepBattery, SleepCable, Color, Wifi, Computer };
    Section section_ = Section::Main, listed_ = Section::Main; // the second is the one on the screen
    float mainAt_ = 0; // where they left the list of Settings
    Battery battery_;
    // Over the face or the menu: what the battery says, or the panel that a swipe down the
    // face opens, with what is changed the most.
    enum class Over { Charging, Low, Quick };
    Over over_ = Over::Charging;
    View power_;
    bool requick_ = false, napNow_ = false;
    void showQuick();
    void loadQuick();
    bool showing(Over over) const { return view_ == &power_ && over_ == over; }
    Screen powerFrom_ = Screen::Face;
    bool plugged_ = false, low_ = false; // waiting to be shown
    int warned_ = 0;
    uint32_t powerUntil_ = 0; // 0: until it is read
    void showPower(bool low);
    void showOver();
    void closePower();
    uint32_t used_ = 0;
    Wifi wifi_ = Wifi::Off;
    bool setup_ = false; // a setup is under way: greet the new network
    std::string wifiName_, wifiKey_;
    Hub hub_ = Hub::Unpaired;
    std::string hubText_;
    std::vector<Assistant> assistants_;
    std::string assistant_;
    std::vector<Assistant> hands_;
    std::string hand_;
    lv_obj_t *canvas_ = nullptr;
    Box faceBox_{0, 0, size, size}; // where this frame's face shows
#ifdef FREDO_FLOATING
    Pixel *buffer_ = nullptr;
#else
    Box painted_{0, 0, size, size}; // what the last frame left on the screen
    Box area_{0, 0, size, size};    // what this frame changes
    Pixel backdrop_ = 0; // behind an open app, as the board has it
    bool odd_ = false;
#endif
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
    bool throughMenu_ = true; // from an app straight to the face, the menu does not show on the way
    float morph_ = 0, orbit_ = 0, offset_ = 0, target_ = 0, speed_ = 0, pull_ = 0;
    // An app of the menu is open, not a message nor something an agent shows.
    bool inApp() const;
    bool edge_ = false; // the finger landed on the bottom rim, where a swipe changes the app
    // The rim's handle: how far it follows the finger, in radians, and how lit it is.
    float rimAim_ = 0, rim_ = 0, rimLit_ = 0;
    // Swiping up from the rim lifts a picture of the app, that shrinks under the finger
    // and flies into its icon, or drops back.
    enum class Card { None, Held, Dropping, Flying } card_ = Card::None;
    bool snapping_ = false;
    float lift_ = 0, liftAim_ = 0, sway_ = 0, swayAim_ = 0, fly_ = 0;
    struct Place { float x, y, scale, opacity; } cardPose_{};
    void takePicture();
    void liftCard();
    void moveCard(float dt);
    void drawCard(Raster &r) const;
    // From one task to the next, the whole screen with the finger. `dir`: 1 to the next, 0 none.
    // What the robot holds is already the one that comes; `from`: whether it was on its page.
    struct Slide { int dir = 0; bool held = false, page = false; float x = 0, aim = 0; } slide_;
    bool withoutDots_ = false; // in those pictures: the dots stay where they are
    bool pictured_ = false; // the screen as it was when the finger came down
    bool sliding() const { return slide_.dir && !snapping_; }
    void takeSlide(bool arrives);
    bool beginSlide(int dir);
    void moveSlide(float dt);
    void endSlide();
    void drawSlide(Raster &r) const;
    int tone() const; // the color of his head now
    float downX_ = 0, downY_ = 0, lastY_ = 0, startOffset_ = 0;
    bool down_ = false, dragging_ = false, sleeping_ = false, dirty_ = true;
    // Tickles: strokes over the face, each one back against the last.
    void rub(float x, float y);
    float rubX_ = 0, rubY_ = 0, strokeX_ = 0, strokeY_ = 0;
    int strokes_ = 0;
    uint32_t strokeAt_ = 0, laughedAt_ = 0;
    bool tickled_ = false;
    // A shake: strong pulls, each one back against the last. `still_` is gravity.
    float still_[3] = {}, tug_[3] = {};
    int pulls_ = 0;
    uint32_t pullAt_ = 0, shookAt_ = 0, dizzyAt_ = 0;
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
    void begin(uint32_t now);
    void draw(bool staticContent);
    void paint(Raster &r, bool staticContent);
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
    void applyListening(float dt);
    float restingBlink() const;
    float thinkingBlink() const;
    void drawGears(Raster &r) const;
    // A line of text, by its middle.
    void write(Raster &r, const char *text, float x, float y, uint32_t color, bool large = false) const;
    float gearsIn() const;
    bool showingSky() const;
    int menuFocus() const;
    void revealSelection();
    void selectShown();
    int lastFocus_ = -1;
    bool released_ = false; // the menu was scrolled: no app is marked
    uint32_t focusChanged_ = 0;
    uint32_t accent_ = 0, previousAccent_ = 0, accentChanged_ = 0;
    bool settled_ = false;
};
} // namespace fredo
