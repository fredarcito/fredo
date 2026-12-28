#pragma once
#include "map.hpp"
#include "ui.hpp"
#include "view.hpp"
#include <cstdint>
#include <ctime>
#include <string>
#include <vector>

namespace fredo {
// Protocol v1 state machine. All methods run on the LVGL thread.
class Robot {
  public:
    using Sender = void (*)(const std::string &);
    Robot(Ui &ui, Sender send);
    ~Robot();
    Robot(const Robot &) = delete;
    bool handle(const std::string &json, uint32_t now);
    void update(uint32_t now);
    void mailbox();
    // Local setup controls live in their own view, separate from incoming messages.
    static bool onboarding(View &view, const std::string &claude, const std::string &codex, bool result);
    size_t unread() const { return inbox.size(); }
    size_t saved() const { return modules.size(); }
    const std::string &screenType() const { return mode; }
    bool receivedScreen() const { return screenCommand; }
    bool reading() const { return !opened.empty(); }
    bool inModule() const { return mode == "module"; }
    // The pet shows the mailbox badge outside its resting head (Robot::decorate).
    bool badgeOutside() const;
    const std::string &state() const { return status; }
    // The person holds the button to talk: back to his face, listening, until they let go.
    void listen(bool on);
    bool listening() const { return hearing || dictation == Dictation::Open || status == "listening"; }
    // They asked something by voice a moment ago, and the answer is on its way.
    bool expecting(uint32_t now) const;
    // They tapped "Hablarle" on a task: the host opens the microphone while it is Open, and
    // takes the end of it, with what to tell the computer. finish() ends it from outside.
    enum class Dictation { None, Open, Send, Cancel };
    bool dictating() const { return dictation == Dictation::Open; }
    Dictation dictated(std::string &message);
    void finish(bool send);
    // Reminders. The board keeps the next ones and rings by itself, also without the computer;
    // what the person answers meanwhile is told when it comes back. keep() gets all of it as
    // text each time it changes, and remember() takes it back when he starts.
    void (*keep)(const std::string &) = nullptr;
    void remember(const std::string &json);
    // Back to what was there, if they were reading the mailbox.
    void leaveMail() { if (reading()) closeMail(); }
    bool ringing() const { return !ring.empty(); }
    void postpone();
    bool openModule(int index);
    // The apps live on the board too: keepApps() gets all of them as text each time they
    // change, and rememberApps() takes them back when he starts, with or without the computer.
    void (*keepApps)(const std::string &) = nullptr;
    void rememberApps(const std::string &json);
    // An app whose data is public (live.hpp) is on the screen and wants the newest. The host
    // brings the view and hands it to fresh(), empty if it could not.
    void (*fetch)(const std::string &id, const std::string &source) = nullptr;
    void fresh(const std::string &id, const std::string &view);
    static constexpr int stale = 1200; // seconds: then it says how old it is
    std::time_t (*wall)() = [] { return std::time(nullptr); };
    static constexpr uint32_t ringMs = 60000;
    static constexpr int snoozeSeconds = 600, mostRings = 3;
    // A tap on a button of a view (mode "view"): the host may act on it, such as
    // the Mac pet's "Responder" on an agent's answer. Index is the button's.
    using Tap = void (*)(const char *key, int index, void *context);
    Tap onViewTap = nullptr;
    void *tapContext = nullptr;

  private:
    friend class Ui;
    using S = std::string;
    // `fixed`: the mood it was saved with, if any. `made`: when its view was, or 0.
    struct Module { S id, icon, initials, view, mood, fixed, source; bool alone = false; int64_t made = 0; S name = {}; };
    S note; // the one that is open in the notes app
    void openNote(const S &key);
    // The routines app: the open one, and what was done to them here that the computer may not know.
    S routine;
    struct Order { S act, id; };
    std::vector<Order> orders;
    bool showRoutine();
    void tapRoutine(const S &key, int index);
    static bool alter(Module &app, const Order &order);
    Module *routines(std::vector<Module> &all);
    void syncOrders(std::vector<Module> &all);
    void reopenModule();
    static Module moduleFrom(const S &json);
    // Notes deleted here that the computer may still have.
    std::vector<S> forgotten;
    bool linked = false, resend = true, asking = false;
    uint32_t askAt = 0, agedAt = 0;
    size_t keptApps = 0; // a mark of the last text: the board has no room for another copy
    void storeApps();
    void hideForgotten(std::vector<Module> &all, bool synced);
    void keepFresh(uint32_t now);
    void showAge();
    struct Item { S id, source, title, detail, label; bool ask, priority; std::vector<S> options; bool own = false; S action = {}; };
    // `due` in seconds since 1970. Quiet: it rang enough, and only waits in the mailbox.
    struct Reminder { S id, source, title; std::vector<S> options; int64_t due = 0; int rings = 0; bool quiet = false; };
    // Answered here, and the computer has not said that it knows. `due` 0: read.
    // Missed: nobody did, it only comes back later.
    struct Settled { S id; int64_t due; bool missed = false; };
    std::vector<Reminder> reminders;
    std::vector<Settled> settled;
    S ring, before, kept; // the one that rings; the item it covered; the last text for keep()
    uint32_t ringSince = 0, ringAt = 0;
    int64_t time() const; // 0: he does not know it yet
    Reminder *reminder(const S &id);
    void store();
    void tell(const Settled &one);
    void settle(S id, int64_t due, bool missed = false);
    void dropOwn();
    void alarms(uint32_t now);
    Ui &ui;
    Sender send;
    View content, mail;
    View *under = nullptr;
    Ui::Screen origin = Ui::Screen::Face;
    std::vector<Module> modules;
    std::vector<Item> inbox;
    std::vector<S> rows;
    std::vector<S> held; // what came during a round of hot potato
    S opened, module, status, mode, caption, back, mood;
    int listPage = 0;
    S full, fullId; // the open item's whole text, for "Ver más"
    S detail;       // the shown ring, list or timer's whole text, for "Ver más"
    uint32_t start = 0, duration = 0, lastSecond = 0, reaction = 0, reactionMs = 0;
    S badge;
    float badgeX = 0, badgeY = 0;
    bool badgeSmall = false;
    uint32_t remindAt = 0;
    int reminded = 0;
    void schedule(uint32_t now);
    float progress = -1;
    float updating = -1; // his own new version on its way: 0..1, the rim of the screen
    // The answer to what they said is on its way: what he heard or what the agent does.
    bool working = false;
    uint32_t workingSince = 0;
    // One line of it; or all that fits in two, while there is no time to tell.
    S doing, upper, lower, place;
    bool quoted = false;
    static constexpr uint32_t patienceMs = 10000, longMs = 30000;
    void drawWorking(Raster &r) const;
    // Another agent thinks, and says what about (status): who, what it does now, since when
    // and since when there are no news. Short waits show only the gears.
    // `own`: they asked it by voice, with these words. The one on the screen, by its id.
    struct Task { S id, title, who, model, where, doing, asked, last, said; bool own = false, done = false; uint32_t since = 0, news = 0; };
    std::vector<Task> tasks;
    S taskShown, taskPage;
    // Each has its own color, which stays while it does: 0, the one that they chose for him.
    std::vector<std::pair<S, int>> toneOf;
    int offsetOf(const S &id) const { for (auto &t : toneOf) if (t.first==id) return t.second; return 0; }
    int taskTone(int color) const;
    bool slides() const;
    bool onTask() const { return mode=="task" || mode=="new" || mode=="whom"; }
    std::vector<const Task *> longTasks() const;
    const Task *shownTask() const;
    bool turnTask(int dir);
    void showTask(bool again = false);
    // After the last one, "Nueva tarea": who does it, of all the models there are, and to talk.
    // `effort`: how much it thinks if they do not say, if known; `efforts`: a bit for each one it takes.
    struct Choice { S id, who, name; bool current = false; int effort = -1; unsigned efforts = 31; };
    std::vector<Choice> choices;
    S taskTo; // empty: who answers always
    int taskEffort = -1; // as usual
    bool onEfforts = false;
    void showEfforts();
    bool startsNew = false, fromPage = false;
    bool canStart() const;
    int stops() const { return std::max(1,int(longTasks().size()))+canStart(); }
    int stop() const;
    const Choice *chosen() const;
    void showNew(bool atOnce = false);
    void showChoices(const S &who = "");
    S whomOf; // whose models the list shows; empty: the agents
    const Choice *chosenNow() const;
    static S whose(const Choice &one);
    void dictate(const S &who, const S &task);
    bool taskNamed = false;
    uint32_t taskMade = 0;
    void taskButton(const S &key, int index);
    // The map of an answer: over its view, until they go up to its steps.
    Map map;
    S mapTitle, mapSubtitle, mapSteps, mapView;
    bool onMap() const { return map.shown() && mode=="view" && mapView.empty(); }
    bool turnMap(bool steps);
    void drawMap(Raster &r, float shown) const;
    Dictation dictation = Dictation::None;
    S dictateTo, laterInbox;
    bool lapsed = false; // what they asked takes long: it is one of the tasks now
    static constexpr uint32_t taskMs = 5000, taskTimeMs = 60000, taskQuietMs = 120000;
    S taskLines[3], taskDrawn; // what is on the screen, worked out in the dry run
    int pageDots = 0, taskDots = 0, taskDot = 0;
    void drawTask(Raster &r, bool shown);
    void drawVoice(Raster &r) const;
    void drawRing(Raster &r);
    static constexpr int ringSteps = 72;
    struct { float x, y; } ring_[2][ringSteps];
    void drawDots(Raster &r, int at) const;
    void drawSlideDots(Raster &r, int from) const;
    // The same, for what is asked for in every frame: it only measures a new text.
    struct Fitted { S all, kept; };
    static const S &fit(Fitted &last, const S &all, float most);
    Fitted fitted[3];
    static S fit(const S &all, float most, const S &close = "…");
    bool waiting = false, screenCommand = false, hearing = false;
    void home();
    bool display(const S &json, const S &emotion = "");
    void showList();
    void clock(uint32_t now);
    void showMail();
    void present(const S &page, int i, bool cut);
    S hour(const Item &item);
    void closeMail();
    int current() const;
    bool action(Ui::Action a);
    bool tap(float x, float y);
    void changed(const char *key, int index);
    void decorate(Raster &r);
};
}
