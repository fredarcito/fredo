#include "sample_map.hpp"
#include <fstream>
#include <iterator>
#include "pet.hpp"
#include "live.hpp"
#include "robot.hpp"
#include "hub.hpp"
#include "raster.hpp"
#include "view.hpp"
#include "gallery.hpp"
#include <array>
#include <utility>
#include <cmath>
#ifndef FREDO_FLOATING
#include <SDL.h>
#endif
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <vector>
#include <numeric>
#include <string>
#include <optional>

using fredo::Ui;
using Action = Ui::Action;
using Screen = Ui::Screen;
using Clock = std::chrono::steady_clock;
constexpr int size = Ui::size, pad = 30, windowSize = size + 2 * pad;
static Ui ui;
alignas(64) static Ui::Pixel panel[Ui::pixels], stripe[size * 32];
#ifdef FREDO_FLOATING
alignas(64) static Ui::Pixel canvas[Ui::pixels];
#endif
static uint32_t ticks;
static int flushes;
static uint64_t flushedPixels;
static void flush(lv_display_t *display, const lv_area_t *area, uint8_t *src) {
    const auto width = area->x2 - area->x1 + 1;
    for (int y = area->y1; y <= area->y2; y++) {
        std::memcpy(panel + size * y + area->x1, src, width * sizeof(Ui::Pixel));
        src += width * sizeof(Ui::Pixel);
    }
    ++flushes;
    flushedPixels += width * (area->y2 - area->y1 + 1);
    lv_display_flush_ready(display);
}
static void init() {
    lv_init();
    lv_tick_set_cb([]() { return ticks; });
    auto display = lv_display_create(size, size);
    lv_display_set_color_format(display, Ui::format);
    lv_display_set_buffers(display, stripe, nullptr, sizeof stripe, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display, flush);
    lv_obj_remove_flag(lv_screen_active(), LV_OBJ_FLAG_SCROLLABLE);
#ifdef FREDO_FLOATING
    ui.mount(lv_screen_active(), canvas, 0);
#else
    ui.mount(lv_screen_active(), 0);
#endif
    lv_refr_now(display);
}
static bool render(uint32_t ms) {
    ticks = ms;
    if (!ui.update(ticks))
        return false;
    lv_refr_now(nullptr);
    return true;
}
static void check(bool ok, const char *what) {
    if (!ok) {
#ifdef FREDO_FLOATING
        std::fprintf(stderr, "FAIL %s\n", what);
#else
        std::fprintf(stderr, "FAIL %s: %s\n", what, SDL_GetError());
#endif
        std::exit(1);
    }
}
// What Fredo said since the last call, one letter per sound.
static std::string heard;
static std::string takeHeard() { return std::exchange(heard, {}); }
static void listen() {
    ui.onSound = [](fredo::Sound sound) { heard += "WTHUDSQAYLtkBRlhdn"[int(sound)]; };
}
// Lines and arcs paint each pixel once. They have to look like the row of dots they stand for.
static void testStrokes() {
    using namespace fredo;
    constexpr int N = Ui::size;
    std::vector<Ui::Pixel> got(N * N);
    std::vector<float> rest(N * N);
    auto matches = [&](auto draw, auto dot, float length, float radius) {
        std::fill(got.begin(), got.end(), Ui::Pixel(0));
        std::fill(rest.begin(), rest.end(), 1.f);
        for (int top = 0; top < N; top += 16) {
            Raster r{got.data()};
            r.clip = {0, top, N, std::min(N, top + 16)};
            draw(r);
        }
        const int count = 1 + int(length * k);
        const float r = radius * k, outer = r + .65f;
        for (int n = 0; n <= count; ++n) {
            const Point at = dot(float(n) / count);
            for (int j = std::max(0, int(at.y * k - outer)); j < N && j <= at.y * k + outer; ++j)
                for (int i = std::max(0, int(at.x * k - outer)); i < N && i <= at.x * k + outer; ++i)
                    rest[j * N + i] *= 1 - sat(.5f + (r * r - std::pow(i - at.x * k, 2.f) - std::pow(j - at.y * k, 2.f)) / (2.6f * r));
        }
        for (int i = 0; i < N * N; ++i)
            if (std::abs(((unpack(got[i]) >> 8) & 255) / 252.f - 1 + rest[i]) > .15f)
                return false;
        return true;
    };
    for (const auto [x, y, a, b, radius] : {std::array{60.f, 200.f, 340.f, 200.f, 2.f}, {100, 80, 100, 300, 7}, {90, 300, 310, 120, 1.6f},
                                            {200, 100, 230, 330, 1.6f}, {150, 150, 153, 151, 3}, {200, 200, 200, 200, 4}})
        check(matches([&](Raster &r) { r.line(x, y, a, b, radius, 0xffffff); },
                      [&](float t) { return Point{lerp(x, a, t), lerp(y, b, t)}; }, std::max(std::abs(a - x), std::abs(b - y)), radius), "a line is its dots");
    // A whole ring, one about to close, half a dial, a short piece and one across the left side.
    for (const auto [start, span] : {std::pair{-pi / 2, 2 * pi}, {-pi / 2, 6.2f}, {.78f * pi, 1.44f * pi}, {1.2f, .06f}, {2.8f, .9f}})
        check(matches([&](Raster &r) { r.arc(202, 190, 36, start, start + span, 2, 0xffffff); },
                      [&](float t) { return Point{202 + 36 * std::cos(start + span * t), 190 + 36 * std::sin(start + span * t)}; }, span * 36, 2), "an arc is its dots");
}
static void testVoice() {
    for (int s = 0; s < fredo::Voice::sounds; ++s) {
        std::vector<int16_t> takes[2];
        for (int take = 0; take < 40; ++take) {
            static fredo::Voice voice;
            voice.start(fredo::Sound(s), take);
            std::vector<int16_t> all;
            int16_t piece[97];
            for (int n; (n = voice.render(piece, 97)) > 0;) all.insert(all.end(), piece, piece + n);
            const auto [low, high] = std::minmax_element(all.begin(), all.end());
            const int peak = std::max(-int(*low), int(*high));
            check(peak > 10000 && peak < 32700, "sound level without clipping");
            const int longest = fredo::Sound(s) == fredo::Sound::Yawn ? 3400 : 2300; // a yawn fills its clip
            check(all.size() > fredo::Voice::rate / 6 && all.size() < size_t(fredo::Voice::rate / 1000 * longest), "sound length");
            check(std::abs(all.front()) < 400 && std::abs(all.back()) < 400, "sound starts and ends without a click");
            if (take < 2) takes[take] = all;
        }
        check(takes[0] != takes[1], "a sound is never twice the same");
    }
}
// Reminders: the board rings by itself, and what they answer reaches the computer later.
static std::time_t wallNow;
// The notes app: a tap reads one, and from there it can be deleted.
template <class Snapshot> static void testNotes(Snapshot snapshot) {
    static std::vector<std::string> sent;
    sent.clear();
    fredo::Robot robot(ui, [](const std::string &message) { sent.push_back(message); });
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(700);
    };
    const std::string row = R"({"type":"row","props":{"rail":true,"press":true,)";
    const std::string app = R"({"type":"modules","modules":[{"id":"fredo-notas","name":"Notas","icon":"notebook-pen","view":{"root":"root","elements":{"root":{"type":"center","props":{},"children":["list"]},"list":{"type":"list","props":{"scrollable":true},"children":["a","b","c","d"]},"a":)" +
        row + R"("time":"20:00","title":"Comprar pan","detail":"Comprar pan","subtitle":"jue, 24 dic"}},"b":)" +
        row + R"("time":"15:00","title":"Llamar a Ana","detail":"Llamar a Ana por el regalo de su hermana y los pasajes","subtitle":"vie, 25 dic"}},"c":)" +
        row + R"("icon":"pencil-line","tone":"warm","title":"La clave del portón es verde","detail":"La clave del portón es verde","subtitle":"Nota"}},"d":)" +
        row + R"("icon":"pencil-line","tone":"warm","title":"Leche","detail":"Leche","subtitle":"Nota"}}}}}]})";
    check(robot.handle(app, ticks) && robot.openModule(0), "notes app");
    run(700);
    snapshot("notes");
    tap(230, 217);
    snapshot("notes-open");
    tap(136, 292);
    check(sent.empty(), "back deletes nothing");
    tap(230, 217);
    tap(268, 292);
    check(sent == std::vector<std::string>{R"({"type":"forget","id":"b"})"}, "deleted");
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(700);
}
template <class Snapshot> static void testAlarm(Snapshot snapshot) {
    static std::vector<std::string> sent;
    static std::string saved;
    sent.clear();
    saved.clear();
    wallNow = 1798200000;
    std::optional<fredo::Robot> robot;
    auto boot = [&] {
        robot.reset();
        robot.emplace(ui, [](const std::string &message) { sent.push_back(message); });
        robot->wall = [] { return wallNow; };
        robot->keep = [](const std::string &text) { saved = text; };
        robot->remember(saved);
    };
    boot();
    listen();
    takeHeard();
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot->update(ticks);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x) {
        run(300);
        ui.pointerDown(int(x * fredo::k), int(272 * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(272 * fredo::k));
        run(34);
    };
    auto list = [&](const char *id, long long due) {
        return std::string(R"({"type":"reminders","items":[{"id":")") + id + R"(","source":"Recordatorio","title":"Llamar a Ana","options":["Posponer","Leído"],"due":)" + std::to_string(due) + "}]}";
    };
    const std::string none = R"({"type":"reminders","items":[]})", empty = R"({"type":"inbox","items":[]})";
    const long long due = wallNow + 100;
    check(robot->handle(list("r1", due), ticks), "reminders");
    robot->handle(R"({"type":"offline"})", ticks);
    boot(); // turned off and on, with no computer in sight
    run(1000);
    check(!robot->reading() && takeHeard().empty(), "not yet");
    wallNow = due;
    run(400);
    snapshot("alarm");
    check(robot->ringing() && robot->reading() && takeHeard() == "R", "it rings without the computer");
    run(10000);
    check(takeHeard().size() >= 4 && !ui.resting(ticks), "again and again, with the screen on");
    robot->handle(R"({"type":"clear"})", ticks);
    run(100);
    check(robot->ringing() && robot->reading(), "an agent cannot take it away");
    ui.napOnBattery = ui.napOnCable = 30;
    run(50000);
    check(!robot->ringing() && !robot->reading() && robot->unread() == 0, "after a minute it puts itself off");
    check(!sent.empty() && sent.back().find(R"("missed":true)") != std::string::npos, "the computer hears that nobody came");
    check(saved.find(R"("missed":true)") != std::string::npos, "also after a restart");
    takeHeard();
    for (int again = 2; again <= 3; ++again) {
        wallNow += 599;
        run(100);
        check(!robot->ringing(), "not before ten minutes");
        ++wallNow;
        run(100);
        check(robot->ringing(), "and it comes back");
        run(61000);
    }
    check(!robot->ringing() && robot->unread() == 1, "the third time it stays, in silence");
    takeHeard();
    run(5000);
    check(takeHeard().empty(), "in silence");
    // Read, still without the computer: it hears of it when it comes back with its old list.
    sent.clear();
    tap(268);
    check(!robot->reading() && robot->unread() == 0, "read");
    boot();
    sent.clear();
    robot->handle(list("r1", due), ticks);
    robot->handle(R"({"type":"inbox","items":[{"id":"r1","kind":"ask","title":"Llamar a Ana","source":"Recordatorio","options":["Posponer","Leído"]}]})", ticks);
    run(100);
    check(!robot->ringing() && robot->unread() == 0, "what was read does not ring again");
    check(sent == std::vector<std::string>{R"({"type":"reminder","id":"r1","due":null})"}, "the computer hears of it");
    robot->handle(none, ticks);
    robot->handle(empty, ticks);
    check(saved == R"({"items":[],"done":[]})", "and then it is forgotten");
    // With the computer: its question and the board's are one, and an agent's waits below.
    robot->handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    robot->handle(list("r2", wallNow), ticks);
    run(100);
    check(robot->ringing() && robot->unread() == 2, "it comes before a question");
    robot->handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    run(100);
    check(robot->ringing() && robot->unread() == 2, "a mailbox without it does not stop it");
    robot->handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"},{"id":"r2","kind":"ask","title":"Llamar a Ana","source":"Recordatorio","options":["Posponer","Leído"]}]})", ticks);
    run(100);
    check(robot->ringing() && robot->unread() == 2, "nor does it come twice");
    sent.clear();
    robot->postpone(); // the small button
    check(sent == std::vector<std::string>{R"({"type":"reminder","id":"r2","due":)" + std::to_string(wallNow + 600) + "}"}, "put off");
    check(!robot->ringing() && robot->reading() && robot->unread() == 1, "back to the question");
    robot->handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    robot->handle(list("r2", wallNow + 600), ticks);
    check(saved.find(R"("done":[]})") != std::string::npos, "both agree");
    robot->handle(empty, ticks);
    wallNow += 600;
    run(100);
    check(robot->ringing(), "the put off one rings");
    // Deleted by voice, or read on the computer.
    robot->handle(none, ticks);
    run(100);
    check(!robot->ringing() && !robot->reading() && robot->unread() == 0, "and stops if it is gone");
    // Without a clock only the computer knows when.
    wallNow = 100;
    robot->handle(list("r3", 1798300000), ticks);
    run(100);
    check(!robot->ringing(), "no clock, no alarm");
    robot->handle(R"({"type":"inbox","items":[{"id":"r3","kind":"ask","title":"Llamar a Ana","source":"Recordatorio","options":["Posponer","Leído"]}]})", ticks);
    run(100);
    check(robot->ringing(), "the computer rings it");
    sent.clear();
    robot->postpone();
    check(!robot->ringing() && sent == std::vector<std::string>{R"({"type":"answer","id":"r3","approved":true,"choice":0})"}, "and the computer puts it off");
    robot->handle(none, ticks);
    robot->handle(empty, ticks);
    run(600);
    ui.napOnCable = 300;
    ui.onSound = nullptr;
}
// Capture the actual idle schedule, skipping only the quiet gaps between gestures.
template<class Snapshot>
static void testMicro(Snapshot snapshot) {
    const uint32_t start = ticks;
    unsigned seen = 0;
    while (ticks - start < Ui::sleepAfterMs() && seen != 7) {
        render(ticks + 68);
        const auto kind = ui.microGesture();
        if (kind == Ui::Micro::None) continue;
        const unsigned bit = 1u << (unsigned(kind) - 1);
        for (int frame = 0; frame < 34; ++frame) {
            check(!ui.asleep() && !ui.expression(), "micro gesture leaves neutral intact");
            if (!(seen & bit))
                snapshot(("micro-" + std::to_string(int(kind)) + "-" + std::to_string(100+frame)).c_str());
            render(ticks + 34);
        }
        check(ui.microGesture() == Ui::Micro::None, "micro gesture settles");
        seen |= bit;
    }
    check(seen == 7, "glance, brow and tilt during idle");
}
#ifndef FREDO_FLOATING
// Composite the desktop bezel separately so a partial flush never blends
// the previous frame's edge into the next one. The RGB565 panel stays intact.
static const uint16_t *glass() {
    static uint16_t output[Ui::pixels];
    constexpr float radius = size * .5f;
    constexpr uint16_t bezel = 0x1083;
    for (int y = 0; y < size; ++y) {
        const float dy = y + .5f - radius;
        const float chord = std::sqrt(radius * radius - dy * dy);
        const int pad = int(radius - chord + .5f);
        const int outside = std::max(0, int(radius - std::sqrt((radius + 1) * (radius + 1) - dy * dy)));
        const int inside =
            int(std::ceil(radius - std::sqrt(std::max(0.f, (radius - 1) * (radius - 1) - dy * dy))));
        const auto *src = panel + y * size;
        auto *dst = output + y * size;
        std::fill_n(dst, outside, bezel);
        std::fill_n(dst + size - outside, outside, bezel);
        std::copy(src + inside, src + size - inside, dst + inside);
        for (int x = outside; x < inside; ++x) {
            const float dx = x + .5f - radius;
            const float coverage = .5f + (chord * chord - dx * dx) / (2 * radius);
            const int sample = std::max(x, pad);
            auto edge = [&](uint16_t c) {
                return fredo::pack(fredo::mix(fredo::unpack(bezel), fredo::unpack(c), coverage));
            };
            dst[x] = edge(src[sample]);
            dst[size - x - 1] = edge(src[size - sample - 1]);
        }
    }
    return output;
}
static void dump(const std::string &name) {
    FILE *f = std::fopen((name + ".ppm").c_str(), "wb");
    check(f, "PPM output");
    std::fprintf(f, "P6\n%d %d\n255\n", size, size);
    const auto *screen = glass();
    for (int i = 0; i < Ui::pixels; ++i) {
        const auto c = screen[i];
        std::fputc((c >> 11) * 255 / 31, f);
        std::fputc(((c >> 5) & 63) * 255 / 63, f);
        std::fputc((c & 31) * 255 / 31, f);
    }
    std::fclose(f);
}
static fredo::View live;
static void showPage(int i) {
    live.pages = int(std::size(gallery));
    live.page = (i + live.pages) % live.pages;
    live.navigation = 0;
    check(live.load(gallery[live.page], ticks), "gallery JSON");
    ui.showView(live);
}
static std::string replies;
// The person talks to him while they hold the button.
// He reads an answer aloud: his button pauses him, and only his button.
template <class Snapshot> static void testAloud(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &) {});
    auto run = [&](uint32_t ms, Ui::Aloud voice) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            ui.aloud(voice);
            render(ticks + 17);
        }
    };
    auto at = [](float x, float y) { return fredo::unpack(panel[int(y * fredo::k) * size + int(x * fredo::k)]); };
    auto tap = [](float x, float y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
    };
    std::string text;
    for (int i = 0; i < 9; ++i) text += "Tienes 3 tareas para hoy, y la reunión con Ana es a las 15:30. ";
    check(robot.handle(R"({"type":"view","view":{"root":"r","elements":{"r":{"type":"center","props":{},"children":["t","b"]},)"
                       R"("t":{"type":"title","props":{"text":"Codex"},"children":[]},"b":{"type":"text","props":{"text":")" + text +
                       R"(","expand":true,"lines":8},"children":[]}}}})", ticks), "a long answer");
    run(900, Ui::Aloud::No);
    const auto bare = at(202, 345);
    tap(202, 364);
    check(!ui.aloudPressed(), "no button while he is silent");
    run(500, Ui::Aloud::Speaking);
    check(ui.answering() && at(202, 345) != bare, "the button comes with his voice");
    snapshot("aloud");
    tap(202, 364);
    check(ui.aloudPressed() && !ui.aloudPressed() && ui.answering(), "it is pressed once, and the answer stays");
    run(300, Ui::Aloud::Paused);
    check((at(202, 345) & 0xff) > 200, "paused, it offers to go on");
    snapshot("aloud-paused");
    for (float y : {120.f, 200.f, 300.f}) tap(40, y);
    run(300, Ui::Aloud::Speaking);
    check(ui.answering() && !ui.aloudPressed(), "a touch anywhere else does nothing to him");
    run(500, Ui::Aloud::No);
    check(ui.answering() && at(202, 345) == bare, "it goes when he ends");
    // With something in the mailbox his eyes open it, and the arrow still goes back.
    check(robot.handle(R"({"type":"inbox","items":[{"id":"c1","kind":"show","source":"x","title":"Hola"}]})", ticks), "a card");
    run(300, Ui::Aloud::Speaking);
    tap(163, 28);
    run(500, Ui::Aloud::Speaking);
    check(!ui.answering() && !ui.showingView(), "the arrow leaves the answer");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(600, Ui::Aloud::No);
}
// Several agents work: one at a time under the head, and what they can do with each.
template <class Snapshot> static void testTasks(Snapshot snapshot) {
    replies.clear();
    fredo::Robot robot(ui, [](const std::string &reply) { replies += reply; });
    using Dictation = fredo::Robot::Dictation;
    float voice = 0;
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            ui.hear(voice);
            render(ticks + 17);
        }
    };
    auto tap = [&](float x, float y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        render(ticks + 17);
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(700);
    };
    auto swipe = [&](int by) {
        ui.pointerDown(233, 233);
        for (int i = 1; i <= 5; ++i) ui.pointerMove(233 + by * i / 5, 233), render(ticks + 17);
        ui.pointerUp(233 + by, 233);
        run(700);
    };
    auto has = [&](const char *part) { return replies.find(part) != std::string::npos; };
    const std::string one = R"({"id":"claude-code:a","title":"Arreglar el Wi-Fi de la placa","who":"Claude Code","where":"fredo","doing":"Corriendo las pruebas","last":"Leyó view.cpp · Editó robot.cpp","ms":250000,"quiet":0})",
                      two = R"({"id":"talk:1:1","title":"Cambia los botones de la portada a verde","who":"Codex","model":"GPT-6.2-Sol","where":"web","doing":"Editando index.tsx","asked":"cambia los botones de la portada a verde","own":true,"ms":90000,"quiet":0})",
                      three = R"({"id":"hermes:c","who":"Hermes","ms":9000,"quiet":0})";
    auto tasks = [&](const std::string &all) {
        check(robot.handle(R"({"type":"status","state":")" + std::string(all.empty() ? "idle" : "thinking") + R"(","tasks":[)" + all + "]}", ticks), "tasks");
        run(700);
    };
    const bool device = ui.device;
    ui.device = true;
    tasks(one + "," + two + "," + three);
    snapshot("tasks-1");
    // The whole screen goes with the finger, and comes back if they change their mind.
    auto teal = [] { return fredo::unpack(panel[int(120 * fredo::k) * size + int(202 * fredo::k)]); };
    auto eye = [] { return fredo::unpack(panel[int(200 * fredo::k) * size + int(255 * fredo::k)]); };
    // The first dot, in the color of the first task, and what is beside the three.
    auto dot = [] { return fredo::unpack(panel[int(388 * fredo::k) * size + int(187 * fredo::k)]); };
    const auto first = teal(), seen = eye(), mark = dot();
    ui.pointerDown(300, 233);
    for (int i = 1; i <= 8; ++i) ui.pointerMove(300 - 18 * i, 233), run(17);
    run(100);
    snapshot("tasks-slide");
    check(eye() != seen, "it moves with the finger");
    check(dot() == mark, "and the dots stay");
    for (int i = 8; i >= 0; --i) ui.pointerMove(300 - 18 * i, 233), run(17);
    ui.pointerUp(300, 233);
    run(700);
    check(std::abs(int(teal() & 255) - int(first & 255)) < 24, "and back it is the same one");
    swipe(-120);
    snapshot("tasks-2");
    check(teal() != first, "the next one has another color");
    check(ui.screen() == Screen::Face && !ui.showingView(), "a swipe goes to the next one");
    tap(202, 345);
    check(robot.screenType() == "task" && ui.showingView(), "a tap opens it");
    snapshot("tasks-own");
    tasks(one + "," + three + "," + two);
    check(robot.screenType() == "task", "what they look at stays, wherever it goes");
    tasks(one + "," + two + "," + three);
    swipe(120);
    snapshot("tasks-page");
    check(robot.screenType() == "task", "and a swipe there goes to another");
    // Its button, wherever the page puts it.
    auto press = [&](float x, auto done) {
        for (float y = 250; y < 360 && !done(); y += 12) tap(x, y);
        return done();
    };
    check(press(255, [&] { return robot.dictating(); }), "Hablarle opens the microphone");
    voice = .7f;
    run(600);
    snapshot("tasks-listen");
    std::string message;
    check(robot.dictated(message) == Dictation::Open && message.empty(), "it stays open");
    robot.handle(R"({"type":"inbox","items":[{"id":"q1","kind":"ask","source":"x","title":"¿Sigo?"}]})", ticks);
    run(400);
    check(robot.dictating() && !robot.reading(), "a question waits until they end");
    check(press(255, [&] { return !robot.dictating(); }), "Enviar ends it");
    check(robot.dictated(message) == Dictation::Send && message == R"({"type":"talk","state":"end","task":"claude-code:a"})", "it is for that one");
    check(robot.dictated(message) == Dictation::None && robot.reading(), "once, and then the question shows");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(900);
    voice = 0;
    // The one they asked by voice can be cancelled.
    swipe(-120);
    tap(202, 345);
    check(robot.screenType() == "task", "open again");
    check(press(150, [&] { return has("\"stop\""); }) && has(R"("task":"talk:1:1")"), "and cancelled");
    run(700);
    tap(202, 345);
    check(robot.screenType() == "task", "open");
    tasks(one);
    check(ui.screen() == Screen::Face && !ui.showingView(), "when it ends, its page closes");
    snapshot("tasks-last");
    // One that ended stays until they say that they saw it.
    tasks(R"({"id":"claude-code:a","who":"Claude Code","where":"fredo","last":"Editó robot.cpp","done":true,"ms":3000000,"quiet":2700000})");
    snapshot("tasks-done");
    tap(202, 345);
    tasks(R"({"id":"claude-code:a","who":"Codex","where":"web","said":"Cambié los botones de la portada a verde y probé que se vean bien en el teléfono. Falta el del pie.","own":true,"done":true,"ms":3000000,"quiet":2700000})");
    snapshot("tasks-done-page");
    replies.clear();
    check(press(202, [&] { return has(R"("state":"done","task":"claude-code:a")"); }), "Finalizar takes it away");
    // A long answer opens as smoothly as a short one.
    std::string long_;
    while (long_.size() < 900) long_ += "Revisé el proyecto y encontré varias cosas por mejorar. ";
    tasks(R"({"id":"talk:9:9","title":"Revisa mi proyecto y dame oportunidades de mejora","who":"Claude Code","model":"Opus 5.6","where":"fredo","said":")" + long_ + R"(","own":true,"done":true,"ms":300000,"quiet":60000})");
    const auto timed = [&](auto what) { const auto t = std::chrono::steady_clock::now(); what(); return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count(); };
    ui.pointerDown(int(202 * fredo::k), int(345 * fredo::k));
    render(ticks + 17);
    double worst = 0, sum = 0;
    ui.pointerUp(int(202 * fredo::k), int(345 * fredo::k));
    for (int i = 0; i < 25; ++i) {
        const double ms = timed([&] { robot.update(ticks); render(ticks + 17); });
        worst = std::max(worst, ms), sum += ms;
    }
    std::printf("opening a long task: worst %.2f ms, mean %.2f ms\n", worst, sum / 25);
    run(700);
    snapshot("tasks-long");
    check(worst < 12 * sum / 25, "a long answer does not stop the animation");
    tasks("");
    // "Nueva tarea", after the last one: who does it, and to talk.
    check(robot.handle(R"({"type":"assistants","assistants":[{"id":"codex","name":"Codex","model":"GPT-6.2-Sol"}],"selected":"codex","models":[{"id":"codex sol","who":"Codex","name":"GPT-6.2-Sol","current":true,"effort":"medium"},{"id":"codex luna","who":"Codex","name":"GPT-6-Luna"},{"id":"claude opus","who":"Claude Code","name":"Opus"},{"id":"hermes x","who":"Hermes","name":"hermes-4"})" + [] {
        std::string more;
        for (int i = 0; i < 15; ++i) more += R"(,{"id":"claude )" + std::to_string(i) + R"(","who":"Claude Code","name":"Opus )" + std::to_string(i) + "\"}";
        return more;
    }() + "]}", ticks), "the models");
    run(900);
    swipe(-120);
    snapshot("new-alone");
    check(robot.screenType() == "new", "with no task it is the next one");
    // Back to his face, nothing else shows on the way: the menu's icons did, as small as dots.
    ui.pointerDown(int(202 * fredo::k), int(27 * fredo::k));
    render(ticks + 17);
    ui.pointerUp(int(202 * fredo::k), int(27 * fredo::k));
    int stray = 0;
    for (int i = 0; i < 10; ++i) { // he is still far from there
        robot.update(ticks);
        render(ticks + 17);
        for (int y = int(60 * fredo::k); y < int(340 * fredo::k); ++y)
            for (int x = int(300 * fredo::k); x < int(372 * fredo::k); ++x) stray += panel[y * size + x] != 0;
    }
    check(ui.screen() == Screen::Face && !ui.showingView(), "a touch on the head is the face");
    check(!stray, "and nothing shows beside him");
    ui.action(Action::Menu);
    run(700);
    snapshot("menu-after-page");
    check(ui.screen() == Screen::Menu, "the menu opens as always");
    ui.action(Action::Back);
    run(700);
    swipe(-120);
    check(robot.screenType() == "new", "again");
    swipe(120);
    check(ui.screen() == Screen::Face && !ui.showingView(), "and back is the face");
    tasks(one + "," + two);
    snapshot("new-dots");
    swipe(120);
    snapshot("new-page");
    check(robot.screenType() == "new", "it comes after the last one");
    const auto below = [] { return fredo::unpack(panel[int(388 * fredo::k) * size + int(187 * fredo::k)]); };
    check((below() >> 8 & 255) > 60, "the dots are where they were on his face");
    for (float y = 160; y < 240 && robot.screenType() == "new"; y += 12) tap(202, y);
    check(robot.screenType() == "whom", "whom to ask");
    snapshot("new-whom");
    tap(202, 210);
    check(robot.screenType() == "whom", "of that agent, which model");
    snapshot("new-models");
    ui.action(Action::Back);
    run(700);
    check(robot.screenType() == "whom", "back are the agents");
    tap(202, 210);
    tap(202, 210);
    check(robot.screenType() == "new", "and back with it");
    snapshot("new-chosen");
    // How much it thinks: as usual, unless they choose.
    ui.action(Action::Back);
    run(700);
    check(ui.screen() == Screen::Face, "back is the face");
    swipe(-120);
    swipe(-120);
    swipe(-120);
    if (robot.screenType() != "new") swipe(120);
    check(robot.screenType() == "new", "the new one again");
    for (float y = 222; y < 262 && robot.screenType() == "new"; y += 6) tap(202, y);
    check(robot.screenType() == "whom", "how much it thinks");
    snapshot("new-effort");
    ui.action(Action::Back);
    run(700);
    check(robot.screenType() == "new", "back is the new task");
    for (float y = 222; y < 262 && robot.screenType() == "new"; y += 6) tap(202, y);
    tap(202, 250);
    snapshot("new-effort-chosen");
    check(robot.screenType() == "new", "chosen, and back with it");
    for (float y = 250; y < 340 && !robot.dictating(); y += 12) tap(202, y);
    check(robot.dictating(), "it listens");
    snapshot("new-listen");
    check(press(255, [&] { return !robot.dictating(); }), "and ends");
    check(robot.dictated(message) == Dictation::Send && message.find(R"("state":"end","to":")") != std::string::npos && message.find("task") == std::string::npos, "a new one, for whom they chose");
    check(message.find(R"("effort":")") != std::string::npos, "and as they want it to think");
    run(900);
    robot.listen(true);
    run(900);
    snapshot("new-button");
    robot.listen(false);
    // To and fro on his head still tickles him.
    tasks("");
    ui.pointerDown(200, 200);
    for (int stroke = 0; stroke < 6; ++stroke)
        for (int i = 1; i <= 4; ++i) ui.pointerMove(200 + (stroke % 2 ? 60 - 15 * i : 15 * i), 200), run(17);
    ui.pointerUp(200, 200);
    run(100);
    check(ui.screen() == Screen::Face && !ui.showingView(), "petting is not a slide");
    robot.handle(R"({"type":"assistants","assistants":[],"selected":null})", ticks);
    ui.device = device;
}
// The longest texts and the fullest lists that may come: no frame may stop to think. The board
// is dozens of times slower than a Mac. FREDO_TIMES=1 prints each one.
static void testHeavy() {
    using Clock = std::chrono::steady_clock;
    const bool device = ui.device, print = std::getenv("FREDO_TIMES");
    ui.device = true;
    std::string words, name = "Revisa mi proyecto y dame oportunidades de mejora con calma";
    while (words.size() < 3600) words += "Revisé src/components/BestPrice/index.tsx y encontré varias cosas por mejorar. ";
    auto quoted = [](const std::string &s) { return '"' + s + '"'; };
    auto times = [](int n, auto one) {
        std::string all;
        for (int i = 0; i < n; ++i) all += (i ? "," : "") + one(std::to_string(i));
        return all;
    };
    // A piece of it, never half a letter.
    auto part = [&](size_t n) { while ((words[n] & 0xc0) == 0x80) --n; return words.substr(0, n); };
    double worstOfAll = 0;
    auto measure = [&](const char *what, const std::string &message, std::vector<std::pair<int, int>> taps = {}, std::string before = "") {
        fredo::Robot robot(ui, [](const std::string &) {});
        auto frame = [&](auto act) {
            const auto start = Clock::now();
            act();
            robot.update(ticks);
            render(ticks + 17);
            return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        };
        for (int i = 0; i < 20; ++i) frame([] {});
        if (!before.empty()) robot.handle(before, ticks);
        for (int i = 0; i < 60; ++i) frame([] {});
        double come = 0, worst = 0, sum = 0;
        int frames = 0;
        // The best of three: something else on the Mac may take one.
        auto least = [&](auto act) {
            double best = 1e9;
            for (int i = 0; i < 3; ++i) best = std::min(best, frame(act));
            return best;
        };
        bool taken = false;
        come = least([&] { taken = robot.handle(message, ticks); });
        check(taken, what);
        auto run = [&] { for (int i = 0; i < 50; ++i) { const double ms = frame([] {}); worst = std::max(worst, ms), sum += ms, ++frames; } };
        run();
        for (auto [x, y] : taps) {
            const int px = int(x * fredo::k), py = int(y * fredo::k);
            worst = std::max(worst, frame([&] { ui.pointerDown(px, py); }));
            for (int i = 0; i < 3; ++i) frame([] {});
            worst = std::max(worst, frame([&] { ui.pointerUp(px, py); }));
            run();
        }
        if (print) std::printf("TIMES %-34s comes in %6.2f ms, then worst %6.2f, mean %5.2f\n", what, come, worst, sum / frames);
        worstOfAll = std::max({worstOfAll, come, worst});
        robot.handle(R"({"type":"offline"})", ticks);
        ui.action(Action::Back);
        for (int i = 0; i < 60; ++i) frame([] {});
    };
    auto item = [&](const std::string &kind, const std::string &more) {
        return [&, kind, more](const std::string &i) { return R"({"id":"i)" + i + R"(","kind":")" + kind + R"(","source":"claude-code:)" + i + R"(","title":)" + quoted(name) + R"(,"detail":)" + quoted(words) + more + "}"; };
    };
    const std::string back = R"({"type":"inbox","items":[]})";
    measure("a full mailbox of questions", R"({"type":"inbox","items":[)" + times(50, item("ask", "")) + "]}", {{202, 250}});
    measure("three questions", R"({"type":"inbox","items":[)" + times(3, item("ask", "")) + "]}", {{202, 250}});
    measure("a full mailbox of cards", R"({"type":"inbox","items":[)" + times(50, item("show", "")) + "]}", {{202, 202}, {202, 250}});
    measure("a question with options", R"({"type":"inbox","items":[)" + times(50, item("ask", R"(,"options":["La primera opción de todas","La segunda, más larga que la otra","La tercera","La cuarta y última"])")) + "]}", {{202, 150}});
    auto task = [&](const std::string &more) {
        return [&, more](const std::string &i) { return R"({"id":"t)" + i + R"(","title":)" + quoted(name) + R"(,"who":"Claude Code","model":"Claude Opus 5.6","where":"un-proyecto-con-nombre-largo","doing":)" + quoted(part(200)) + R"(,"asked":)" + quoted(part(300)) + R"(,"last":)" + quoted(part(300)) + R"(,"own":true,"ms":300000,"quiet":0)" + more + "}"; };
    };
    measure("eight tasks", R"({"type":"status","state":"thinking","tasks":[)" + times(8, task("")) + "]}", {{202, 345}});
    measure("eight finished tasks", R"({"type":"status","state":"thinking","tasks":[)" + times(8, task(R"(,"done":true,"said":)" + quoted(words))) + "]}", {{202, 345}, {202, 262}});
    measure("a long answer", R"({"type":"view","view":{"root":"c","elements":{"c":{"type":"center","props":{},"children":["t","x"]},"t":{"type":"title","props":{"text":)" + quoted(name) + R"(,"expand":true}},"x":{"type":"text","props":{"text":)" + quoted(words) + R"(,"lines":8,"expand":true}}}}})", {{202, 262}});
    measure("a list", R"({"type":"list","title":)" + quoted(name) + R"(,"items":[)" + times(20, [&](const std::string &) { return R"({"text":)" + quoted(part(200)) + "}"; }) + "]}");
    measure("a ring", R"({"type":"ring","label":)" + quoted(part(600)) + R"(,"value":0.4})");
    measure("what he heard", R"({"type":"working","on":true,"heard":)" + quoted(part(1000)) + R"(,"doing":)" + quoted(part(200)) + "}");
    measure("a map", R"({"type":"view","view":{"root":"t","elements":{"t":{"type":"text","props":{"text":"Aquí"}}}},"map":{"image":")" + std::string(sampleMap) + R"(","title":"20 min","subtitle":"9 km"}})");
    for (const char *sky : {"sun", "moon", "cloud", "rain"})
        measure((std::string("the weather, ") + sky).c_str(), std::string(R"({"type":"view","view":{"root":"c","elements":{"c":{"type":"center","props":{},"children":["n0","n1","n2","n3","n4"]},"n0":{"type":"title","props":{"text":)") + quoted(name) +
                R"(}},"n1":{"type":"number","props":{"value":-18.4,"unit":"°C","range":"-22° a -14°","sky":")" + sky + R"("}},"n2":{"type":"tag","props":{"text":)" + quoted(name) +
                R"(}},"n3":{"type":"text","props":{"text":"Máx. -14° · Mín. -22° · 97 %"}},"n4":{"type":"text","props":{"text":"Open-Meteo · hace 23 h"}}}}})");
    const std::string rows = times(24, [&](const std::string &i) { return R"("n)" + i + R"(":{"type":"row","props":{"press":true,"icon":"circle","title":)" + quoted(name) + R"(,"subtitle":)" + quoted(name) + R"(,"detail":)" + quoted(part(100)) + "}}"; });
    const std::string page = R"({"root":"r","elements":{"r":{"type":"center","props":{},"children":["l"]},"l":{"type":"list","props":{"scrollable":true},"children":[)" + times(24, [](const std::string &i) { return R"("n)" + i + '"'; }) + "]}," + rows + "}}";
    measure("a page of 24 rows", R"({"type":"view","view":)" + page + "}");
    measure("twelve apps", R"({"type":"modules","modules":[)" + times(12, [&](const std::string &i) { return R"({"id":"a)" + i + R"(","name":"App )" + i + R"(","icon":"sun","view":)" + page + "}"; }) + "]}");
    // They talk to him: the ring waves all around the screen.
    auto speaking = [&](const char *what, bool hears) {
        fredo::Robot robot(ui, [](const std::string &) {});
        ui.action(Action::Back);
        if (hears) robot.listen(true);
        else robot.handle(R"({"type":"working","on":true,"heard":"revisa mi agenda"})", ticks);
        double worst = 0, sum = 0;
        for (int i = 0; i < 120; ++i) {
            double best = 1e9;
            for (int again = 0; again < 3; ++again) {
                const auto start = Clock::now();
                ui.hear(.5f + .5f * std::sin(i * .4f));
                robot.update(ticks);
                render(ticks + 17);
                best = std::min(best, std::chrono::duration<double, std::milli>(Clock::now() - start).count());
            }
            worst = std::max(worst, best), sum += best;
        }
        if (print) std::printf("TIMES %-34s worst %6.2f, mean %5.2f\n", what, worst, sum / 120);
        worstOfAll = std::max(worstOfAll, worst);
    };
    speaking("he listens", true);
    speaking("he works, with its light", false);
    check(worstOfAll < 6, "nothing makes a frame wait");
    if (print) std::printf("TIMES the worst of all %.2f ms\n", worstOfAll);
    ui.device = device;
}
// The weather fills the screen: its sky from edge to edge and the temperature as large as it goes.
template <class Snapshot> static void testWeather(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &) {});
    auto at = [](int x, int y) { return fredo::unpack(panel[y * size + x]); };
    auto near = [](fredo::Color a, fredo::Color b) {
        for (int shift : {0, 8, 16}) if (std::abs(int(a >> shift & 255) - int(b >> shift & 255)) > 9) return false;
        return true;
    };
    auto open = [&](const std::string &name, const std::string &value, const std::string &sky, const std::string &more = "") {
        robot.handle(R"({"type":"view","id":"w","view":{"root":"c","elements":{"c":{"type":"center","props":{},"children":["n0","n1","n2","n3")" + std::string(more.empty() ? "" : R"(,"n4")") +
                         R"(]},"n0":{"type":"title","props":{"text":"Cúcuta"}},"n1":{"type":"number","props":{"value":)" + value + R"(,"unit":"°C","range":"22° a 33°","sky":")" + sky +
                         R"("}},"n2":{"type":"tag","props":{"text":"Despejado"}},"n3":{"type":"text","props":{"text":"Máx. 33° · Mín. 22° · 47 %"}})" + more + "}}}", ticks);
        for (const uint32_t end = ticks + 1200; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
        snapshot(("weather-" + name).c_str());
    };
    // The rows its digits take, in white, on the left half: away from the sun.
    auto tall = [&] {
        int rows = 0;
        for (int y = 135; y < 300; ++y) {
            bool white = false;
            for (int x = 90; x < 233; ++x) white |= near(at(x, y), 0xffffff);
            rows += white;
        }
        return rows;
    };
    struct Look { const char *sky; fredo::Color air, ground; };
    for (auto [sky, air, ground] : {Look{"sun", 0x1b6f9e, 0x1f7a66}, {"moon", 0x0b1c3a, 0x0a2138}, {"rain", 0x22415a, 0x123f49}, {"cloud", 0x3d6680, 0x20595e}}) {
        open(sky, "28.4", sky);
        check(near(at(20, 232), air) && near(at(445, 200), air), "the sky, from edge to edge");
        check(tall() > 120, "a large temperature");
        check(near(at(233, 440), ground), "and the ground under it");
    }
    open("minus", "-18", "cloud");
    check(tall() > 120, "two digits and a minus, as large");
    open("hundred", "-104", "sun");
    check(tall() > 70 && tall() < 120, "a longer one, smaller");
    open("more", "28", "sun", R"(,"n4":{"type":"buttons","props":{"items":["Ver"]}})");
    check(!near(at(20, 232), 0x1b6f9e), "with something else in it, it is a card");
    robot.handle(R"({"type":"clear"})", ticks);
    for (int i = 0; i < 60; ++i) robot.update(ticks), render(ticks + 17);
}
// A place, or the way to one: its map, and the steps under it.
template <class Snapshot> static void testMap(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &) {});
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    auto at = [](float x, float y) { return fredo::unpack(panel[int(y * fredo::k) * size + int(x * fredo::k)]); };
    auto swipe = [&](int by) {
        ui.pointerDown(233, 260);
        for (int i = 1; i <= 5; ++i) ui.pointerMove(233, 260 + by * i / 5), render(ticks + 17);
        ui.pointerUp(233, 260 + by);
        run(900);
    };
    const std::string plain = R"("view":{"root":"t","elements":{"t":{"type":"text","props":{"text":"Parque Kennedy"},"children":[]}}})",
                      steps = R"(,"steps":{"root":"r","elements":{"r":{"type":"center","props":{},"children":["t"]},"t":{"type":"title","props":{"text":"Hacia el MALI"},"children":[]}}})";
    auto map = [&](const std::string &image, const std::string &rest) {
        check(robot.handle(R"({"type":"view",)" + plain + R"(,"map":{"image":")" + image + R"(","title":"20 min","subtitle":"9,2 km en auto")" + rest + "}}", ticks), "a map");
        run(900);
    };
    map(sampleMap, steps);
    const auto left = at(100, 150), right = at(300, 150);
    check((left >> 8 & 255) > 130 && (left & 255) < 80 && (right & 255) > 170 && (right >> 8 & 255) < 90, "the picture fills the screen, with its colors");
    swipe(-150);
    check(at(100, 150) != left && ui.showingView(), "up are the steps");
    ui.action(Action::Back);
    run(900);
    check(at(100, 150) == left && ui.showingView(), "and back is the map");
    ui.action(Action::Back);
    run(900);
    check(!ui.showingView(), "and back again, his face");
    map("/9j/broken", "");
    check(ui.showingView() && at(100, 150) != left, "without a picture, its text");
    robot.handle(R"({"type":"clear"})", ticks);
    run(900);
    // Real ones, to look at them: FREDO_MAPS=folder with a.view and b.view.
    if (const char *folder = std::getenv("FREDO_MAPS")) for (const char *name : {"a", "b"}) {
        std::ifstream file(std::string(folder) + "/" + name + ".view");
        const std::string all((std::istreambuf_iterator<char>(file)), {});
        check(robot.handle(all, ticks), "a real map");
        run(1200);
        snapshot((std::string("map-") + name).c_str());
        swipe(-150);
        snapshot((std::string("map-steps-") + name).c_str());
        robot.handle(R"({"type":"clear"})", ticks);
        run(900);
    }
}
template <class Snapshot> static void testTalk(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &reply) { replies += reply; });
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    // The bars at both sides of his head.
    auto bars = [] {
        int lit = 0; // the ring, in silence
        for (int i = 0; i < 6; ++i) {
            const float a = i * fredo::pi / 3;
            const int x = int((202 + 194 * std::cos(a)) * fredo::k), y = int((202 + 194 * std::sin(a)) * fredo::k);
            lit += (fredo::unpack(panel[y * size + x]) >> 8 & 255) > 90;
        }
        return lit;
    };
    auto mood = [] { return std::string(Ui::expressionName(ui.expression())); };
    check(robot.handle(R"({"type":"focus","seconds":60,"label":"Concentración"})", ticks), "a timer");
    run(700);
    check(ui.showingView() && !bars(), "a timer opens");
    robot.listen(true);
    run(700);
    check(ui.screen() == Screen::Face && !ui.showingView() && bars() == 6, "he goes back to his face to listen");
    snapshot("listening");
    for (int i = 0; i < 90; ++i) {
        ui.hear(.55f + .45f * std::sin(i * .31f));
        run(33);
        if (i == 40 || i == 60 || i == 80) snapshot(("listening-voice-" + std::to_string(i)).c_str());
    }
    check(bars() < 6, "the ring waves with their voice");
    ui.hear(0);
    run(1200);
    robot.handle(R"({"type":"status","state":"thinking"})", ticks);
    run(Ui::sleepAfterMs() + Ui::idleMaxMs());
    check(bars() == 6 && mood() == "neutral" && !ui.asleep(), "he pays attention, however long they talk");
    robot.listen(false);
    run(400);
    check(!bars() && mood() == "curious", "then he thinks");
    auto working = [&](const char *rest) { check(robot.handle(std::string(R"({"type":"working","on":)") + rest + "}", ticks), "working"); };
    working("true");
    working(R"(true,"heard":"¿Llueve hoy en Lima?")");
    run(500);
    snapshot("working-heard");
    working(R"(true,"heard":"¿Llueve hoy en Lima?","doing":"Buscando en internet")");
    run(2000);
    snapshot("working-step");
    working(R"(true,"heard":"Cuéntame qué cambió esta semana en el repositorio y quién lo hizo")");
    run(500);
    snapshot("working-two");
    run(8500);
    snapshot("working-late");
    replies.clear();
    robot.handle(R"({"type":"status","state":"idle"})", ticks);
    run(20000);
    check(!ui.asleep() && ui.screen() == Screen::Face, "he is still at it, whatever the other agents do");
    snapshot("working-long");
    working(R"(true,"heard":"¿Puedes hacerlo?","doing":"Corriendo las pruebas","where":"repvue-next")");
    run(200000);
    snapshot("working-task");
    ui.pointerDown(233, 233);
    ui.pointerUp(233, 233);
    check(replies.find(R"({"type":"talk","state":"stop"})") != std::string::npos, "a tap says that they do not want it any more");
    run(400);
    check(mood() == "neutral", "and he is back at rest");
    working("true");
    robot.handle(R"({"type":"offline"})", ticks);
    run(400);
    check(mood() == "neutral", "without the computer nobody is answering");
    robot.handle(R"({"type":"status","state":"idle"})", ticks);
    // An agent works on the computer: who, what it does and for how long.
    run(1200);
    auto written = [] { // lit pixels where the text goes, under the head
        int lit = 0;
        for (int y = int(316 * fredo::k); y < int(386 * fredo::k); ++y)
            for (int x = int(80 * fredo::k); x < int(324 * fredo::k); ++x)
                lit += (fredo::unpack(panel[y * size + x]) >> 8 & 255) > 120;
        return lit;
    };
    const int blank = written();
    auto task = [&](const char *rest) { check(robot.handle(std::string(R"({"type":"status","state":"thinking","who":"Claude Code","where":"fredo",)") + rest + "}", ticks), "task"); };
    task(R"("ms":0,"quiet":0,"doing":"Leyendo archivos")");
    run(3000);
    check(written() == blank, "a short wait shows only the gears");
    run(3000);
    check(written() > blank + 200, "a longer one says who works and what it does");
    snapshot("task");
    task(R"("ms":250000,"quiet":0,"more":2,"doing":"Editando un-archivo-con-nombre-larguisimo.cpp")");
    run(500);
    snapshot("task-minutes");
    task(R"("ms":250000,"quiet":0)");
    run(500);
    snapshot("task-between");
    task(R"("ms":840000,"quiet":150000,"doing":"Corriendo las pruebas")");
    run(500);
    snapshot("task-quiet");
    ui.action(Action::Menu);
    run(1500);
    ui.action(Action::Back);
    robot.handle(R"({"type":"status","state":"idle"})", ticks);
    run(1500);
    check(written() == blank, "and nothing is left of it");
    // An answer that does not fit the screen brings its text alone.
    std::string tall = R"({"root":"r","elements":{"r":{"type":"stack","props":{},"children":["n0")", rest;
    for (int i = 0; i < 16; ++i) {
        const std::string name = "n" + std::to_string(i);
        if (i) tall += ",\"" + name + "\"";
        rest += ",\"" + name + R"(":{"type":"number","props":{"value":7},"children":[]})";
    }
    tall += "]}" + rest + "}}";
    const std::string plain = R"({"root":"t","elements":{"t":{"type":"text","props":{"text":"Siete"},"children":[]}}})";
    check(!robot.handle(R"({"type":"view","view":)" + tall + "}", ticks), "too tall");
    check(robot.handle(R"({"type":"view","view":)" + tall + R"(,"fallback":)" + plain + "}", ticks), "its text fits");
    run(700);
    snapshot("answer");
    robot.handle(R"({"type":"clear"})", ticks);
    run(700);
}
// Every unit of the maze where the ball fits, and how far each one is from its middle.
struct MazeMap {
    static constexpr int n = 401, mid = n / 2;
    std::vector<int> far;
    explicit MazeMap(const fredo::Maze &m) : far(n * n, -1) {
        using fredo::Maze;
        constexpr float reach = Maze::half + Maze::ball;
        auto fits = [&](float x, float y) {
            const float r = std::hypot(x, y), a = std::atan2(y, x);
            for (int i = 0; i <= m.rings; ++i) {
                bool open = false;
                for (int d = 0; i < m.rings && d < m.doorCount[i]; ++d) {
                    const auto &gap = m.doors[i][d];
                    open |= std::abs(std::remainder(a - gap.at, 2 * fredo::pi)) < gap.half;
                    for (float end : {gap.at - gap.half, gap.at + gap.half})
                        if (std::hypot(x - m.radii[i] * std::cos(end), y - m.radii[i] * std::sin(end)) < reach) return false;
                }
                if (!open && std::abs(r - m.radii[i]) < reach) return false;
            }
            for (int i = 0; i < m.rings; ++i)
                for (int c = 0; c < m.crossCount[i]; ++c) {
                    const auto &wall = m.crosses[i][c];
                    const float along = std::clamp(x * wall.x + y * wall.y, m.radii[i], m.radii[i + 1]);
                    if (std::hypot(x - along * wall.x, y - along * wall.y) < reach) return false;
                }
            return true;
        };
        std::vector<int> queue{mid * n + mid};
        far[queue[0]] = 0;
        for (size_t head = 0; head < queue.size(); ++head)
            for (int by : {1, -1, n, -n})
                if (const int to = queue[head] + by; far[to] < 0 && fits(to % n - mid, to / n - mid)) {
                    far[to] = far[queue[head]] + 1;
                    queue.push_back(to);
                }
    }
    // The place `steps` closer to the middle than the nearest one that fits.
    fredo::Point ahead(float x, float y, int steps) const {
        int at = -1;
        float best = 1e9f;
        for (int j = int(y) - 4; j <= int(y) + 4; ++j)
            for (int i = int(x) - 4; i <= int(x) + 4; ++i)
                if (const float d = std::hypot(i - x, j - y); std::abs(i) < mid && std::abs(j) < mid && far[(j + mid) * n + i + mid] >= 0 && d < best)
                    best = d, at = (j + mid) * n + i + mid;
        if (at < 0) return {x, y};
        while (steps-- && far[at])
            for (int by : {1, -1, n, -n})
                if (far[at + by] == far[at] - 1) {
                    at += by;
                    break;
                }
        return {float(at % n - mid), float(at / n - mid)};
    }
};
// The board: the ball rolls as it leans.
template <class Snapshot> static void testMaze(Snapshot snapshot) {
    using fredo::Maze;
    using Moment = fredo::MazeGame::Moment;
    Maze m;
    for (int level = 1; level <= 9; ++level)
        for (uint32_t seed = 1; seed <= 8; ++seed) {
            m.build(level, seed * 2654435761u);
            check(MazeMap(m).ahead(m.x, m.y, 0).x == std::round(m.x), "every maze has a way in");
        }
    static std::string said;
    fredo::Robot robot(ui, [](const std::string &) {});
    ui.device = true;
    ui.onSetting = [](const char *key, int, double, void *) { said += key; };
    listen();
    // It is held leaning back, as anyone does: that is flat.
    auto hold = [](float right, float down) {
        const float far = std::hypot(right, down), a = far * 17 * fredo::pi / 180, side = far > 0 ? std::sin(a) / far : 0;
        const float x = right * side, y = down * side, z = std::cos(a);
        ui.maze.lean(x, y, z);
    };
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(34);
    };
    ui.action(Action::Menu);
    run(600);
    snapshot("maze-menu");
    for (int i = 0; i < 9 && ui.selected() != 5; ++i) ui.action(ui.selected() < 5 ? Action::Next : Action::Previous);
    ui.action(Action::Select);
    run(1200);
    snapshot("maze-home");
    hold(0, 0);
    tap(202, 282);
    check(ui.leaning() && !ui.showingView(), "the game starts");
    run(250);
    snapshot("maze-grows");
    run(850);
    snapshot("maze-play");
    const auto start = ui.maze.maze();
    run(600);
    check(std::hypot(ui.maze.maze().x - start.x, ui.maze.maze().y - start.y) < 1, "held still, the ball stays");
    hold(1, 0);
    run(100);
    check(ui.maze.maze().vx > 0 || ui.maze.maze().x > start.x, "it rolls to the side that goes down");
    ui.pointerDown(400, 230);
    ui.pointerUp(120, 230);
    ui.action(Action::Next);
    check(ui.leaning(), "touching the glass does not leave the game");
    // A question comes first, and the game waits for it.
    hold(0, 0);
    robot.handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    run(700);
    const auto before = ui.maze.maze();
    check(!ui.leaning() && ui.showingView(), "a question covers the game");
    run(2000);
    check(ui.maze.maze().x == before.x && ui.maze.maze().y == before.y, "the ball waits");
    ui.action(Action::Back);
    run(300);
    check(ui.leaning(), "and the game goes on");
    snapshot("maze-badge");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    tap(202, 202);
    check(!ui.leaning() && ui.showingView() && ui.selected() == 5, "a tap on Fredo leaves the game");
    for (int level = 1; level <= 8; ++level) {
        run(600);
        hold(0, 0);
        said.clear();
        takeHeard();
        tap(level == 1 ? 202 : 268, 282);
        check(ui.leaning() && ui.maze.saved.level == level, "plays the next level");
        run(800); // it learns what flat is
        const MazeMap map(ui.maze.maze());
        for (int frame = 0; ui.leaning() && frame < 60 * 90; ++frame) {
            const auto &ball = ui.maze.maze();
            const auto to = map.ahead(ball.x, ball.y, 12);
            float x = (to.x - ball.x) * .05f - ball.vx * .012f, y = (to.y - ball.y) * .05f - ball.vy * .012f;
            const float far = std::max(1.f, std::hypot(x, y) / .6f);
            hold(x / far, y / far);
            const auto sent = flushedPixels;
            run(17);
            if (level == 3 && frame == 150) {
                snapshot("maze-rolling");
                check(flushedPixels - sent < Ui::pixels * 6 / 10, "only what moves is painted");
                // What it left on the screen is what a whole frame paints.
                static Ui::Pixel kept[Ui::pixels];
                std::copy(std::begin(panel), std::end(panel), kept);
                lv_obj_invalidate(lv_screen_active());
                lv_refr_now(nullptr);
                // One step of a color is its glow going on, not a trace.
                check(std::equal(std::begin(panel), std::end(panel), kept, [](Ui::Pixel a, Ui::Pixel b) {
                    const auto p = fredo::unpack(a), q = fredo::unpack(b);
                    for (int shift : {0, 8, 16})
                        if (std::abs(int(p >> shift & 0xff) - int(q >> shift & 0xff)) > 9) return false;
                    return true;
                }), "nothing stays behind the ball");
            }
        }
        check(ui.maze.moment() == Moment::Party && ui.maze.saved.best[level - 1], "the ball arrives");
        check(said.find("maze") != std::string::npos && takeHeard() == "H", "he is happy, and the board saves it");
        run(500);
        if (level == 1) snapshot("maze-party");
        run(2400);
        check(ui.maze.moment() == Moment::Won && ui.showingView(), "how long it took");
        if (level == 1) snapshot("maze-won");
    }
    tap(136, 282);
    run(600);
    check(ui.maze.moment() == Moment::Home && ui.maze.saved.level == 8, "back to the same level");
    snapshot("maze-best");
    said.clear();
    check(ui.maze.reached() == 9, "every finished level, and the next one");
    for (int i = 0; i < 7; ++i) tap(101, 176);
    check(ui.maze.saved.level == 1 && said.find("maze") != std::string::npos, "back to the first level");
    run(600);
    snapshot("maze-first");
    // Leaning from the very start, the ball rolls as soon as the maze is there.
    hold(.8f, 0);
    tap(202, 300);
    check(ui.leaning() && ui.maze.maze().rings == 2, "plays the first level");
    const auto first = ui.maze.maze();
    run(1300);
    check(std::hypot(ui.maze.maze().x - first.x, ui.maze.maze().y - first.y) > 8, "leaning from the start rolls the ball");
    ui.action(Action::Back);
    run(300);
    hold(0, 0);
    tap(202, 300);
    run(900);
    const auto calm = ui.maze.maze();
    hold(.04f, 0);
    run(1000);
    check(std::hypot(ui.maze.maze().x - calm.x, ui.maze.maze().y - calm.y) < 1.5f, "on a table the ball stays");
    hold(1, 0);
    run(400);
    check(ui.maze.maze().vx > 0 || ui.maze.maze().x > calm.x + 2, "leaned, it rolls");
    ui.action(Action::Back);
    run(600);
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(600);
    ui.maze.saved = {};
    ui.onSetting = nullptr;
    ui.onSound = nullptr;
    ui.device = false;
}
// The board: Fredo goes from hand to hand until he blows up.
template <class Snapshot> static void testPotato(Snapshot snapshot) {
    using Moment = fredo::Potato::Moment;
    using Event = fredo::Potato::Event;
    // How long a round lasts, how it ticks, and what the sensor does to it.
    auto burn = [](uint32_t seed, float shake, bool sensor, bool faster = false) {
        fredo::Potato p;
        uint32_t now = 1000, beat = now, first = 0, last = 0;
        p.play(now, seed);
        for (;; now += 17) {
            if (sensor) p.feel(now, shake * std::sin(now * .02f), 0, 1000);
            const auto event = p.advance(now);
            check(p.heat() >= 0 && p.heat() <= 1, "heat");
            if (event == Event::Boom) break;
            if (event == Event::None) continue;
            last = now - beat;
            if (!first) first = last;
            beat = now;
        }
        check(first > (faster ? 400u : 800u) && last < 260, "it ticks faster and faster");
        return now - 1000;
    };
    uint32_t least = UINT32_MAX, most = 0;
    for (uint32_t seed = 1; seed <= 300; ++seed) {
        const auto took = burn(seed * 2654435761u, 400, true);
        least = std::min(least, took), most = std::max(most, took);
    }
    check(least >= 14900 && least < 17000 && most > 43000 && most <= 45100, "a round lasts from 15 to 45 s, never the same");
    const auto passed = burn(7, 400, true);
    check(burn(7, 0, false) == passed, "without a sensor it burns as always");
    check(burn(7, 5, true) < passed * 3 / 4, "kept still, it hurries");
    check(burn(7, 2500, true, true) < passed / 2, "and shaken too");

    fredo::Robot robot(ui, [](const std::string &) {});
    ui.device = true;
    listen();
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            if (ui.shakable()) ui.shake(400 * std::sin(ticks * .02f), 0, 1000);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(34);
    };
    auto mood = [] { return std::string(Ui::expressionName(ui.expression())); };
    ui.action(Action::Menu);
    run(600);
    for (int i = 0; i < 9 && ui.selected() != 6; ++i) ui.action(ui.selected() < 6 ? Action::Next : Action::Previous);
    snapshot("potato-menu");
    ui.action(Action::Select);
    run(1200);
    snapshot("potato-home");
    takeHeard();
    tap(202, 290);
    check(ui.hot() && ui.screen() == Ui::Screen::Face && mood() == "playful", "the round starts on his face");
    run(900);
    snapshot("potato-warm");
    // Hands, messages and questions wait.
    tap(202, 202);
    ui.pointerDown(230, 400);
    ui.pointerMove(230, 200);
    ui.pointerUp(230, 200);
    robot.handle(R"({"type":"status","state":"thinking"})", ticks);
    robot.handle(R"({"type":"status","state":"idle"})", ticks);
    robot.handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    run(300);
    check(ui.hot() && ui.screen() == Ui::Screen::Face && !ui.showingView() && !robot.reading(), "nothing cuts a round");
    std::string sounds;
    bool startled = false, afraid = false;
    size_t sent = 0;
    int frames = 0;
    static Ui::Pixel kept[Ui::pixels];
    while (ui.potato.moment() == Moment::Burning && frames < 60 * 50) {
        const auto before = flushedPixels;
        run(17);
        sent += flushedPixels - before;
        ++frames;
        sounds += takeHeard();
        if (!startled && ui.potato.heat() > .55f) startled = mood() == "surprised", snapshot("potato-hot");
        if (!afraid && ui.potato.heat() > .9f) {
            afraid = mood() == "worried";
            snapshot("potato-red");
        }
        if (frames % 97 == 0) {
            std::copy(std::begin(panel), std::end(panel), kept);
            lv_obj_invalidate(lv_screen_active());
            lv_refr_now(nullptr);
            int left = 0; // of the rim, outside his head
            for (int i = 0; i < Ui::pixels; ++i)
                left += std::abs(int(fredo::unpack(panel[i]) >> 16) - int(fredo::unpack(kept[i]) >> 16)) > 24 && std::hypot(i % Ui::size - Ui::size / 2, i / Ui::size - Ui::size / 2) > Ui::size * .48f;
            check(!left, "nothing of the rim stays behind");
        }
    }
    check(startled && afraid, "he is startled, then afraid");
    check(sent / frames < Ui::pixels * 7 / 10, "mostly only his head is painted");
    check(sounds.rfind("tktk", 0) == 0 || sounds.rfind("ktkt", 0) == 0, "tick, tock");
    check(ui.potato.moment() == Moment::Boom && sounds.back() == 'B', "he blows up");
    run(80);
    snapshot("potato-burst");
    run(420);
    snapshot("potato-boom");
    run(1200);
    check(ui.potato.moment() == Moment::Over && ui.showingView() && ui.selected() == 6 && !robot.reading(), "whose turn it was");
    snapshot("potato-over");
    check(ui.potato.seconds() >= 14 && ui.potato.seconds() <= 46, "how long he lasted");
    run(2500);
    check(robot.reading(), "then the question that waited");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(900);
    check(ui.showingView() && ui.selected() == 6, "back to the result");
    takeHeard();
    tap(268, 290);
    check(ui.hot(), "another round");
    run(600);
    ui.action(Action::Back);
    run(900);
    check(!ui.hot() && ui.showingView() && ui.potato.moment() == Moment::Home, "the button leaves it");
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(600);
    ui.onSound = nullptr;
    ui.device = false;
}
// A card with a button of its own: a meeting that can be summarized.
template <class Snapshot> static void testCard(Snapshot snapshot) {
    using namespace fredo;
    static std::vector<std::string> sent;
    sent.clear();
    Robot robot(ui, [](const std::string &message) { sent.push_back(message); });
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    const auto card = [&](const char *title, const char *text, const char *action) {
        robot.handle(std::string(R"({"type":"inbox","items":[{"id":"meeting-1","kind":"show","source":"Fredo","title":")") + title + R"(","subtitle":")" + text + "\"" + action + "}]}", ticks);
    };
    const auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * k), int(y * k));
        ui.pointerUp(int(x * k), int(y * k));
        run(700);
    };
    card("Reunión lista", "10 min. «Resumir» le pasa el texto a quien te contesta. La transcripción está en ~/.fredo/meetings", R"(,"action":"Resumir")");
    run(700);
    robot.mailbox();
    run(700);
    snapshot("card-action");
    tap(275, 262);
    check(sent == std::vector<std::string>{R"({"type":"answer","id":"meeting-1","approved":true})"}, "the card's own button");
    // What agents write: marks the font has, and emojis it has not.
    check(fredo::readable("✅ Listo — 5 €, “sí” → no 🎉 más") == "Listo — 5 €, “sí” → no más", "an emoji leaves no box");
    check(fredo::readable("Hecho 🎉.") == "Hecho.", "nor a space before a mark");
    check(fredo::readable(R"({"text":"🚀 Va\n🚀 Ya","n":1})") == R"({"text":"Va\nYa","n":1})", "nor inside a message");
    card("✅ Listo — fredo", "1. ZONOS3 Ximena — Voz incluida en el modelo 🎉. • “Rápida” → 5 €", "");
    run(700);
    snapshot("card-marks");
    card("Resumiendo…", "Tarda un momento. Te aviso aquí.", "");
    run(700);
    snapshot("card-working");
    card("Resumen", R"(El lanzamiento pasa al lunes porque falta el pago. Marta lo termina mañana.\n\nDecisiones:\n- El lanzamiento pasa al lunes\n\nPendientes:\n- Terminar el pago (sáb, 26 dic, 15:00))", "");
    run(700);
    snapshot("card-summary");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(700);
}
// The apps that live on the board: what they show without the computer, and what they ask for.
template <class Snapshot> static void testApps(Snapshot snapshot) {
    using namespace fredo;
    static std::vector<std::string> asked;
    static bool online;
    online = true;
    // The two that it brings by itself, from what the services answer.
    const live::Get get = [](const std::string &url, std::string &body) {
        asked.push_back(url);
        if (!online) return false;
        if (url.find("coinbase") != std::string::npos) body = "[[7200,1,2,3,49412.6,9],[3600,1,2,3,50000,9],[0,1,2,3,49000,9]]";
        else if (url.find("ipwho") != std::string::npos) body = R"({"success":false})";
        else if (url.find("geojs") != std::string::npos) body = R"({"city":"Cúcuta","latitude":"7.89","longitude":"-72.5"})";
        else if (url.find("geocoding") != std::string::npos) body = R"({"generationtime_ms":1})";
        else body = R"({"current":{"time":"2026-12-25T10:15","temperature_2m":33.3,"relative_humidity_2m":47,"weather_code":61,"is_day":1},"daily":{"temperature_2m_max":[34.4],"temperature_2m_min":[23.6]}})";
        return true;
    };
    const std::string bitcoin = R"({"price":{"pair":"BTC-USD"}})", clima = R"({"weather":{}})", usage = R"({"usage":{}})";
    check(live::alone(bitcoin) && live::alone(clima) && !live::alone(usage), "what the board can do alone");
    const auto price = live::build(bitcoin, get, 0);
    check(price == R"({"root":"root","elements":{"root":{"type":"center","props":{"align":"center"},"children":["n0","n1","n2","n3","n4"]},"n0":{"type":"label","props":{"text":"Bitcoin · 24 horas"},"children":[]},"n1":{"type":"title","props":{"size":"lg","text":"$49.413"},"children":[]},"n2":{"type":"delta","props":{"value":0.8420408163},"children":[]},"n3":{"type":"sparkline","props":{"points":[49000,50000,49412.6],"fill":true},"children":[]},"n4":{"type":"label","props":{"text":"Coinbase"},"children":[]}}})", "the price");
    asked.clear();
    const auto weather = live::build(clima, get, 0);
    check(asked.size() == 3 && asked[2].find("latitude=7.89&longitude=-72.5&") != std::string::npos, "it finds where it is");
    check(weather.find(R"("value":33.3,"unit":"°C","sky":"rain","range":"24° a 34°")") != std::string::npos && weather.find("Máx. 34° · Mín. 24° · 47 %") != std::string::npos &&
          weather.find("Open-Meteo · 10:15") != std::string::npos, "the weather");
    asked.clear();
    check(live::build(R"({"weather":{"city":"São Tomé&x=1"}})", get, 0).find("No encontré") != std::string::npos && asked.size() == 1 &&
          asked[0].find("name=S%C3%A3o%20Tom%C3%A9%26x%3D1&") != std::string::npos, "a city that is not there");
    online = false;
    check(live::build(bitcoin, get, 0).empty() && live::build(clima, get, 0).empty(), "no internet, no view");
    check(live::ago(200) == "hace 3 min" && live::ago(3 * 3600 + 5) == "hace 3 h" && live::ago(90000) == "hace 1 día", "how long ago");

    static std::vector<std::string> sent;
    static std::string saved;
    static std::vector<std::string> wanted;
    sent.clear(), saved.clear(), wanted.clear();
    wallNow = 1798211999; // 2026-12-25T15:19:59Z
    ui.device = true;
    std::optional<Robot> robot;
    auto boot = [&] {
        robot.reset();
        robot.emplace(ui, [](const std::string &message) { sent.push_back(message); });
        robot->wall = [] { return wallNow; };
        robot->rememberApps(saved);
        robot->keepApps = [](const std::string &text) { saved = text; };
        robot->fetch = [](const std::string &id, const std::string &) { wanted.push_back(id); };
    };
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot->update(ticks);
            render(ticks + 17);
        }
    };
    const auto module = [](const char *id, const std::string &source, const std::string &view) {
        return std::string(R"({"id":")") + id + R"(","name":"App","updatedAt":"2026-12-25T15:19:00.741Z","source":)" + source + R"(,"view":)" + view + "}";
    };
    const std::string row = R"({"type":"row","props":{"rail":true,"press":true,"detail":"x","title":"x"},"children":[]})";
    const auto list = [&](const std::string &ids, const std::string &rows) {
        return R"({"id":"fredo-notas","name":"Notas","icon":"notebook-pen","updatedAt":"","view":{"root":"root","elements":{"root":{"type":"center","props":{},"children":["list"]},"list":{"type":"list","props":{"scrollable":true},"children":[)" + ids + "]}," + rows + "}}}";
    };
    const std::string both = list(R"("a","b")", "\"a\":" + row + ",\"b\":" + row), one = list(R"("a")", "\"a\":" + row);
    const std::string cuota = R"({"root":"root","elements":{"root":{"type":"title","props":{"text":"Quedan 40 %"},"children":[]}}})";
    const auto all = [&](const std::string &notes) {
        return R"({"type":"modules","modules":[)" + notes + "," + module("bitcoin", bitcoin, price) + "," + module("cuota", usage, cuota) + "]}";
    };
    boot();
    robot->handle(all(both), ticks);
    check(saved.find(R"("made":1798211940)") != std::string::npos, "it keeps them, and when they were made");
    // Turned off and on without the computer: they are all there.
    boot();
    check(robot->saved() == 3, "the apps are still there");
    robot->openModule(1);
    run(700);
    check(wanted.empty(), "a minute old is new enough");
    wallNow += 3 * 3600;
    run(61000);
    check(wanted == std::vector<std::string>{"bitcoin"}, "then it asks for the newest, once");
    robot->fresh("bitcoin", "");
    run(30100);
    snapshot("apps-old");
    check(wanted.size() == 2, "it tries again");
    std::string now = price;
    now.replace(now.find("49412.6"), 7, "61234.5");
    robot->fresh("bitcoin", now);
    run(700);
    snapshot("apps-fresh");
    check(saved.find("61234.5") != std::string::npos && saved.find(R"("made":)" + std::to_string(wallNow)) != std::string::npos, "and keeps it");
    // The computer comes with an older one.
    robot->handle(all(both), ticks);
    check(saved.find("61234.5") != std::string::npos, "the newest stays");
    robot->handle(R"({"type":"offline"})", ticks);
    robot->openModule(2);
    run(700);
    snapshot("apps-computer");
    check(robot->inModule(), "one that needs the computer says so");
    // A note deleted without it: it leaves now, and the computer hears of it later.
    robot->openModule(0);
    run(700);
    const auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * k), int(y * k));
        ui.pointerUp(int(x * k), int(y * k));
        run(700);
    };
    snapshot("apps-notes");
    tap(230, 230);
    snapshot("apps-note");
    tap(268, 234);
    check(saved.find(R"("forgotten":["b"])") != std::string::npos && saved.find(R"("children":["a"])") != std::string::npos, "it leaves the list");
    boot();
    sent.clear();
    robot->handle(all(both), ticks);
    check(sent == std::vector<std::string>{R"({"type":"forget","id":"b"})"} && saved.find(R"("children":["a"])") != std::string::npos, "told when it comes back");
    robot->handle(all(one), ticks);
    check(saved.find(R"("forgotten":[])") != std::string::npos && sent.size() == 1, "and that is all");
    // Routines: the same, with more to do to each. The longest texts, to measure it at its worst.
    const auto turns = [&](const std::vector<std::string> &keys) {
        std::string ids, rows;
        for (auto &key : keys) {
            const bool repeat = key.size() > 2;
            ids += (ids.empty() ? "\"" : ",\"") + key + "\"";
            rows += ",\"" + key + R"(":{"type":"row","props":{"rail":true,"press":true,"title":"Cancelar la línea del teléfono","detail":")" +
                    (repeat ? "Tienes dos reuniones: a las 10:00 y a las 15:30." : "Piden una foto del documento para confirmar que eres el titular de la línea, y que digas a las 15:30 si quieres guardar el número o perderlo.") +
                    R"(","subtitle":")" + (key[0] == 'p' ? "En pausa" : "De lunes a viernes") + (repeat ? R"(","time":"08:00")" : R"(","icon":"rotate-ccw")") + R"(},"children":[]})";
        }
        return R"({"type":"modules","modules":[{"id":"fredo-rutinas","name":"Rutinas","icon":"refresh-cw","updatedAt":"","view":{"root":"root","elements":{"root":{"type":"center","props":{},"children":["list"]},"list":{"type":"list","props":{"scrollable":true},"children":[)" + ids + "]}" + rows + "}}}]}";
    };
    const std::string twenty = turns({"g1", "r2.n", "e3", "p4", "g5", "g6", "g7", "g8", "g9", "ga", "gb", "gc", "gd", "ge", "gf", "gh", "gi", "gj", "gk", "gl"});
    const auto told = [&](const char *act, const char *id) { return std::string(R"({"type":"routine","act":")") + act + R"(","id":")" + id + "\"}"; };
    const auto kept = [&](const char *text) { return saved.find(text) != std::string::npos; };
    sent.clear();
    robot->handle(twenty, ticks);
    robot->openModule(0);
    run(700);
    snapshot("routines");
    if (getenv("FREDO_TIMES")) {
        // Opening one reads the whole list again: twenty, as long as they come.
        double worst = 0;
        for (int i = 0; i < 20; ++i) {
            robot->openModule(0);
            run(700);
            ui.pointerDown(int(230 * k), int(145 * k));
            const auto begin = std::chrono::steady_clock::now();
            ui.pointerUp(int(230 * k), int(145 * k));
            run(17);
            worst = std::max(worst, std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count());
        }
        std::printf("TIMES a routine opens, of twenty     %.2f ms\n", worst);
        robot->openModule(0);
        run(700);
    }
    tap(230, 145);
    snapshot("routine");
    tap(268, 288);
    check(sent == std::vector<std::string>{told("now", "1")} && kept(R"("b1")") && kept(R"("orders":[])"), "looks at it now, and that is not kept for later");
    robot->handle(twenty, ticks);
    run(700);
    snapshot("routine-again");
    sent.clear();
    tap(136, 288);
    check(sent == std::vector<std::string>{told("pause", "1")} && kept(R"("p1")") && kept(R"({"act":"pause","id":"1"})"), "paused, and still open with what is new");
    snapshot("routine-paused");
    ui.action(Action::Back);
    run(700);
    check(robot->inModule(), "back goes to the list first");
    snapshot("routines-back");
    robot->handle(R"({"type":"offline"})", ticks);
    run(700);
    sent.clear();
    tap(230, 145);
    snapshot("routine-away");
    tap(268, 288);
    check(kept(R"({"act":"resume","id":"1"})") && kept(R"("g1")") && !kept(R"("act":"pause")"), "only the last thing they did counts");
    ui.action(Action::Back);
    run(700);
    tap(230, 217);
    snapshot("routine-reminder");
    tap(202, 288);
    check(kept(R"({"act":"pause","id":"2"})") && kept(R"("p2.n")"), "one that only reminds");
    tap(136, 288);
    check(kept(R"({"act":"forget","id":"2"})") && !kept(R"("p2.n")"), "deleted without the computer");
    boot();
    check(kept(R"({"act":"forget","id":"2"})"), "kept while turned off");
    sent.clear();
    robot->handle(twenty, ticks);
    check(sent == std::vector<std::string>{told("resume", "1"), told("forget", "2")} && !kept(R"("r2.n")"), "told when it comes back");
    robot->handle(turns({"g1"}), ticks);
    check(kept(R"("orders":[])") && sent.size() == 2, "and that is all");
    robot->openModule(0);
    run(700);
    tap(230, 230);
    robot->handle(turns({"g5"}), ticks);
    run(700);
    check(robot->inModule(), "the open one is gone: the list");
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(700);
    robot.reset();
    ui.device = false;
}
// The meeting recorder: the host records, and this shows how it goes.
template <class Snapshot> static void testRecorder(Snapshot snapshot) {
    using End = Ui::Recorder::End;
    static std::string asked;
    asked.clear();
    static std::vector<std::string> sent;
    sent.clear();
    fredo::Robot robot(ui, [](const std::string &message) { sent.push_back(message); });
    ui.device = true;
    ui.onRecord = [](bool on) { asked += on ? '1' : '0'; };
    listen();
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        run(300);
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(700);
    };
    ui.setRecorder({.on = false, .room = 2 * 3600 + 47 * 60});
    ui.showRecorder();
    run(1200);
    snapshot("recorder-home");
    tap(202, 280);
    check(asked == "1", "it asks to record");
    ui.setRecorder({.on = true, .room = 9000});
    takeHeard();
    // A voice, with its pauses.
    auto talk = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            const float t = ticks * .001f;
            ui.hear(std::fmod(t, 7.f) < 5.4f ? .55f + .45f * std::sin(t * 2.1f) : .08f);
            run(17);
        }
    };
    talk(3000);
    snapshot("recorder-on");
    check(!ui.resting(ticks), "the time shows for a moment");
    run(3000);
    check(ui.resting(ticks), "then the screen may go off");
    check(takeHeard().empty(), "in silence");
    // A question shows, without a sound, and the recording goes on below.
    robot.handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    check(!ui.resting(ticks), "a question turns the screen on");
    run(1200);
    snapshot("recorder-question");
    talk(20000);
    check(!ui.resting(ticks) && robot.reading() && takeHeard().empty(), "time to answer it, in silence");
    run(12000);
    check(ui.resting(ticks), "but not forever");
    ui.wake();
    check(robot.reading(), "and it is still there");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(600);
    check(ui.showingView() && ui.selected() == 9, "back to the recording");
    // Out of the app it goes on, with its time.
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(1200);
    check(ui.screen() == Ui::Screen::Face && ui.recorder().on, "it goes on elsewhere");
    snapshot("recorder-face");
    ui.wake();
    run(1200);
    check(ui.selected() == 9 && ui.showingView(), "waking him shows it");
    talk(6000);
    snapshot("recorder-long");
    ui.setRecorder({.on = true, .room = 599});
    check(!ui.resting(ticks), "little room turns the screen on");
    run(700);
    snapshot("recorder-low");
    tap(202, 272);
    check(asked == "10", "it asks to end");
    ui.setRecorder({.on = false, .room = 9000, .waiting = 1, .end = End::Saved});
    run(700);
    snapshot("recorder-saved");
    ui.setRecorder({.on = false, .room = 9000, .waiting = 1, .end = End::Saved, .sent = 4});
    run(700);
    ui.setRecorder({.on = false, .room = 9000, .waiting = 1, .end = End::Saved, .sent = 62});
    run(700);
    snapshot("recorder-sending");
    ui.setRecorder({.on = false, .room = 9600, .end = End::Saved});
    run(700);
    snapshot("recorder-there");
    ui.setRecorder({.on = true, .room = 60});
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(900);
    ui.setRecorder({.on = false, .room = 0, .waiting = 2, .end = End::Full});
    run(1200);
    check(ui.selected() == 9 && ui.showingView(), "he says why it ended by itself");
    snapshot("recorder-full");
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(700);
    // His own new version: the same rim, and each step only changes the number.
    auto ring = [&](const char *id, double value, const char *label) {
        check(robot.handle(("{\"type\":\"ring\",\"id\":\"" + std::string(id) + "\",\"value\":" + std::to_string(value) + ",\"label\":\"" + label + "\"}").c_str(), ticks), "a ring");
    };
    auto lit = [] { return std::accumulate(std::begin(panel), std::end(panel), 0ull, [](auto sum, auto c) { return sum + (c & 31) + (c >> 5 & 63) + (c >> 11); }); };
    for (const char *id : {"update-1", "agent-1"}) {
        ring(id, .61, "Actualizando");
        run(1200);
        const auto before = lit();
        static uint16_t old[Ui::pixels];
        std::copy(std::begin(panel), std::end(panel), old);
        ring(id, .62, "Actualizando");
        render(ticks + 17);
        check(lit() > before * 9 / 10, "one more percent does not blink");
        check(!std::equal(std::begin(panel), std::end(panel), old), "and it shows");
        run(700);
        snapshot(*id == 'u' ? "update-going" : "ring-going");
    }
    ring("update-1", 1, "Reiniciando");
    run(1200);
    snapshot("update-done");
    ui.action(Action::Back);
    run(700);
    ui.setRecorder({});
    ui.onRecord = nullptr;
    ui.onSound = nullptr;
    ui.device = false;
}
// ORBIT: the rules alone first, then the whole game on the screen.
template <class Snapshot> static void testOrbit(Snapshot snapshot) {
    using fredo::Orbit;
    using Moment = Orbit::Moment;
    // As far as `ms` of game, painting every `each`.
    auto go = [](Orbit &o, uint32_t &now, uint32_t ms, uint32_t each = 17) {
        unsigned events = 0;
        for (const uint32_t end = now + ms; now < end;) {
            now += each;
            events |= o.advance(now);
        }
        return events;
    };
    auto begin = [&](uint32_t &now, uint32_t seed, bool touch) {
        Orbit o;
        o.saved.touch = touch;
        o.play(now, seed);
        go(o, now, 1836);
        check(o.moment() == Moment::Play, "three, two, one");
        return o;
    };
    // Someone who looks ahead: goes where the next meteor is not.
    auto pilot = [](Orbit &o) {
        const Orbit::Body *near = nullptr;
        for (int i = 0; i < Orbit::bodies; ++i) {
            const auto &b = o.all()[i];
            if (b.live && !b.crystal && b.ahead > -.12f && (!near || b.ahead < near->ahead)) near = &b;
        }
        return near && near->ahead < 1.f ? !near->lane : o.lane();
    };
    uint32_t now = 1000;
    {
        Orbit o = begin(now, 3, true);
        const auto start = o.energy();
        go(o, now, 1000);
        check(o.energy() < start - 4 && o.energy() > start - 6, "energy goes down with time");
        check(!(o.press(202, 202 - 92) & Orbit::Boost) && o.lane() == 1, "a tap changes the orbit");
        go(o, now, 120);
        check(o.radius() > 93 && o.radius() < 145, "it glides from one to the other");
        go(o, now, 350);
        check(std::abs(o.radius() - 146) < 2, "and gets there");
        const float before = o.energy(), speed = o.speed();
        check(o.press(202, 202) == Orbit::Boost && std::abs(o.energy() - before + Orbit::boostCost) < .1f && o.speed() > speed * 1.5f, "the planet gives a boost, for energy");
        check(!o.press(202, 202), "one at a time");
        check(o.press(202, 28) == Orbit::Pause && !o.press(8, 202), "the score pauses, and the hand on the rim does nothing");
    }
    {
        // Points: a lap, a crystal and a meteor left behind.
        Orbit o = begin(now, 5, true);
        go(o, now, 1500);
        o.place(true, 0, .5f);
        o.place(false, 1, .6f);
        const uint32_t points = o.score();
        const float energy = o.energy();
        const auto events = go(o, now, 700);
        check(events & Orbit::Crystal && o.energy() > energy + 3, "a crystal gives energy");
        check(o.score() == points + Orbit::crystalPoints + Orbit::dodgePoints, "points for the crystal and for the meteor left behind");
        Orbit lap = begin(now, 5, true);
        for (int i = 0; i < 1000 && !lap.laps(); ++i) {
            if (lap.lane() != pilot(lap)) lap.press(202, 110);
            go(lap, now, 17);
        }
        check(lap.laps() == 1 && lap.score() >= uint32_t(Orbit::lapPoints) && lap.speed() > 1.4f, "a lap gives points and goes faster");
    }
    {
        // Collisions: on its orbit, on the other one, and with the boost.
        Orbit hit = begin(now, 7, true), miss = hit, smash = hit;
        uint32_t a = now, b = now, c = now;
        hit.place(true, 0, .3f), hit.place(false, 0, .7f), miss.place(false, 1, .5f), smash.place(false, 0, .5f);
        smash.press(202, 202);
        check(go(hit, a, 600) & Orbit::Crashed && hit.moment() == Moment::Crash, "a meteor on its orbit ends the game");
        check(!(go(miss, b, 600) & Orbit::Crashed), "on the other one it passes by");
        check(go(smash, c, 600) == Orbit::Smash, "the boost goes through it");
        check(hit.record() && hit.saved.record == hit.score() && go(hit, a, 1300) & Orbit::Finished && hit.moment() == Moment::Over, "the result, and the record");
        const uint32_t best = hit.saved.record = 100;
        hit.play(a, 9);
        check(hit.saved.record == best && hit.saved.touch && !hit.score(), "another game keeps the record");
    }
    {
        // The same game at 60, 30 and 20 frames per second.
        float angle[3], energy[3];
        const uint32_t each[] = {10, 30, 50};
        for (int i = 0; i < 3; ++i) {
            Orbit o;
            o.saved.touch = 1;
            uint32_t at = 0;
            o.play(at, 11);
            go(o, at, 1800, each[i]);
            const uint32_t from = at;
            while (at - from < 3000) go(o, at, each[i], each[i]);
            angle[i] = o.angle(), energy[i] = o.energy();
        }
        check(std::abs(angle[0] - angle[1]) < .1f && std::abs(angle[0] - angle[2]) < .1f && std::abs(energy[0] - energy[2]) < .3f, "the speed does not depend on the frames");
    }
    {
        // Leaning, from however it was held: flat, tilted as in a hand, or upright.
        for (const float held : {0.f, .7f, 1.3f}) {
            Orbit o;
            o.play(now, 13);
            auto lean = [&](float right, float down, uint32_t ms, float noise = 0) {
                for (const uint32_t end = now + ms; now < end;) {
                    const float n = noise * ((now / 17) % 2 ? 1 : -1), a = held + down + n;
                    o.lean(std::sin(right + n), std::cos(right) * std::sin(a), std::cos(right) * std::cos(a));
                    go(o, now, 17);
                }
            };
            lean(0, 0, 1850);
            check(o.moment() == Moment::Play && !o.touching() && o.lane() == 0, "it learns how it is held");
            lean(.03f, .03f, 300, .04f);
            check(o.lane() == 0, "a trembling hand changes nothing");
            // Towards the ship, wherever it is; then away from it.
            const float out = o.angle() + .2f;
            lean(.25f * std::cos(out), .25f * std::sin(out), 200);
            check(o.lane() == 1, "towards the ship is outwards");
            lean(0, 0, 200);
            check(o.lane() == 1, "level, it stays");
            const float in = o.angle() + .2f;
            lean(-.25f * std::cos(in), -.25f * std::sin(in), 200);
            check(o.lane() == 0, "away from it, inwards");
        }
        // One gesture, one change: the ship turns under a lean that is held, and a hand
        // that comes back to level goes a little past it.
        int again = 0, rebound = 0, back = 0;
        for (uint32_t seed = 1; seed <= 12; ++seed) {
            for (const bool hold : {true, false}) {
                Orbit o;
                o.play(now, seed);
                auto lean = [&](float amount, float to, uint32_t ms) {
                    for (const uint32_t end = now + ms; now < end;) {
                        const float right = amount * std::cos(to), down = amount * std::sin(to);
                        o.lean(right, down, std::sqrt(1 - right * right - down * down));
                        go(o, now, 17);
                    }
                };
                lean(0, 0, 1850 + seed * 40);
                const float to = o.angle() + .2f;
                lean(.3f, to, 200);
                check(o.lane() == 1, "the gesture changes the orbit");
                if (hold) {
                    lean(.3f, to, 1600);
                    again += o.lane() != 1;
                } else {
                    lean(-.1f, to, 120);
                    lean(0, 0, 300);
                    rebound += o.lane() != 1;
                    lean(-.3f, o.angle() + .2f, 200);
                    back += o.lane() == 0;
                }
            }
        }
        std::printf("ORBIT: of 12, %d change again while held, %d with the rebound, %d come back when asked\n", again, rebound, back);
        check(!again && !rebound && back == 12, "one gesture, one change");
    }
    {
        // A real hand: it never comes back to exactly level, goes past it, trembles, and leans
        // only more or less towards the ship. Every gesture counts, and nothing else does.
        int missed = 0, unasked = 0, gestures = 0;
        uint32_t dice = 99;
        auto any = [&](float from, float to) {
            dice ^= dice << 13, dice ^= dice >> 17, dice ^= dice << 5;
            return from + (to - from) * float(dice >> 8) / float(1 << 24);
        };
        for (int person = 0; person < 200; ++person) {
            fredo::Tilt tilt;
            const float turning = any(1.35f, 2.5f), posture = any(0, 1.2f);
            float x = 0, y = 0, angle = any(0, 6.28f);
            int lane = 0;
            tilt.learn(true);
            // Moves the hand there in `time` seconds. How many times the orbit changed.
            auto move = [&](float toX, float toY, float time) {
                const float fromX = x, fromY = y;
                int changes = 0;
                const int steps = int(time * 120);
                for (int i = 1; i <= steps; ++i) {
                    x = fromX + (toX - fromX) * i / steps, y = fromY + (toY - fromY) * i / steps;
                    if (i % 2) { // the sensor is read once a frame
                        const float right = x + any(-.015f, .015f), a = posture + y + any(-.015f, .015f);
                        tilt.feel(std::sin(right), std::cos(right) * std::sin(a), std::cos(right) * std::cos(a));
                    }
                    tilt.advance(1 / 120.f);
                    angle += turning / 120;
                    if (const int to = tilt.gesture(angle, 1 / 120.f); to && (to > 0) != lane) lane = to > 0, ++changes;
                }
                return changes;
            };
            move(0, 0, 1.8f);
            tilt.learn(false);
            for (int i = 0; i < 20; ++i, ++gestures) {
                const int want = !lane;
                const float size = any(.2f, .4f), in = any(.08f, .7f), hold = any(.1f, .9f);
                const float to = angle + turning * in * .5f + any(-.6f, .6f) + (want ? 0 : 3.14159f);
                int changes = move(size * std::cos(to), size * std::sin(to), in) + move(x, y, .1f);
                if (lane != want) ++missed;
                changes = move(x, y, hold);
                // Back, a little past, and to rest somewhere near level.
                changes += move(-.25f * size * std::cos(to), -.25f * size * std::sin(to), any(.1f, .25f));
                changes += move(any(-.06f, .06f), any(-.06f, .06f), .15f) + move(x, y, any(.15f, .7f));
                unasked += changes > 0;
            }
        }
        std::printf("ORBIT: of %d gestures of a clumsy hand, %d missed and %d changed twice\n", gestures, missed, unasked);
        check(missed * 100 < gestures * 2 && unasked * 100 < gestures * 2, "a real hand is understood");
    }
    {
        // Fair: whoever looks ahead lasts. And it always ends.
        int longest = 0, shortest = 1000, crashes = 0;
        for (uint32_t seed = 1; seed <= 200; ++seed) {
            Orbit o = begin(now, seed * 2654435761u, true);
            int frames = 0, bodies = 0;
            for (; o.moment() == Moment::Play && frames < 60 * 180; ++frames) {
                if (o.lane() != pilot(o)) o.press(202, 110);
                go(o, now, 17);
                bodies = std::max(bodies, int(std::count_if(o.all(), o.all() + Orbit::bodies, [](auto &b) { return b.live; })));
            }
            check(bodies < Orbit::bodies, "there is room for all of them");
            crashes += o.energy() > 0 && frames < 60 * 180;
            longest = std::max(longest, frames / 60), shortest = std::min(shortest, frames / 60);
        }
        std::printf("ORBIT: a careful pilot lasts from %d to %d s, %d of 200 crash\n", shortest, longest, crashes);
        check(!crashes && shortest >= 60 && longest < 180, "every meteor can be dodged, and it still ends");
        Orbit idle = begin(now, 21, true);
        int frames = 0;
        while (idle.moment() == Moment::Play && ++frames < 60 * 60) go(idle, now, 17);
        check(frames < 60 * 30, "without doing anything it ends");
    }

    static std::string said;
    fredo::Robot robot(ui, [](const std::string &) {});
    ui.device = true;
    ui.onSetting = [](const char *key, int, double, void *) { said += key; };
    listen();
    float right = 0, down = 0;
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            if (ui.leaning()) ui.lean(right, down + .5f, .87f);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(34);
    };
    ui.action(Action::Menu);
    run(600);
    for (int i = 0; i < 9 && ui.selected() != 7; ++i) ui.action(ui.selected() < 7 ? Action::Next : Action::Previous);
    snapshot("orbit-menu");
    ui.action(Action::Select);
    run(1500);
    snapshot("orbit-home");
    said.clear();
    tap(202, 350);
    check(ui.orbit.saved.touch && said == "orbit" && !ui.flying(), "how to play");
    tap(202, 350);
    check(!ui.orbit.saved.touch, "and back");
    tap(202, 210);
    check(ui.flying() && ui.leaning(), "the game starts");
    run(700);
    snapshot("orbit-ready");
    run(1400);
    check(ui.orbit.moment() == Moment::Play && !ui.orbit.touching(), "with the sensor");
    auto survive = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end && ui.orbit.moment() == Moment::Play;) {
            const int to = pilot(ui.orbit);
            const float a = ui.orbit.angle() + .1f, lean = to == ui.orbit.lane() ? 0 : to ? .3f : -.3f;
            right = lean * std::cos(a), down = lean * std::sin(a);
            run(17);
        }
        right = down = 0;
    };
    survive(4000);
    snapshot("orbit-play");
    check(ui.orbit.score() > 0, "it scores");
    ui.pointerDown(233, 233);
    ui.pointerUp(233, 233);
    check(ui.orbit.boosting(), "a tap is a boost, as the finger lands");
    survive(300);
    snapshot("orbit-boost");
    // A question covers the game, which counts down again.
    robot.handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    run(700);
    const float where = ui.orbit.angle();
    check(!ui.flying() && ui.showingView(), "a question covers the game");
    run(2000);
    check(ui.orbit.angle() == where, "the ship waits");
    ui.action(Action::Back);
    run(100);
    check(ui.flying() && ui.orbit.moment() == Moment::Ready, "and it counts down again");
    snapshot("orbit-badge");
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    const auto points = ui.orbit.score();
    ui.action(Action::Back);
    run(700);
    check(!ui.flying() && ui.showingView(), "the button pauses it");
    snapshot("orbit-pause");
    tap(268, 270);
    check(ui.flying() && ui.orbit.score() == points, "and it goes on");
    run(1900);
    tap(202, 28);
    run(600);
    check(ui.showingView(), "so does a tap on the score");
    tap(268, 270);
    run(1900);
    said.clear();
    takeHeard();
    for (int i = 0; i < 60 * 40 && ui.orbit.moment() == Moment::Play; ++i) {
        run(17);
        if (ui.orbit.moment() == Moment::Play) ui.orbit.place(false, ui.orbit.lane(), .4f);
    }
    run(120);
    snapshot("orbit-crash");
    check(ui.orbit.moment() == Moment::Crash && said == "orbit" && takeHeard().find('B') != std::string::npos, "it crashes, and the board saves the record");
    run(1300);
    check(ui.orbit.moment() == Moment::Over && !ui.showingView(), "the result");
    run(800);
    snapshot("orbit-over");
    tap(202, 262);
    check(ui.flying() && !ui.orbit.score(), "again");
    run(400);
    ui.action(Action::Back);
    run(500);
    tap(136, 270);
    check(ui.orbit.moment() == Moment::Home && !ui.flying(), "leaves to its first page");
    run(500);
    snapshot("orbit-record");
    ui.action(Action::Back);
    ui.action(Action::Back);
    run(600);
    ui.orbit.saved = {};
    ui.onSetting = nullptr;
    ui.onSound = nullptr;
    ui.device = false;
}
// "Ver más": a long message follows the finger, and a flick carries it on.
template <class Snapshot> static void testLongText(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &) {});
    std::string words;
    for (int i = 1; i <= 60; ++i) words += "Paso " + std::to_string(i) + ": revisé el módulo y corregí la configuración. ";
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    static fredo::View mail;
    check(mail.load(R"({"root":"r","elements":{"r":{"type":"center","props":{},"children":["t"]},"t":{"type":"title","props":{"text":"Mensaje"},"children":[]}}})", ticks), "loads");
    ui.showView(mail);
    run(700);
    mail.expand(words.c_str());
    check(mail.expanded(), "the full text opens");
    run(500);
    snapshot("long-text");
    static Ui::Pixel before[Ui::pixels];
    auto keep = [&] { std::copy(std::begin(panel), std::end(panel), before); };
    // Only the text's rows: his eyes move on their own.
    constexpr int text = int(110 * fredo::k) * Ui::size;
    auto moved = [&] { return !std::equal(std::begin(panel) + text, std::end(panel), before + text); };
    // A slow drag is not a tap.
    keep();
    ui.pointerDown(int(202 * fredo::k), int(250 * fredo::k));
    for (int y = 250; y > 200; y -= 2) {
        ui.pointerMove(int(202 * fredo::k), int(y * fredo::k));
        run(17);
    }
    run(200);
    ui.pointerUp(int(202 * fredo::k), int(200 * fredo::k));
    check(mail.expanded() && moved(), "dragging slowly scrolls");
    keep();
    run(300);
    check(!moved(), "and it stays where the finger left it");
    // A flick.
    ui.pointerDown(int(202 * fredo::k), int(280 * fredo::k));
    for (int y = 280; y > 180; y -= 20) {
        ui.pointerMove(int(202 * fredo::k), int(y * fredo::k));
        run(17);
    }
    ui.pointerUp(int(202 * fredo::k), int(180 * fredo::k));
    run(34);
    keep();
    run(100);
    check(moved(), "a flick goes on by itself");
    run(2500);
    keep();
    run(200);
    check(!moved(), "until it stops");
    snapshot("long-text-down");
    ui.scroll(100000);
    run(2500);
    snapshot("long-text-end");
    ui.pointerDown(int(202 * fredo::k), int(200 * fredo::k));
    ui.pointerUp(int(202 * fredo::k), int(200 * fredo::k));
    run(300);
    check(!mail.expanded(), "a tap closes it");
    for (int i = 0; i < 4 && ui.screen() != Ui::Screen::Face; ++i) ui.action(Action::Back);
    run(600);
}
// The menu of the board, with more rows than fit.
template <class Snapshot> static void testMenuScroll(Snapshot snapshot) {
    ui.device = true;
    auto run = [](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) render(ticks + 17);
    };
    // The chosen app's ring, over the three discs of the middle row.
    auto marked = [&] {
        for (int y = 183; y < 193; ++y)
            for (int x : {136, 247, 358})
                if (panel[y * size + x] == fredo::pack(fredo::paper)) return true;
        return false;
    };
    // From one height to another, in some moves; the last one may come only with the release.
    auto swipe = [&](int from, int to, int moves, uint32_t each) {
        ui.pointerDown(247, from);
        run(17);
        for (int i = 1; i <= moves; ++i) {
            ui.pointerMove(247, from + (to - from) * i / moves);
            run(each);
        }
        ui.pointerUp(247, to);
        run(1200);
        check(ui.screen() == Ui::Screen::Menu, "a swipe opens no app");
    };
    for (int i = 0; i < 4 && ui.screen() != Ui::Screen::Face; ++i) ui.action(Action::Back);
    run(600);
    ui.action(Action::Menu);
    run(1200);
    ui.scroll(-1000);
    run(1200);
    const int top = ui.selected();
    check(!marked(), "the wheel leaves no app marked");
    swipe(300, 180, 6, 17);
    check(ui.selected() == top + 3 && !marked(), "a swipe moves a row and marks no app");
    snapshot("menu-scrolled");
    ui.action(Action::Next);
    run(400);
    check(ui.selected() == top + 3 && marked(), "the first key shows where it is");
    swipe(200, 235, 5, 60);
    check(ui.selected() == top, "a short and slow swipe moves a row too");
    swipe(300, 200, 0, 0);
    check(ui.selected() == top + 3, "and one so quick that no move was seen");
    swipe(200, 214, 3, 60);
    check(ui.selected() == top + 3, "a trembling finger does not");
    ui.scroll(-1000);
    run(1200);
    snapshot("menu-icons");
    ui.scroll(1000);
    run(1200);
    snapshot("menu-icons-end");
    ui.scroll(-1000);
    // As a list, with names.
    ui.menuList = true;
    run(1200);
    ui.action(Action::Next);
    run(400);
    snapshot("menu-list");
    ui.scroll(-1000);
    run(1200);
    swipe(300, 180, 6, 17);
    check(ui.selected() > 1, "the list scrolls");
    snapshot("menu-list-scrolled");
    ui.scroll(2000);
    run(1200);
    snapshot("menu-list-end");
    ui.scroll(-2000);
    run(1200);
    ui.pointerDown(int(260 * fredo::k), int(160 * fredo::k)); // the second app, on its name
    ui.pointerUp(int(260 * fredo::k), int(160 * fredo::k));
    run(1200);
    check(ui.screen() == Ui::Screen::App && ui.selected() == 1, "a name opens its app");
    ui.action(Action::Back);
    run(600);
    ui.menuList = false;
    ui.action(Action::Back);
    run(1200);
    ui.device = false;
}
template <class Snapshot> static void testBattery(Snapshot snapshot) {
    fredo::Robot robot(ui, [](const std::string &) {});
    ui.device = true;
    static std::string said;
    ui.onSetting = [](const char *key, int, double value, void *) { said += key + std::to_string(int(value)) + " "; };
    auto run = [&](uint32_t ms) {
        for (const uint32_t end = ticks + ms; ticks < end;) {
            robot.update(ticks);
            render(ticks + 17);
        }
    };
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
        run(600);
    };
    auto face = [&] {
        for (int i = 0; i < 4 && ui.screen() != Ui::Screen::Face; ++i) ui.action(Action::Back);
        run(600);
    };
    face();
    ui.setBattery({72, false, false});
    run(100);
    check(!ui.showingView(), "the first reading says nothing");
    // A swipe down the face opens the panel.
    auto swipe = [&](int x0, int y0, int x1, int y1) {
        ui.pointerDown(int(x0 * fredo::k), int(y0 * fredo::k));
        for (int i = 1; i <= 6; ++i) {
            ui.pointerMove(int((x0 + (x1 - x0) * i / 6) * fredo::k), int((y0 + (y1 - y0) * i / 6) * fredo::k));
            run(17);
        }
        ui.pointerUp(int(x1 * fredo::k), int(y1 * fredo::k));
        run(700);
    };
    ui.setWifi(Ui::Wifi::Connected, "Mi casa", "");
    for (int i = 0; i < 6; ++i) { // a tickle ends anywhere
        ui.pointerDown(int(202 * fredo::k), int(150 * fredo::k));
        for (int y : {150, 230, 150, 230, 150, 230}) {
            ui.pointerMove(int(202 * fredo::k), int(y * fredo::k));
            run(60);
        }
        ui.pointerUp(int(202 * fredo::k), int(230 * fredo::k));
        run(100);
        check(!ui.showingView(), "tickles do not open the panel");
    }
    run(5000);
    swipe(202, 120, 208, 260);
    check(ui.showingView(), "the panel opens");
    snapshot("panel");
    said.clear();
    const bool sound = ui.soundOn;
    tap(112, 146);
    check(ui.soundOn != sound && ui.showingView(), "sound");
    snapshot("panel-muted");
    tap(112, 146);
    check(ui.soundOn == sound, "sound again");
    const int bright = ui.brightness;
    swipe(300, 248, 200, 248);
    check(ui.brightness < bright && ui.brightness >= 10, "brightness");
    snapshot("panel-brightness");
    const int loud = ui.volume;
    swipe(290, 308, 190, 308);
    check(ui.soundOn && ui.volume < loud + 40 && ui.volume >= 10 && ui.volume < 70, "volume");
    snapshot("panel-volume");
    swipe(190, 308, 90, 308);
    check(!ui.soundOn && ui.volume >= 10, "all the way down is silence");
    snapshot("panel-silence");
    tap(112, 146);
    check(ui.soundOn, "and the button brings it back");
    ui.volume = loud;
    ui.brightness = bright;
    ui.setBattery({12, false, false});
    run(200);
    snapshot("panel-low");
    swipe(202, 330, 202, 230);
    run(300);
    check(ui.showingView(), "the low battery warning waited for it");
    ui.action(Action::Back);
    run(600);
    ui.setBattery({72, true, true});
    run(4500);
    ui.setBattery({72, false, false});
    check(!ui.showingView() && ui.screen() == Ui::Screen::Face, "back on the face");
    swipe(202, 120, 202, 260);
    tap(202, 146);
    check(ui.resting(ticks) && !ui.showingView(), "asleep right away");
    ui.wake();
    check(!ui.resting(ticks), "until something wakes him");
    ui.sleepNow();
    run(300);
    check(ui.resting(ticks), "the button's press does the same");
    ui.use();
    check(!ui.resting(ticks), "and another one wakes him");
    run(600);
    swipe(202, 120, 202, 260);
    tap(292, 146);
    check(ui.showingView() && ui.selected() == 3, "settings");
    face();
    ui.action(Action::Menu);
    run(1200);
    ui.setBattery({72, true, true});
    run(900);
    check(ui.showingView(), "plugged in, it shows how it charges");
    snapshot("battery-charging");
    run(3000);
    check(!ui.showingView() && ui.screen() == Ui::Screen::Menu, "and goes back to the menu");
    face();
    ui.setBattery({16, false, false});
    run(300);
    check(!ui.showingView(), "not low yet");
    ui.setBattery({15, false, false});
    run(900);
    check(ui.showingView(), "low battery");
    snapshot("battery-low");
    run(4000);
    check(ui.showingView(), "it stays until it is read");
    tap(202, 292);
    check(!ui.showingView() && ui.screen() == Ui::Screen::Face, "read");
    ui.setBattery({14, false, false});
    run(300);
    check(!ui.showingView(), "only once");
    // A question comes first.
    robot.handle(R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    ui.setBattery({5, false, false});
    run(600);
    ui.action(Action::Back);
    run(600);
    check(ui.showingView(), "the second warning, after the question");
    ui.action(Action::Back);
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(300);
    check(!ui.showingView(), "closed");
    // Asleep after a while without use, and what wakes him.
    ui.setBattery({60, false, false});
    run(100);
    ui.use();
    check(!ui.resting(ticks + 29000) && ui.resting(ticks + 31000), "30 s on battery");
    run(31000);
    check(ui.resting(ticks), "life at rest is not use");
    // The agents may work for hours: only what the person asked keeps the screen on, for a while.
    const std::string at = R"({"type":"status","state":"thinking","tasks":[{"id":"claude-code:1","who":"Claude Code","title":"Pagos","ms":60000,"quiet":0}]})";
    ui.wake();
    check(robot.handle(at, ticks), "an agent works");
    run(29000);
    check(!ui.resting(ticks), "its work shows");
    robot.handle(at, ticks);
    run(2000);
    check(ui.resting(ticks), "and the screen goes off all the same");
    robot.handle(at, ticks);
    check(ui.resting(ticks), "its news do not turn it on");
    ui.wake();
    robot.handle(R"({"type":"working","on":true,"heard":"¿Llueve hoy en Lima?"})", ticks);
    run(110000);
    check(!ui.resting(ticks), "it waits for what they asked");
    run(41000);
    check(ui.resting(ticks), "not forever");
    robot.handle(R"({"type":"view","id":"answer-1","view":{"root":"t","elements":{"t":{"type":"text","props":{"text":"No"}}}}})", ticks);
    check(!ui.resting(ticks), "the answer turns it on");
    robot.handle(R"({"type":"working","on":false})", ticks);
    robot.handle(R"({"type":"status","state":"idle"})", ticks);
    robot.handle(R"({"type":"clear"})", ticks);
    run(31000);
    check(ui.resting(ticks), "and it goes off again");
    robot.handle(R"({"type":"inbox","items":[{"id":"c","kind":"show","title":"Listo","source":"codex:1"}]})", ticks);
    check(ui.resting(ticks), "a card does not wake him");
    robot.handle(R"({"type":"inbox","items":[{"id":"q2","kind":"ask","title":"npm test","source":"codex:1"}]})", ticks);
    check(!ui.resting(ticks), "a question does");
    ui.wake();
    run(100);
    robot.handle(R"({"type":"inbox","items":[]})", ticks);
    run(31000);
    ui.setBattery({60, true, true});
    check(!ui.resting(ticks), "so does the cable");
    run(4000);
    check(!ui.resting(ticks + 290000 - 4000) && ui.resting(ticks + 310000), "5 min on the cable");
    // Settings.
    face();
    ui.action(Action::Menu);
    run(600);
    for (int i = 0; i < 9 && ui.selected() != 3; ++i) ui.action(ui.selected() < 3 ? Action::Next : Action::Previous);
    ui.action(Action::Select);
    run(900);
    snapshot("battery-settings");
    ui.scroll(400);
    run(900);
    snapshot("battery-settings-down");
    ui.scroll(-400);
    run(900);
    tap(202, 214);
    snapshot("battery-screen");
    said.clear();
    tap(202, 235);
    check(ui.napOnBattery == 30 && said.empty(), "opening the times changes nothing");
    snapshot("battery-times");
    for (int y = 150; y < 320 && ui.napOnBattery != 60; y += 20) tap(202, y);
    check(ui.napOnBattery == 60 && said.find("napBattery60 ") != std::string::npos, "a time to sleep");
    ui.action(Action::Back);
    run(600);
    tap(202, 305);
    ui.pointerDown(int(202 * fredo::k), int(290 * fredo::k));
    for (int y = 280; y >= 90; y -= 10) {
        ui.pointerMove(int(202 * fredo::k), int(y * fredo::k));
        run(17);
    }
    ui.pointerUp(int(202 * fredo::k), int(90 * fredo::k));
    run(600);
    for (int y = 320; y > 200 && ui.napOnCable; y -= 10) tap(202, y);
    check(ui.napOnCable == 0 && !ui.resting(ticks + 9000000), "never on the cable");
    snapshot("battery-never");
    ui.action(Action::Back);
    run(600);
    snapshot("battery-screen-after");
    // Changing a setting never lands in the app beside it, wherever the finger falls.
    const int light = ui.brightness, loudness = ui.volume;
    const auto here = ui.selected();
    int hits = 0;
    for (int row = 110; row <= 310; row += 25) {
        ui.action(Action::Back);
        if (ui.screen() != Ui::Screen::App) ui.action(Action::Select);
        run(300);
        tap(202, row);
        for (int y = 90; y <= 280; y += 10) { // lower is the rim
            const int was = ui.brightness;
            ui.brightness = 50;
            ui.pointerDown(int(330 * fredo::k), int(y * fredo::k));
            for (int x = 330; x >= 150; x -= 30) ui.pointerMove(int(x * fredo::k), int(y * fredo::k));
            ui.pointerUp(int(150 * fredo::k), int(y * fredo::k));
            hits += ui.brightness != 50;
            ui.brightness = was;
            run(17);
            check(ui.screen() == Ui::Screen::App && ui.selected() == here, "a sideways swipe stays in Settings");
        }
    }
    // Following the bottom rim does change it, there and back, and a tap there does not.
    auto rim = [&](int x0, int x1) {
        auto y = [](int x) { return int((202 + std::sqrt(180.f * 180 - (x - 202.f) * (x - 202))) * fredo::k); };
        ui.pointerDown(int(x0 * fredo::k), y(x0));
        for (int i = 1; i < 6; ++i) {
            ui.pointerMove(int((x0 + (x1 - x0) * i / 6) * fredo::k), y(x0 + (x1 - x0) * i / 6));
            run(17);
        }
        run(100);
        snapshot("rim-held");
        ui.pointerUp(int(x1 * fredo::k), y(x1));
        run(500);
    };
    rim(270, 130);
    check(ui.screen() == Ui::Screen::App && ui.selected() != here, "the bottom rim changes the app");
    const auto beside = ui.selected();
    ui.pointerDown(int(300 * fredo::k), int(200 * fredo::k));
    ui.pointerUp(int(120 * fredo::k), int(200 * fredo::k));
    run(500);
    check(ui.selected() == beside, "the middle does not");
    rim(130, 270);
    check(ui.selected() == here, "and back");
    snapshot("rim-rest");
    tap(202, 380);
    check(ui.screen() == Ui::Screen::App && ui.selected() == here, "a tap on the rim stays");
    // Up from the rim: the app follows the finger and goes to the menu, or drops back.
    auto lift = [&](int to, const char *name) {
        ui.pointerDown(int(202 * fredo::k), int(388 * fredo::k));
        for (int y = 388; y >= to; y -= 9) {
            ui.pointerMove(int(202 * fredo::k), int(y * fredo::k));
            run(17);
        }
        run(300);
        if (name) snapshot(name);
        ui.pointerUp(int(202 * fredo::k), int(to * fredo::k));
    };
    lift(350, nullptr);
    run(600);
    check(ui.screen() == Ui::Screen::App && ui.selected() == here, "a short swipe up drops back");
    lift(270, "lift-held");
    check(ui.screen() == Ui::Screen::Menu && ui.selected() == here, "a longer one goes to the menu");
    run(68);
    snapshot("lift-fly-1");
    run(85);
    snapshot("lift-fly-2");
    run(700);
    snapshot("lift-menu");
    ui.action(Action::Select);
    run(600);
    check(ui.screen() == Ui::Screen::App && ui.selected() == here, "and the app opens again");
    snapshot("lift-again");
    printf("     swipes that moved the brightness: %d\n", hits);
    check(hits >= 6, "the brightness has room for a finger");
    ui.brightness = light;
    ui.volume = loudness;
    ui.soundOn = true;
    ui.napOnBattery = 30;
    ui.napOnCable = 300;
    face();
    ui.setBattery({});
    ui.onSetting = nullptr;
    ui.device = false;
}
static void test(bool capture, bool review, bool motion) {
    std::vector<double> draws;
    auto step = [&](int ms) {
        while (ms > 0) {
            const int delta = std::min(17, ms);
            auto start = Clock::now();
            if (render(ticks + delta)) {
                draws.push_back(std::chrono::duration<double, std::milli>(Clock::now() - start).count());
            }
            ms -= delta;
        }
    };
    auto shot = [&](std::string name) {
        check(std::count_if(std::begin(panel), std::end(panel), [](auto c) { return c != 0; }) > 1000,
              "nonempty panel");
        check(!panel[0] && !panel[Ui::pixels - 1], "circular mask");
        if (capture)
            dump(name);
    };
    if (review) {
        for (int i = 1; i < Ui::expressionCount(); ++i) {
            ui.action(Action::Back);
            step(450);
            check(ui.express(Ui::expressionName(i)), "review expression");
            const int length = Ui::duration(i);
            if (motion) {
                // Preserve the LVGL tick cadence while exporting the full gesture at 20 fps.
                for (int ms = 0; ms < length + 300; ms += 50) {
                    shot("motion-" + std::to_string(i+100) + "-" + std::to_string(1000+ms/50));
                    step(50);
                }
                continue;
            }
            int elapsed = 0, sample = 0;
            for (int time :
                 {70, length / 4, length / 2, 3 * length / 4, length - 34, length + 34, length + 300}) {
                step(time - elapsed);
                elapsed = time;
                shot("clip-" + std::to_string(i + 100) + "-" + std::to_string(sample++));
            }
        }
        return;
    }
    step(350);
    shot("face");
    testStrokes();
    testVoice();
    auto hasGlint = [](int x, int y) {
        for (int j = y - 5; j <= y + 5; ++j)
            for (int i = x - 5; i <= x + 5; ++i) {
                const auto c = panel[j * size + i];
                if (((c >> 5) & 63) > 44 && (c & 31) > 18)
                    return true;
            }
        return false;
    };
    check(hasGlint(308, 77) && !hasGlint(356, 110), "single turquoise reflection");
    ui.pointerDown(230, 340);
    ui.pointerMove(230, 200);
    for (int i = 1; i <= 5; ++i) {
        step(17);
        shot("swipe-" + std::to_string(i));
    }
    check(ui.screen() == Screen::Face, "preview before release");
    ui.pointerUp(230, 140);
    for (int i = 6; i <= 10; ++i) {
        step(34);
        shot("swipe-" + std::to_string(i));
    }
    shot("morph");
    step(270);
    shot("menu");
    check(ui.screen() == Screen::Menu, "swipe up");
    step(800);
    const auto before = flushedPixels;
    step(34);
    check(flushedPixels - before == size * 72, "only refresh the animated menu edge");
    // The background is not a button: the selected icon must not blink with it.
    auto selectedDisc = []() { return panel[(186 - 46) * size + 136]; };
    const auto lit = selectedDisc();
    check(lit != panel[(186 - 46) * size + 247], "the first app starts selected");
    { // a drag lets it go: testMenuScroll
        ui.pointerDown(247, 385);
        for (int i = 0; i < 6; ++i) {
            step(34);
            check(selectedDisc() == lit, "pressing the background keeps the selection still");
        }
        ui.pointerUp(247, 385);
        for (int i = 0; i < 6; ++i) {
            step(34);
            check(selectedDisc() == lit, "releasing the background keeps the selection still");
        }
        check(ui.screen() == Screen::Menu && ui.selected() == 0, "the background opens nothing");
    }
    step(800);
    ui.pointerDown(247, 186);
    ui.pointerUp(247, 186);
    for (int i = 1; i <= 8; ++i) {
        step(34);
        shot("orbit-" + std::to_string(i));
    }
    auto eyeArea = [](int side) {
        int light = 0;
        for (int y = 0; y < 65; ++y)
            for (int x = 0; x < 29; ++x)
                light += panel[y * size + size/2 + side*x] == fredo::pack(fredo::paper);
        return light;
    };
    for (int i = 0; i < 54; ++i) {
        step(17);
        if (capture) shot("wink-" + std::to_string(100+i));
        if (i == 18) {
            shot("clock");
            check(eyeArea(-1) > 60 && eyeArea(1) < 45, "clock winks with one eye");
        }
    }
    check(eyeArea(1) > 60, "clock opens its eye again");
    check(ui.screen() == Screen::App && ui.selected() == 1, "clock tap");
    // Both cheeks extend below the center, with shoulders reaching along the glass.
    auto lowerEdge = [](int offset) {
        for (int y = 71; y >= 0; --y)
            if (panel[y * size + size / 2 + offset])
                return y;
        return -1;
    };
    for (int side : {-1, 1}) {
        check(lowerEdge(side * 21) >= lowerEdge(0) + 2, "upper rim cheek");
        check(lowerEdge(side * 100) > 23, "upper rim shoulder");
    }
    for (int i = 1; i <= ui.appCount(); i++) {
        ui.action(Action::Next);
        step(480);
        check(ui.selected() == (1 + i) % ui.appCount(), "app navigation");
        shot("app-" + std::to_string(ui.selected()));
    }
    ui.pointerDown(200, 100);
    ui.pointerUp(200, 320);
    step(700);
    check(ui.screen() == Screen::Menu, "app back");
    ui.pointerDown(200, 345);
    step(34);
    for (int frame = 1; frame <= 6; ++frame) {
        ui.pointerMove(200, 345 - frame * 12);
        step(17);
        shot("drag-" + std::to_string(frame));
    }
    ui.pointerMove(200, 50);
    ui.pointerUp(200, 50);
    step(800);
    check(ui.screen() == Screen::Menu, "drag must not launch");
    shot("scroll");
    ui.pointerDown(358, 186);
    ui.pointerUp(358, 186);
    check(ui.selected() == 2 && ui.screen() == Screen::App, "timer reachable");
    auto tap = [&](int x, int y) {
        ui.pointerDown(int(x*fredo::k),int(y*fredo::k));
        ui.pointerUp(int(x*fredo::k),int(y*fredo::k));
        step(68);
    };
    step(600);
    tap(104,267);
    check(ui.timerRemaining()==240000,"subtract one minute");
    tap(300,267);
    check(ui.timerRemaining()==300000,"add one minute");
    // A finger that stays goes by fives, and lifting it adds nothing else.
    ui.pointerDown(int(300*fredo::k),int(267*fredo::k));
    for (int i=0; i<60; ++i) step(17);
    ui.pointerUp(int(300*fredo::k),int(267*fredo::k));
    step(68);
    check(ui.timerRemaining()==900000,"holding + goes by fives");
    check(ui.screen()==Screen::App,"holding does not leave the app");
    for (int i=0; i<10; ++i) tap(104,267);
    check(ui.timerRemaining()==300000,"and back");
    tap(202,267);
    step(1200);
    shot("timer-running");
    tap(202,267);
    const auto paused = ui.timerRemaining();
    step(500);
    check(paused<300000 && paused>297000 && ui.timerRemaining()==paused,"timer pauses");
    tap(104,267);
    check(ui.timerRemaining()==300000,"reset timer");
    tap(202,267);
    ui.action(Action::Back);
    ui.action(Action::Back);
    render(ticks+300100);
    check(ui.screen()==Screen::App && ui.selected()==2 && !ui.timerRemaining(),"timer finishes in background");
    step(600);
    shot("finished");
    ui.action(Action::Next);
    step(600);
    tap(202,211);
    check(ui.restOpacity==60,"round opacity control");
    tap(320,268);
    check(ui.eyesOnly,"round eyes toggle");
    ui.action(Action::Back);
    ui.action(Action::Back);
    step(1100);
    shot("eyes");
    check(panel[100*size+size/2]==0,"no body above eyes");
    const auto brightest = [&] {
        int peak = 0;
        for (auto pixel : panel) peak = std::max(peak,int(fredo::unpack(pixel)>>16));
        return peak;
    };
    check(brightest()>100 && brightest()<190,"round opacity dims eyes");
    ui.restOpacity = 100;
    ui.eyesOnly = false;
    // The board: Settings has a section for its screen, speaker and Wi-Fi.
    listen();
    ui.device = true;
    static std::string wifi;
    ui.onWifi = [](bool setup) { wifi += setup ? "S" : "J"; };
    const auto section = [&](const char *name, int y) {
        tap(202,y);
        step(600);
        shot(name);
    };
    ui.action(Action::Menu);
    step(600);
    for (int i = 0; i < 9 && ui.selected() != 3; ++i) ui.action(ui.selected() < 3 ? Action::Next : Action::Previous);
    ui.action(Action::Select);
    // It comes in without widening: its left edge is the same all the way.
    auto edge = [] {
        for (int x = 40; x < 200; ++x)
            for (int y = 160; y < 200; ++y)
                if (const auto c = fredo::unpack(panel[y * size + x]); (c >> 8 & 0xff) > 56) return x;
        return 0;
    };
    step(240);
    const int left = edge();
    step(600);
    check(left && std::abs(edge() - left) <= 1, "a page does not widen as it comes in");
    shot("settings-board");
    const auto arrow = fredo::unpack(panel[int(27 * fredo::k) * size + int(162 * fredo::k)]);
    check((arrow >> 16) > 230 && (arrow >> 8 & 0xff) > 220, "an arrow beside the eyes"); // cream
    // Three rows at a time; a drag shows the last ones.
    const auto scrolled = [&](int by) {
        ui.pointerDown(202*fredo::k,290*fredo::k);
        for (int y = 280; y >= 290-by; y -= 10) {
            ui.pointerMove(202*fredo::k,y*fredo::k);
            render(ticks+17);
        }
        ui.pointerUp(202*fredo::k,(290-by)*fredo::k);
        step(600);
    };
    section("settings-character",145);
    tap(157,300);
    check(ui.restOpacity<100,"his opacity at rest is part of the character");
    ui.restOpacity = 100;
    tap(300,215);
    step(100);
    check(ui.eyesOnly,"eyes only");
    shot("settings-eyes");
    tap(300,215);
    check(!ui.eyesOnly,"with its head again");
    section("settings-color",145);
    const auto preview = [&] { return panel[int(207*fredo::k)*size + size/2]; };
    const auto original = preview();
    const auto header = [&] { return panel[int(12*fredo::k)*size + size/2]; };
    const auto gel = header();
    tap(234,253);
    step(100);
    check(ui.color==2 && preview()!=original,"character color");
    check(header()!=gel,"the head over an app takes the color at once");
    tap(202,280);
    check(ui.color==2,"between two colors nothing changes");
    ui.color = 0;
    ui.action(Action::Back);
    step(600);
    shot("settings-character-back");
    ui.action(Action::Back);
    step(600);
    section("settings-screen",215);
    ui.napOnBattery = 30;
    tap(202,235);
    shot("settings-nap");
    ui.action(Action::Back);
    step(600);
    tap(157,170);
    check(ui.brightness==40,"brightness slider");
    ui.brightness = 100;
    ui.action(Action::Back);
    step(600);
    section("settings-sound",290);
    takeHeard();
    tap(158,209);
    check(ui.volume==40,"volume slider");
    ui.sound(fredo::Sound::Touch);
    check(takeHeard()=="T","sound on");
    tap(202,270);
    check(!ui.soundOn,"sound switch");
    ui.sound(fredo::Sound::Touch);
    check(takeHeard().empty(),"muted");
    ui.soundOn = true;
    ui.action(Action::Back);
    step(600);
    scrolled(67);
    section("settings-menu",258);
    check(!ui.menuList,"opening the menu's page changes nothing");
    tap(202,262);
    step(600);
    shot("settings-menu-list");
    check(ui.menuList && ui.screen()==Screen::App,"the menu as a list");
    tap(202,195);
    step(600);
    check(!ui.menuList,"and as icons again");
    ui.action(Action::Back);
    step(600);
    static std::string link;
    ui.onHub = [](bool pairing) { link += pairing ? "P" : "D"; };
    ui.setBattery({88,true,true});
    step(600);
    scrolled(200);
    shot("settings-board-end");
    ui.setBattery({-1,false,false});
    step(600);
    scrolled(200);
    section("settings-network",290);
    section("settings-wifi",190);
    tap(202,255);
    check(wifi=="S","Wi-Fi setup starts");
    ui.setWifi(Ui::Wifi::Setup,"Fredo-B9BD","abcdefgh23");
    step(600);
    shot("settings-setup");
    ui.setWifi(Ui::Wifi::Connected,"Mi casa");
    step(600);
    shot("settings-connected");
    check(takeHeard()=="H","greets the new network once");
    ui.setWifi(Ui::Wifi::Connected,"Mi casa");
    check(takeHeard().empty(),"a reconnection is silent");
    ui.setWifi(Ui::Wifi::Setup,"Fredo-B9BD","abcdefgh23");
    render(ticks+17);
    ui.action(Action::Back);
    check(ui.screen()==Screen::App,"a section goes back to Settings");
    render(ticks+17);
    render(ticks+17);
    check(wifi=="SJ","leaving the code closes Fredo's network once");
    ui.setWifi(Ui::Wifi::Connected,"Mi casa");
    step(600);
    section("settings-computer",260);
    tap(202,255);
    check(link=="P","pairing starts");
    ui.setHub(Ui::Hub::Pairing,"abcde-fgh23");
    step(600);
    shot("settings-pairing");
    ui.setHub(Ui::Hub::Connected,"Mi Mac");
    step(600);
    shot("settings-paired");
    check(takeHeard()=="H","greets the new computer once");
    ui.setHub(Ui::Hub::Connecting,"Mi Mac");
    ui.setHub(Ui::Hub::Connected,"Mi Mac");
    check(takeHeard().empty(),"a reconnection to the computer is silent");
    { // Who answers: the hub's list, and a tap chooses.
    static std::string said;
    fredo::Robot chooser(ui,[](const std::string &json) { said += json; });
    const auto assistants = [&](const char *selected, int count) {
        std::string all;
        for (int i = 0; i < count; ++i)
            all += std::string(i ? "," : "") + R"({"id":"a)" + std::to_string(i) + R"(","name":")" +
                   (i==0 ? "Claude Code\",\"model\":\"Opus 5.6" : i==1 ? "Codex\",\"model\":\"GPT-6.3-Astra" :
                    i==2 ? "ChatGPT" : "Hermes\",\"model\":\"gpt-6.2-sol") + "\"}";
        return chooser.handle(R"({"type":"assistants","id":"1","assistants":[)" + all + R"(],"selected":)" + selected + "}",ticks);
    };
    check(assistants("null",5),"the hub says who can answer");
    ui.action(Action::Back);
    ui.action(Action::Back);
    step(600);
    scrolled(200);
    shot("settings-board-assistants");
    section("settings-assistants",215);
    tap(202,215);
    check(said==R"({"type":"assistant","id":"a1"})","the person chooses who answers");
    step(600);
    shot("settings-assistants-chosen");
    assistants("\"a4\"",5);
    step(600);
    shot("settings-assistants-confirmed");
    scrolled(200);
    shot("settings-assistants-scrolled");
    said.clear();
    tap(202,290);
    check(said==R"({"type":"assistant","id":"a4"})","also one further down the list");
    step(600);
    shot("settings-assistants-kept");
    said.clear();
    tap(202,290);
    check(said==R"({"type":"assistant","id":"a4"})","the list stays where it was");
    ui.action(Action::Back);
    step(600);
    shot("settings-board-kept");
    section("settings-assistants-lost",215);
    chooser.handle(R"({"type":"offline"})",ticks);
    step(600);
    shot("settings-assistants-offline");
    { // Which model drives the computer: the most that the hub sends.
    std::string all;
    for (int i = 0; i < 24; ++i)
        all += std::string(i ? "," : "") + R"({"id":"m)" + std::to_string(i) + R"(","who":")" + (i<8 ? "Claude Code" : i<16 ? "Codex" : "OpenCode") +
               R"(","name":")" + (i==0 ? "Opus 5.6" : i==1 ? "Haiku 5.5" : i==2 ? "nemotron-4-ultra-preview-free" : "GPT-6.1-Terra") + "\"}";
    check(chooser.handle(R"({"type":"assistants","id":"2","assistants":[{"id":"a0","name":"Claude Code"}],"selected":"a0","hands":[)" + all + R"(],"hand":"m1"})",ticks),"the hub says what can drive the computer");
    step(600);
    scrolled(200);
    shot("settings-hands-row");
    section("settings-hands",225);
    said.clear();
    tap(202,215);
    check(said.find(R"({"type":"hand","id":"m)")==0,"the person chooses what drives it");
    const auto began = std::chrono::steady_clock::now();
    step(600);
    std::printf("hands: 600 ms of a list of 24 drawn in %lld ms\n",(long long)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-began).count());
    shot("settings-hands-chosen");
    ui.action(Action::Back);
    step(600);
    chooser.handle(R"({"type":"offline"})",ticks);
    step(600);
    scrolled(200);
    }
    section("settings-network-again",290);
    section("settings-computer-again",260);
    }
    ui.setHub(Ui::Hub::Pairing,"abcde-fgh23");
    render(ticks+17);
    ui.action(Action::Back);
    render(ticks+17);
    render(ticks+17);
    check(link=="PD","leaving the code drops the pairing once");
    ui.action(Action::Back);
    ui.action(Action::Back);
    ui.action(Action::Back);
    check(ui.screen()==Screen::Face,"Settings goes back to the face");
    step(1100);
    // For visitors: the code of the network it is on. Only the board has one to share.
    const auto guests = [&](const char *name) {
        ui.action(Action::Menu);
        step(600);
        for (int i = 0; i < 9 && ui.selected() != 8; ++i) ui.action(ui.selected() < 8 ? Action::Next : Action::Previous);
        ui.action(Action::Select);
        step(600);
        shot(name);
    };
    const auto codeShows = [&] { return std::count(std::begin(panel),std::end(panel),fredo::pack(0xffffff)) > 12000; };
    check(ui.appCount()==10,"the board has five apps more");
    ui.setWifi(Ui::Wifi::Connected,"Casa; de \"Ana\"","una:clave,con\\marcas");
    guests("guests");
    check(ui.selected()==8 && codeShows(),"visitors scan the code");
    ui.setWifi(Ui::Wifi::Connected,std::string(32,'n').c_str(),std::string(63,'k').c_str());
    step(600);
    shot("guests-long");
    check(codeShows(),"the longest name and key fit");
    ui.setWifi(Ui::Wifi::Off);
    step(600);
    shot("guests-off");
    check(!codeShows(),"no network, no code");
    wifi.clear();
    tap(202,255);
    ui.setWifi(Ui::Wifi::Setup,"Fredo-B9BD","abcdefgh23");
    step(600);
    check(wifi=="S" && ui.selected()==3 && codeShows(),"without a network it goes to connect");
    ui.setWifi(Ui::Wifi::Connected,"Mi casa","clave");
    ui.action(Action::Back);
    ui.action(Action::Back);
    ui.action(Action::Back);
    ui.action(Action::Back);
    step(1100);
    check(ui.screen()==Screen::Face,"and back to the face");
    takeHeard();
    const auto resting = panel[int(290*fredo::k)*size + size/2];
    ui.color = 2;
    step(1100);
    check(panel[int(290*fredo::k)*size + size/2]!=resting,"the resting face takes the color");
    shot("face-rose");
    for (int c : {2, 1, 6}) {
        ui.color = c;
        ui.action(Action::Menu);
        step(900);
        shot("tint-menu-" + std::to_string(c));
        ui.action(Action::Select);
        step(1300);
        shot("tint-app-" + std::to_string(c));
        ui.action(Action::Back);
        ui.action(Action::Back);
        step(1100);
    }
    ui.color = 0;
    ui.onWifi = nullptr;
    ui.onHub = nullptr;
    ui.device = false;
    ui.onSound = nullptr;
    ui.action(Action::Menu);
    step(600);
    for (int i = 0; i < 9 && ui.selected() != 4; ++i) ui.action(Action::Next);
    ui.action(Action::Select);
    step(600);
    check(ui.selected()==4 && ui.timerRemaining(true)==1500000,"Pomodoro starts at 25 minutes");
    tap(202,276);
    render(ticks+1500001);
    step(500);
    check(ui.timerRemaining(true)==300000 && !ui.timerRemaining(),"short break waits independently");
    for (int i=0; i<6; ++i) tap(300,276);
    check(ui.timerRemaining(true)==900000,"long break after four blocks");
    tap(104,276);
    check(ui.timerRemaining(true)==1500000,"reset Pomodoro");
    ui.action(Action::Back);
    step(620);
    ui.action(Action::Back);
    step(730);
    check(ui.screen() == Screen::Face, "home");
    // Count distinct light strokes through the center of each closed eye.
    auto strokes = [](int side) {
        int count = 0;
        bool previous = false;
        for (int y = 65; y < 290; ++y) {
            const auto rgb = fredo::unpack(panel[y*size + size/2 + side*59]);
            const bool bright = (rgb >> 16) > 100;
            if (bright && !previous) ++count;
            previous = bright;
        }
        return count;
    };
    for (int i = 1; i < Ui::expressionCount(); i++) {
        check(ui.express(Ui::expressionName(i)), "expression");
        if (!strcmp(Ui::expressionName(i), "playful")) {
            step(200);
            shot("smile");
            step(200);
            shot("tongue-out");
            step(220);
        } else {
            step(620);
        }
        shot(Ui::expressionName(i));
        if (!strcmp(Ui::expressionName(i), "happy"))
            check(strokes(-1) == 2 && strokes(1) == 2, "happy brows clear both smiling eyes");
    }
    // A normal clip must release the eyelids and settle back to idle.
    for (int i = 1; i < Ui::expressionCount(); ++i) {
        const char *name = Ui::expressionName(i);
        if (!strcmp(name, "sleepy") || !strcmp(name, "yawn") || !strcmp(name, "doze"))
            continue;
        ui.express(name);
        step(Ui::duration(i) + 34);
        check(ui.expression() == 0, "clip returned to neutral");
        step(270);
    }
    ui.express("sleepy");
    step(3100);
    check(!strcmp(Ui::expressionName(ui.expression()), "yawn"), "sleepy to yawn");
    step(3700);
    check(!strcmp(Ui::expressionName(ui.expression()), "doze"), "yawn to doze");
    step(6700);
    shot("sleep");
    check(strokes(-1) == 1 && strokes(1) == 1, "asleep brows have faded");
    ui.pointerDown(230, 230);
    ui.pointerUp(230, 230);
    step(480);
    check(ui.expression() == 0, "wake");
    // Tickles: rubbing the face back and forth. Neither a swipe up that changes its mind nor a slow caress.
    listen();
    takeHeard();
    const auto happy = std::string("happy");
    auto expression = [] { return std::string(Ui::expressionName(ui.expression())); };
    auto rub = [&](int strokes, int ms, bool across = true) {
        for (int i = 0; i < strokes; ++i)
            for (int x : {30, 60, 90, 60, 30}) {
                const int at = 230 + (i % 2 ? x - 60 : 60 - x);
                across ? ui.pointerMove(at, 230) : ui.pointerMove(230, at);
                step(ms / 5);
            }
    };
    ui.pointerDown(230, 300);
    for (int y : {240, 180, 120, 180, 240, 300}) { ui.pointerMove(230, y); step(34); }
    ui.pointerUp(230, 300);
    ui.pointerDown(230, 230);
    rub(6, 1700);
    ui.pointerUp(230, 230);
    step(800);
    check(takeHeard().empty() && ui.expression() == 0 && ui.screen() == Screen::Face, "a swipe back and a caress are no tickles");
    for (bool across : {true, false}) {
        ui.pointerDown(230, 330);
        rub(3, 170, across);
        check(takeHeard() == "L" && expression() == happy, "tickles make it laugh");
        shot(across ? "tickle" : "tickle-up");
        rub(14, 170, across);
        const auto more = takeHeard();
        check(more == "L" || more == "LL", "it laughs again while they last, not at every stroke");
        ui.pointerMove(230, 120);
        ui.pointerUp(230, 120);
        takeHeard(); // that last stroke may have been a tickle too
        step(1700);
        check(ui.screen() == Screen::Face && ui.expression() == 0 && takeHeard().empty(), "letting go opens nothing");
    }
    rub(3, 170);
    check(takeHeard() == "L" && expression() == happy, "on the Mac the pointer tickles without pressing");
    step(1700);
    // Shaking him: `force` on top of gravity, back and forth `rate` times a second.
    auto shake = [&](float force, float rate, int ms) {
        for (int t = 0; t < ms; t += 20) {
            ui.shake(force * std::sin(t * .001f * rate * 6.2832f), 300, 950);
            step(20);
        }
    };
    check(ui.shakable(), "on his face he can be shaken");
    shake(500, 2, 4000);
    shake(1600, 4, 300);
    step(600);
    check(takeHeard().empty() && ui.expression() == 0, "neither a walk nor one jerk makes him dizzy");
    shake(1800, 4, 1200);
    check(takeHeard() == "D" && expression() == "dizzy", "a shake does");
    shot("shaken");
    step(3500);
    check(ui.expression() == 0, "and it passes");
    ui.action(Action::Menu);
    step(600);
    check(!ui.shakable(), "only on his face");
    ui.action(Action::Back);
    step(900);
    takeHeard();
    ui.onSound = nullptr;
    for (int page = 0; page < int(std::size(gallery)); ++page) {
        showPage(page);
        step(560);
        check(live.hasSky() == (page == 18), "only the weather scene directs the gaze to the sky");
        shot("gallery-" + std::to_string(101 + page));
        check(std::count_if(panel + size * 80, panel + size * 397, [](auto c) { return c != 0; }) > 400,
              "view content");
        auto tap = [](int x, int y) {
            ui.pointerDown(x, y);
            ui.pointerUp(x, y);
        };
        if (page == 3) {
            tap(350, 275);
            check(live.value("a2") == 5, "counter");
        }
        if (page == 4) {
            const double initial = live.value("a2");
            check(initial <= 1110 && initial > 1108, "timer restored");
            tap(350, 345);
            step(1100);
            const double paused = live.value("a2");
            check(initial - paused < .1, "timer paused");
            tap(350, 345);
            step(1100);
            check(live.value("a2") < paused - 1, "timer resumed");
        }
        if (page == 5) {
            tap(335, 185);
            check(!live.value("a1"), "toggle");
            ui.pointerDown(130, 275);
            ui.pointerMove(360, 275);
            ui.pointerUp(360, 275);
            check(live.value("a2") > 80, "slider drag");
        }
        if (page == 8) {
            tap(233, 228);
            check(live.value("a0") == 10, "calendar day");
        }
        if (page == 13) {
            tap(232, 250);
            check(live.value("a2") == 0, "waveform pause");
        }
        if (page == 15) {
            tap(300, 340);
            check(live.value("a1") == 1, "button selection");
        }
        if (page == 10) {
            tap(340, 243);
            check(live.value("a1") == 1, "carousel");
        }
        if (page == 12) {
            tap(212, 265);
            check(live.value("a1") == 3, "checklist");
        }
        step(34);
    }
    check(!live.load(R"({"root":"a","elements":{"a":{"type":"stack","children":["a"]}}})", ticks), "cycle");
    check(!live.load("bad json", ticks), "invalid JSON");
    check(!live.load(R"({"root":"x","elements":{"x":{"type":"calendar","props":{"month":14}}}})", ticks),
          "invalid month");
    check(!live.load(R"({"root":"x","elements":{"x":{"type":"missing"}}})", ticks), "unknown type");
    check(
        live.load(
            R"({"root":"x","elements":{"x":{"type":"stack","props":{"direction":"row"},"children":["i","v"]},"i":{"type":"icon","props":{"name":"sparkles"}},"v":{"type":"text","props":{"text":"Información de una reunión muy larga que necesita dos líneas con acentos."}}}})",
            ticks),
        "custom row");
    step(600);
    shot("custom-row");
    check(live.load(R"({"root":"l","elements":{
        "l":{"type":"list","props":{"scrollable":true},"children":["a","b","c","d"]},
        "a":{"type":"row","props":{"title":"A"}},"b":{"type":"row","props":{"title":"B"}},
        "c":{"type":"row","props":{"title":"C"}},
        "d":{"type":"row","props":{"title":"D","detail":"Full title"}}}})", ticks), "scrollable list");
    step(600);
    auto press = [&](int x, int y) {
        ui.pointerDown(x, y);
        ui.pointerUp(x, y);
        step(80);
    };
    ui.pointerDown(230, 280);
    ui.pointerMove(230, 194);
    ui.pointerUp(230, 194);
    step(500);
    check(live.value("l") == 67, "scroll clamps to last row");
    press(230, 315);
    check(live.expanded(), "row opens full detail");
    press(230, 160);
    check(!live.expanded() && live.value("l") == 67, "return at same offset");
    ui.scroll(-240);
    step(600);
    check(live.value("l") == 0, "wheel returns to top");
    // A text longer than the drawing buffer still ends with "Ver más" (agent answers, 8 lines).
    std::string answer;
    for (int i = 0; i < 14; ++i)
        answer += "El último comentario del ticket dice que el deploy de staging quedó listo. ";
    check(live.load(("{\"root\":\"b\",\"elements\":{\"b\":{\"type\":\"text\",\"props\":{\"text\":\"" + answer +
                     "\",\"expand\":true,\"lines\":8}}}}").c_str(), ticks),
          "long answer");
    step(600);
    check(live.cutText("b"), "long answer offers Ver más");
    ui.action(Action::Back);
    step(520);
    check(!ui.showingView() && ui.screen() == Screen::Menu, "gallery exit");
    ui.action(Action::Back);
    step(600);
    testMicro(shot);
    testTalk(shot);
    testAloud(shot);
    testTasks(shot);
    testWeather(shot);
    testMap(shot);
    testHeavy();
    testLongText(shot);
    testMaze(shot);
    testRecorder(shot);
    testApps(shot);
    testCard(shot);
    testPotato(shot);
    testOrbit(shot);
    testAlarm(shot);
    testNotes(shot);
    testMenuScroll(shot);
    testBattery(shot);
    std::printf("PASS %zu gallery pages and interactive controls\n", std::size(gallery));
    std::sort(draws.begin(), draws.end());
    std::printf("PASS %d apps, %d motion clips, %zu frames, %d LVGL flushes\n"
                "Host render + memory flush, no vsync: median %.3f ms, p95 %.3f ms, max %.3f ms\n",
                ui.appCount(), Ui::expressionCount() - 1, draws.size(), flushes, draws[draws.size() / 2],
                draws[draws.size() * 95 / 100], draws.back());
}
// Measure the full desktop presentation loop, separately from headless render time.
struct MotionDemo {
    bool running = false;
    uint32_t started = 0;
    size_t next = 0;
    Clock::time_point last;
    std::vector<double> intervals;
    void begin() {
        running = true;
        next = 0;
        started = SDL_GetTicks();
        intervals.clear();
        intervals.reserve(600);
        last = {};
        if (ui.screen() == Screen::App)
            ui.action(Action::Back);
        ui.action(Action::Back);
    }
    void update() {
        if (!running)
            return;
        const auto elapsed = SDL_GetTicks() - started;
        static constexpr uint32_t times[] = {0,    1100, 2400, 3550, 4700, 5160,
                                             5560, 5940, 6380, 6800, 7200, 7600};
        while (next < std::size(times) && elapsed >= times[next]) {
            switch (next++) {
            case 0:
                ui.express("curious");
                break;
            case 1:
                ui.express("playful");
                break;
            case 2:
                ui.express("starry");
                break;
            case 3:
                ui.express("happy");
                break;
            case 4:
                ui.action(Action::Menu);
                break;
            case 5:
                ui.scroll(300);
                break;
            case 6:
                ui.scroll(-420);
                break;
            case 7:
                ui.action(Action::Select);
                break;
            case 8:
                ui.action(Action::Next);
                break;
            case 9:
            case 10:
                ui.action(Action::Back);
                break;
            case 11:
                ui.express("shy");
                break;
            }
        }
        if (elapsed >= 8500) {
            running = false;
            if (intervals.empty())
                return;
            double total = 0;
            int slow = 0;
            for (auto ms : intervals) {
                total += ms;
                if (ms > 25)
                    ++slow;
            }
            std::sort(intervals.begin(), intervals.end());
            std::printf(
                "Mac SDL present: %zu intervals, %.2f FPS, p95 %.2f ms, max %.2f ms, %d above 25 ms\n",
                intervals.size(), intervals.size() * 1000 / total, intervals[intervals.size() * 95 / 100],
                intervals.back(), slow);
            std::fflush(stdout);
        }
    }
    void presented() {
        if (!running || SDL_GetTicks() - started < 350)
            return;
        const auto now = Clock::now();
        if (last != Clock::time_point{})
            intervals.push_back(std::chrono::duration<double, std::milli>(now - last).count());
        last = now;
    }
};

// Let every clip finish before advancing. The three sleep clips chain on their own.
struct Repertoire {
    int next = 0;
    uint32_t last = 0, wait = 0;
    void begin() {
        if (ui.screen() == Screen::App)
            ui.action(Action::Back);
        ui.action(Action::Back);
        next = 1;
        last = ticks;
        wait = 400;
    }
    void update() {
        if (!next || ticks - last < wait)
            return;
        while (next < Ui::expressionCount()) {
            const int index = next++;
            const char *name = Ui::expressionName(index);
            if (!strcmp(name, "sleepy") || !strcmp(name, "yawn") || !strcmp(name, "doze"))
                continue;
            ui.express(name);
            last = ticks;
            wait = Ui::duration(index) + 340;
            return;
        }
        ui.express("sleepy");
        next = 0;
    }
};

// Drive the same LVGL input and WebSocket transport against a temporary test hub.
static void testHub() {
    const char *port = std::getenv("FREDO_PORT");
    check(port && atoi(port)>1024 && atoi(port)!=7777,"isolated hub required");
    fredo::Robot robot(ui,hub::send);
    hub::connect();
    char line[80];
    while (std::fgets(line,sizeof line,stdin)) {
        int x,y,ms=34;
        for (;;) {
            auto msg=hub::poll();
            if (msg.empty()) break;
            check(robot.handle(msg,ticks),"hub command");
        }
        if (std::sscanf(line,"tap %d %d",&x,&y)==2) {
            ui.pointerDown(x,y);
            ui.pointerUp(x,y);
        } else if (!std::strncmp(line,"back",4)) ui.action(Action::Back);
        else if (!std::strncmp(line,"menu",4)) ui.action(Action::Menu);
        else if (!std::strncmp(line,"next",4)) ui.action(Action::Next);
        else if (!std::strncmp(line,"mail",4)) robot.mailbox();
        else if (!std::strncmp(line,"step",4)) std::sscanf(line,"step %d",&ms);
        for (int t=0;t<ms;t+=17) {
            robot.update(ticks);
            render(ticks+17);
        }
        if (std::sscanf(line,"shot %d",&x)==1 && std::getenv("FREDO_TEST_CAPTURE"))
            dump("hub-"+std::to_string(x));
        std::printf("%zu %zu %d %d %s %s %s %s\n",robot.unread(),robot.saved(),robot.reading(),
            ui.showingView(),robot.screenType().empty()?"-":robot.screenType().c_str(),
            robot.state().empty()?"-":robot.state().c_str(), Ui::expressionName(ui.expression()),
            ui.attending()?"attend":"-");
        std::fflush(stdout);
    }
}

#else
static void testPet(bool capture) {
    std::vector<uint8_t> mask(Ui::pixels);
    fredo::Adaptive frame{mask.data()};
    ui.setAdaptive(&frame);
    static std::string reply;
    fredo::Robot robot(ui, [](const std::string &message) { reply = message; });
    std::vector<double> draws;
    auto snapshot = [&](const char *name) {
        if (!capture)
            return;
        auto *f = fopen(("pet-" + std::string(name) + ".pam").c_str(), "wb");
        check(f, "pet capture");
        fprintf(f, "P7\nWIDTH %d\nHEIGHT %d\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n", size, size);
        for (int i = 0; i < Ui::pixels; ++i) {
            auto rgb = fredo::unpack(panel[i]);
            for (int shift : {16, 8, 0})
                fputc((rgb >> shift) & 255, f);
            fputc(mask[i], f);
        }
        fclose(f);
    };
    auto settle = [&](const char *name) {
        const bool clock = !strcmp(name, "clock");
        for (int i = 0; i < (clock ? 71 : 47); ++i) {
            robot.update(ticks);
            auto start = Clock::now();
            if (render(ticks + 17))
                draws.push_back(std::chrono::duration<double, std::milli>(Clock::now() - start).count());
            if (capture && clock)
                snapshot((std::string(name) + "-frame-" + std::to_string(100 + i)).c_str());
            if (capture && i < 25 && !strcmp(name, "gallery-101"))
                snapshot(("opening-" + std::to_string(100 + i)).c_str());
            check(frame.width <= 360 && frame.height <= 420, "pet bounds");
        }
        check(mask[0] == 0 && mask[size * size / 2 + size / 2] == 255, "pet coverage");
        std::printf("%s %.0fx%.0f\n", name, frame.width, frame.height);
        snapshot(name);
    };
    auto send = [&](const std::string &json) { check(robot.handle(json, ticks), "pet command"); };
    settle("idle");
    check(frame.width == 140 && frame.height == 140, "pet resting size");
    // The highest ivory stroke on each side is the corresponding eyebrow.
    auto browTop = [](int side) {
        for (int y = 0; y < size/2; ++y)
            for (int x = 14; x < 62; ++x)
                if (panel[y*size + size/2 + side*x] == fredo::pack(fredo::paper)) return y;
        return size;
    };
    auto browGap = [&] { return browTop(-1) - browTop(1); };
    const int restingGap = browGap();
    check(restingGap > 0 && restingGap <= 9, "gentle brow asymmetry at rest");
    ui.pointerMove(int(138 * fredo::k), size/2);
    for (int i = 0; i < 72; ++i) {
        render(ticks + 17);
        if (capture && i % 2 == 0)
            snapshot(("glance-" + std::to_string(100 + i)).c_str());
        if (i == 24) check(browGap() <= restingGap - 3, "brows follow the pointer");
    }
    check(std::abs(browGap() - restingGap) <= 2, "relaxed brows return");
    listen();
    // Life at rest (motion.idle): calm before everyMs[0], one move by everyMs[1], then back.
    const uint32_t rested = ticks;
    while (ticks - rested < Ui::idleMinMs() - 2000) {
        render(ticks + 100);
        check(ui.expression() == 0, "quiet before the first idle move");
    }
    while (ui.expression() == 0 && ticks - rested < Ui::idleMaxMs() + 2000) render(ticks + 100);
    const int move = ui.expression();
    check(Ui::idleMove(move), "an idle move from motion.idle");
    for (int i = 0; i < 80 && ui.expression() != 0; ++i) render(ticks + 100);
    check(ui.expression() == Ui::idleBack(), "idle move goes back, without dozing");
    check(takeHeard().empty(), "life at rest is silent");
    // Left alone for sleepAfterMs it falls asleep (sleepy → yawn → doze); a tap wakes it.
    while (!ui.asleep() && ticks - rested < Ui::sleepAfterMs() + 20000) render(ticks + 100);
    check(ui.asleep() && ticks - rested > Ui::sleepAfterMs(), "falls asleep when left alone");
    check(takeHeard() == "SY", "falls asleep with one sigh and one yawn");
    ui.pointerMove(int(138 * fredo::k), size/2);
    render(ticks + 100);
    check(ui.asleep(), "hovering does not wake it");
    send(R"({"type":"face","emotion":"happy"})");
    render(ticks + 300);
    check(!ui.asleep() && !strcmp(Ui::expressionName(ui.expression()), "happy"), "remote reaction wakes Fredo");
    render(ticks + 1500);
    render(ticks + 2000);
    check(ui.expression() == 0, "remote reaction restarts the quiet period");
    for (const char *stage : {"sleepy", "yawn", "doze"}) {
        render(ticks + Ui::sleepAfterMs() + 1);
        for (int i = 0; i < 2 && strcmp(Ui::expressionName(ui.expression()), stage); ++i)
            render(ticks + Ui::duration(ui.expression()) + 17);
        check(!strcmp(Ui::expressionName(ui.expression()), stage), "reached sleep stage");
        send(R"({"type":"inbox","items":[{"id":"wake","kind":"show","title":"Hola","source":"test"}]})");
        render(ticks + 100);
        check(!ui.asleep() && ui.expression() == 0, "mail interrupts every sleep stage");
        render(ticks + Ui::sleepAfterMs() + 1);
        check(!ui.asleep() && ui.expression() == 0, "unread mail keeps Fredo awake");
        send(R"({"type":"inbox","items":[]})");
    }
    render(ticks + Ui::sleepAfterMs() + 1);
    for (int i = 0; i < 3; ++i) render(ticks + Ui::duration(ui.expression()) + 17);
    check(ui.asleep(), "can sleep again after clearing mail");
    takeHeard();
    ui.pointerDown(size/2, size/2);
    ui.pointerUp(size/2, size/2);
    render(ticks + 17);
    check(!ui.asleep() && ui.expression() == 0, "a tap wakes it");
    check(takeHeard() == "W", "wakes up with its sound");
    ui.action(Action::NextExpression);
    check(ui.expression() != 0, "desktop still reacts to input");
    check(takeHeard().size() == 1, "a tap on the face makes one sound");
    ui.action(Action::Menu);
    settle("menu");
    check(frame.reveal == 1 && ui.screen() == Screen::Menu, "pet menu");
    ui.scroll(2000);
    settle("menu-end");
    check(ui.selected() == 0, "short menu stays centered");
    ui.scroll(-2000);
    settle("menu-start");
    ui.pointerDown(int(106 * fredo::k), int(172 * fredo::k));
    ui.pointerUp(int(106 * fredo::k), int(172 * fredo::k));
    check(ui.screen() == Screen::App, "pet menu hit");
    settle("app");
    auto monthInk = [&] {
        int ink = 0;
        for (int y=134; y<194; ++y)
            for (int x=80; x<size-80; ++x)
                ink += panel[y*size+x]==fredo::pack(fredo::paper);
        return ink;
    };
    const int thisMonth = monthInk();
    ui.pointerDown(int(298*fredo::k), int(330*fredo::k));
    ui.pointerUp(int(298*fredo::k), int(330*fredo::k));
    settle("next-month");
    check(monthInk()!=thisMonth, "calendar advances");
    ui.pointerDown(int(202*fredo::k), int(330*fredo::k));
    ui.pointerUp(int(202*fredo::k), int(330*fredo::k));
    settle("today");
    check(monthInk()==thisMonth, "calendar returns to today");
    ui.action(Action::Next);
    settle("clock");
    check(ui.selected() == 1, "pet clock selected");
    check(std::abs(frame.eyesY - frame.top() - 36) < .1f, "pet eye clearance");
    auto covered = [&](float dx, float dy) {
        return mask[int((frame.top() + dy)*fredo::k)*size + int((frame.x + dx)*fredo::k)] > 127;
    };
    check(covered(37, 7) && !covered(-35, 7) && covered(-35, 12) && !covered(0, 12),
          "pet crown has two distinct lobes");
    check(covered(0, 22) && !covered(105, 22) && covered(105, 31), "pet shoulder coverage");
    ui.action(Action::Next);
    settle("countdown");
    ui.action(Action::Next);
    settle("settings");
    ui.action(Action::Next);
    settle("pomodoro");
    send(R"({"type":"focus","seconds":1500,"label":"Concentración"})");
    settle("timer");
    const float timer = frame.width;
    send(R"({"type":"view","view":{"root":"r","elements":{
        "r":{"type":"center","props":{},"children":["city","temp","state"]},
        "city":{"type":"title","props":{"text":"Cúcuta"}},
        "temp":{"type":"number","props":{"value":32,"unit":"°C"}},
        "state":{"type":"tag","props":{"text":"Despejado","tone":"good"}}}}})");
    settle("weather");
    check(frame.width > timer, "pet width by content");
    const float weather = frame.height;
    send(std::string(R"({"type":"view","view":)") + gallery[8] + "}");
    settle("calendar");
    check(frame.eyesY - frame.top() >= 25 && frame.head(frame.x, frame.eyesY),
          "expanded eyes stay inside the header");
    check(frame.height > weather, "pet height by content");
    ui.pointerDown(size / 2, int(frame.eyesY * fredo::k));
    ui.pointerUp(size / 2, int(frame.eyesY * fredo::k));
    check(ui.screen() == Screen::Face, "pet header back");
    const float expanded = frame.height;
    for (int i = 0; i < 4; ++i)
        render(ticks + 17);
    check(frame.height > 140 && frame.height < expanded, "pet collapse in progress");
    send(
        R"({"type":"inbox","items":[{"id":"q","kind":"ask","title":"¿Crear un archivo?","source":"Codex","detail":"Solo una prueba. No se creará nada."}]})");
    settle("mail");
    check(robot.reading(), "pet question");
    check(takeHeard() == "Q", "a question calls once");
    ui.pointerDown(int(268 * fredo::k), int(277 * fredo::k));
    ui.pointerUp(int(268 * fredo::k), int(277 * fredo::k));
    check(reply == R"({"type":"answer","id":"q","approved":true})", "pet approval hit");
    check(takeHeard() == "A", "approving sounds");
    send(R"({"type":"inbox","items":[{"id":"q2","kind":"ask","title":"¿Borrar un archivo?","source":"Codex","detail":"Solo una prueba."}]})");
    settle("mail-2");
    takeHeard();
    ui.pointerDown(int(136 * fredo::k), int(277 * fredo::k));
    ui.pointerUp(int(136 * fredo::k), int(277 * fredo::k));
    check(takeHeard() == "n", "and so does saying no");
    send(R"({"type":"inbox","items":[]})");
    settle("mail-gone");
    auto task = [&](const char *done) { send(std::string(R"({"type":"status","state":"thinking","tasks":[{"id":"t","title":"Una tarea","who":"Codex","own":true,"ms":60000,"quiet":0,"done":)") + done + "}]}"); };
    takeHeard();
    task("false");
    check(takeHeard().empty(), "a task that goes on is quiet");
    task("true");
    check(takeHeard() == "d", "one that ends says so");
    task("true");
    check(takeHeard().empty(), "once");
    send(R"({"type":"status","state":"idle","tasks":[]})");
    ui.onSound = nullptr;
    send(R"({"type":"inbox","items":[]})");
    // A question with options: they replace approve/deny and answer with the index.
    send(
        R"({"type":"inbox","items":[{"id":"o","kind":"ask","title":"¿Dónde están los comentarios?","source":"Claude","detail":"1. GitHub — Un PR\n2. Linear","options":["GitHub","Linear","Slack","Ninguno de esos lugares"]}]})");
    settle("mail");
    check(robot.reading(), "pet question with options");
    send(R"({"type":"inbox","items":[]})");
    // The tallest item: a short title, two lines of text and two rows of options. It must fit in a view.
    for (const char *more : {R"("En ningún lado")", R"("En ningún lado","Los dos")"}) {
        send(R"({"type":"inbox","items":[{"id":"t","kind":"ask","title":"Publicar","source":"claude-code:1","detail":"¿Dónde publico la versión nueva de la app de escritorio?\n1. Staging — Solo el equipo","options":["Staging","Producción",)" + std::string(more) + "]}]}");
        settle("options");
        check(robot.reading(), "a question with a short title and options opens");
        send(R"({"type":"inbox","items":[]})");
    }
    send(R"({"type":"inbox","items":[]})");
    send(R"({"type":"inbox","items":[]})");
    send(R"({"type":"clear"})");
    settle("home");
    check(frame.width == 140 && frame.height == 140, "pet collapse");
    // Thinking: the gears turn inside the resting head, clear of the mailbox badge.
    send(R"({"type":"inbox","items":[{"id":"c","kind":"show","title":"Listo","source":"Claude"}]})");
    send(R"({"type":"status","state":"thinking"})");
    settle("thinking");
    check(frame.width == 140 && frame.height == 140, "pet thinking stays at rest");
    // The badge sits outside the head's corner: the window shows it there, and not once it is read.
    auto corner = [&] {
        return mask[int((frame.y - frame.height / 2 + 2) * fredo::k) * size + int((frame.x + frame.width / 2 - 2) * fredo::k)];
    };
    check(corner() > 200, "badge outside the head");
    send(R"({"type":"status","state":"idle"})");
    send(R"({"type":"inbox","items":[]})");
    settle("read");
    check(corner() == 0, "badge gone from the window shape");
    testMicro(snapshot);
    fredo::View welcome;
    check(fredo::Robot::onboarding(welcome, "ready", "ready", false), "onboarding");
    ui.showView(welcome);
    settle("welcome");
    check(welcome.value("claude") && welcome.value("codex"), "both agents selected");
    auto touch = [&](int x, int y) {
        ui.pointerDown(int(x * fredo::k), int(y * fredo::k));
        ui.pointerUp(int(x * fredo::k), int(y * fredo::k));
    };
    touch(305, 269);
    check(welcome.value("claude") && !welcome.value("codex"), "independent agent switches");
    touch(268, 325);
    check(welcome.value("connect") == 1, "connect button hit");
    check(fredo::Robot::onboarding(welcome, "configured", "review", true), "Codex review");
    ui.showView(welcome);
    settle("review");
    check(fredo::Robot::onboarding(welcome, "missing", "missing", false), "no agents");
    check(!welcome.value("claude") && !welcome.value("codex"), "no hidden selections");
    send(R"({"type":"clear"})");
    ui.action(Action::Menu);
    settle("short-menu");
    touch(154,254);
    settle("preferences");
    check(ui.selected()==3, "settings icon");
    touch(202,215);
    check(ui.restOpacity==60, "Mac opacity slider");
    touch(330,215);
    check(ui.restOpacity==100, "restore opacity");
    touch(305,273);
    check(ui.eyesOnly, "pet eyes toggle");
    ui.action(Action::Back);
    ui.action(Action::Back);
    for (int i=0;i<70;++i) render(ticks+17);
    check(mask[Ui::pixels/2+size/2]==0 && std::count(mask.begin(),mask.end(),255)>500,"transparent pet with visible eyes");
    snapshot("eyes");
    ui.eyesOnly = false;
    send(R"({"type":"modules","modules":[{"id":"mine","name":"Mi app","icon":"music","view":{"root":"x","elements":{"x":{"type":"title","props":{"text":"Prueba"}}}}}]})");
    ui.action(Action::Menu);
    settle("saved-menu");
    touch(106,172);
    check(robot.screenType()=="module" && ui.showingView(),"user app remains accessible");
    send(R"({"type":"modules","modules":[]})");
    send(R"({"type":"clear"})");
    if (capture) {
        for (int i = 0; i < int(std::size(gallery)); ++i) {
            send(std::string(R"({"type":"view","view":)") + gallery[i] + "}");
            settle(("gallery-" + std::to_string(101 + i)).c_str());
        }
    }
    std::sort(draws.begin(), draws.end());
    printf("PASS floating render p95 %.2f ms\n", draws[draws.size() * 95 / 100]);
    ui.setAdaptive(nullptr);
}
#endif
int main(int argc, char **argv) {
#ifdef FREDO_FLOATING
    if (argc > 1 && !strcmp(argv[1], "--test-pet-placement"))
        return testPetPlacement(ui);
    init();
    if (argc > 1 && (!strcmp(argv[1], "--test-pet") || !strcmp(argv[1], "--capture-pet"))) {
        testPet(!strcmp(argv[1], "--capture-pet"));
        lv_deinit();
        return 0;
    }
    return runPet(ui, panel, render);
#else
    init();
    if (argc>1 && !strcmp(argv[1],"--test-hub")) {
        testHub();
        lv_deinit();
        return 0;
    }
    if (argc > 1 &&
        (!strcmp(argv[1], "--test") || !strcmp(argv[1], "--capture") || !strcmp(argv[1], "--review"))) {
        test(strcmp(argv[1], "--test") != 0, !strcmp(argv[1], "--review"),
             argc > 2 && !strcmp(argv[2], "--motion"));
        lv_deinit();
        return 0;
    }
    check(SDL_Init(SDL_INIT_VIDEO | SDL_INIT_TIMER) == 0, "SDL");
    auto win =
        SDL_CreateWindow("Fredo  ·  ESP32-S3  ·  466 × 466", SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
                         windowSize, windowSize, SDL_WINDOW_ALLOW_HIGHDPI | SDL_WINDOW_RESIZABLE);
    check(win, "window");
    auto renderer = SDL_CreateRenderer(win, -1, SDL_RENDERER_ACCELERATED | SDL_RENDERER_PRESENTVSYNC);
    if (!renderer)
        renderer = SDL_CreateRenderer(win, -1, SDL_RENDERER_SOFTWARE);
    check(renderer, "renderer");
    SDL_RenderSetLogicalSize(renderer, windowSize, windowSize);
    // The simulator keeps its own preferences, independent of the desktop pet.
    std::string prefs;
    if (char *folder = SDL_GetPrefPath("usefredo","round")) {
        prefs = std::string(folder)+"appearance.txt";
        SDL_free(folder);
        if (auto *file = std::fopen(prefs.c_str(),"r")) {
            int opacity, eyes;
            if (std::fscanf(file,"%d %d",&opacity,&eyes)==2) {
                ui.restOpacity = std::clamp(opacity,20,100);
                ui.eyesOnly = eyes!=0;
            }
            std::fclose(file);
        }
    }
    int savedOpacity = ui.restOpacity;
    bool savedEyes = ui.eyesOnly;
    auto texture =
        SDL_CreateTexture(renderer, SDL_PIXELFORMAT_RGB565, SDL_TEXTUREACCESS_STREAMING, size, size);
    check(texture, "RGB565 texture");
    SDL_SetTextureScaleMode(texture, SDL_ScaleModeLinear);
    SDL_Rect dst{pad, pad, size, size};
    bool quit = false, stats = false, refresh = true;
    if (argc > 1 && !strcmp(argv[1], "--gallery"))
        showPage(0);
    if (argc > 1 && !strcmp(argv[1], "--view")) {
        check(argc == 3, "expected JSON path");
        auto *f = std::fopen(argv[2], "rb");
        check(f, "open JSON");
        char buf[8193]{};
        auto bytes = std::fread(buf, 1, sizeof buf, f);
        std::fclose(f);
        check(bytes < sizeof buf && live.load(buf, ticks), "invalid view JSON");
        ui.showView(live);
    }
    MotionDemo demo;
    Repertoire repertoire;
    if (argc > 1 && !strcmp(argv[1], "--expressions"))
        repertoire.begin();
    if (argc > 1 && !strcmp(argv[1], "--demo")) {
        demo.begin();
        stats = true;
    }
    uint32_t start = SDL_GetTicks(), report = 0;
    int frames = 0;
    int titlePage = -2;
    fredo::Robot robot(ui, hub::send);
    // ORBIT as on the board, by itself: the arrows lean it, and a click is a tap.
    const bool orbit = argc > 1 && !strcmp(argv[1], "--orbit");
    if (orbit) {
        ui.device = true;
        ui.action(Action::Menu);
        for (int i = 0; i < 9 && ui.selected() != 7; ++i) ui.action(ui.selected() < 7 ? Action::Next : Action::Previous);
        ui.action(Action::Select);
    } else hub::connect();
    const char *snapshot = std::getenv("FREDO_CAPTURE_VIEW");
    uint32_t snapshotAt = 0;
    double cost = 0;
    while (!quit) {
        SDL_Event e;
        while (SDL_PollEvent(&e)) {
            if (e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEWHEEL ||
                (e.type == SDL_KEYDOWN && e.key.keysym.sym != SDLK_f)) {
                demo.running = false;
                repertoire.next = 0;
            }
            switch (e.type) {
            case SDL_QUIT:
                quit = true;
                break;
            case SDL_WINDOWEVENT:
                refresh = true;
                break;
            case SDL_MOUSEBUTTONDOWN:
                ui.pointerDown(e.button.x - pad, e.button.y - pad);
                break;
            case SDL_MOUSEBUTTONUP:
                ui.pointerUp(e.button.x - pad, e.button.y - pad);
                break;
            case SDL_MOUSEMOTION:
                ui.pointerMove(e.motion.x - pad, e.motion.y - pad);
                break;
            case SDL_MOUSEWHEEL:
                ui.scroll(-e.wheel.preciseY * 48);
                break;
            case SDL_KEYDOWN:
                switch (e.key.keysym.sym) {
                case SDLK_i:
                    robot.mailbox();
                    break;
                case SDLK_g:
                    showPage(0);
                    break;
                case SDLK_r:
                    repertoire.begin();
                    break;
                case SDLK_d:
                    demo.begin();
                    stats = true;
                    break;
                case SDLK_q:
                    quit = true;
                    break;
                case SDLK_ESCAPE:
                    ui.action(Action::Back);
                    break;
                case SDLK_UP:
                    ui.action(Action::Up);
                    break;
                case SDLK_DOWN:
                    ui.action(Action::Down);
                    break;
                case SDLK_LEFT:
                    ui.action(Action::Previous);
                    break;
                case SDLK_RIGHT:
                    ui.action(Action::Next);
                    break;
                case SDLK_RETURN:
                    ui.action(Action::Select);
                    break;
                case SDLK_SPACE:
                    ui.action(Action::NextExpression);
                    break;
                case SDLK_s:
                    if (ui.screen() == Screen::Face)
                        ui.express("sleepy");
                    break;
                case SDLK_f:
                    stats = !stats;
                    titlePage = -2;
                    break;
                default:
                    break;
                }
                break;
            }
        }
        for (int i=0; i<16; ++i) {
            auto cmd = hub::poll();
            if (cmd.empty()) break;
            if (!robot.handle(cmd,ticks)) {
                SDL_Log("Unsupported hub command");
                continue;
            }
            if (robot.receivedScreen()) {
                demo.running = false;
                repertoire.next = 0;
            }
            if (robot.receivedScreen() && robot.screenType()=="view" && !robot.reading()) {
                SDL_RestoreWindow(win);
                SDL_RaiseWindow(win);
                if (snapshot) snapshotAt=ticks+1100;
            }
        }
        if (!prefs.empty() && (quit || ui.screen()!=Screen::App) &&
            (savedOpacity!=ui.restOpacity || savedEyes!=ui.eyesOnly)) {
            if (auto *file = std::fopen(prefs.c_str(),"w")) {
                std::fprintf(file,"%d %d",ui.restOpacity,int(ui.eyesOnly));
                std::fclose(file);
                savedOpacity = ui.restOpacity;
                savedEyes = ui.eyesOnly;
            }
        }
        if (orbit && ui.leaning()) {
            const auto *keys = SDL_GetKeyboardState(nullptr);
            ui.lean(.25f * (keys[SDL_SCANCODE_RIGHT] - keys[SDL_SCANCODE_LEFT]), .25f * (keys[SDL_SCANCODE_DOWN] - keys[SDL_SCANCODE_UP]), 1);
        }
        robot.update(ticks);
        if (live.navigation && ui.showingView(live) && live.pages > 1)
            showPage(live.page + live.navigation);
        int page = ui.showingView(live) && live.pages > 1 ? live.page : -1;
        if (robot.unread()) page = -10 - int(robot.unread());
        if (!stats && page != titlePage) {
            char title[128];
            if (robot.unread())
                std::snprintf(title, sizeof title, "Fredo   ·   I  Buzón (%zu)   ·   G  Galería",robot.unread());
            else if (page >= 0)
                std::snprintf(title, sizeof title, "Fredo   ·   Galería   %02d / %02d     ←  →", page + 1,
                              live.pages);
            else
                std::snprintf(title, sizeof title, "Fredo   ·   466 × 466   ·   G  Galería");
            SDL_SetWindowTitle(win, title);
            titlePage = page;
        }
        repertoire.update();
        demo.update();
        const auto before = Clock::now();
        if (render(SDL_GetTicks() - start)) {
            frames++;
            refresh = true;
            cost += std::chrono::duration<double, std::milli>(Clock::now() - before).count();
        }
        if (snapshotAt && int32_t(ticks - snapshotAt) >= 0) {
            if (ui.showingView()) dump(snapshot);
            snapshotAt = 0;
            snapshot = nullptr;
        }
        if (refresh) {
            SDL_UpdateTexture(texture, nullptr, glass(), size * 2);
            SDL_SetRenderDrawColor(renderer, 16, 16, 24, 255);
            SDL_RenderClear(renderer);
            SDL_RenderCopy(renderer, texture, nullptr, &dst);
            SDL_RenderPresent(renderer);
            demo.presented();
            refresh = false;
        } else
            SDL_Delay(1);
        if (ticks - report >= 1000) {
            if (stats) {
                char title[160];
                std::snprintf(title, sizeof title, "Fredo · Mac · %.1f FPS · %.2f ms CPU · %s",
                              frames * 1000.f / (ticks - report), cost / std::max(1, frames),
                              Ui::expressionName(ui.expression()));
                SDL_SetWindowTitle(win, title);
            }
            report = ticks;
            frames = 0;
            cost = 0;
        }
    }
    SDL_DestroyTexture(texture);
    SDL_DestroyRenderer(renderer);
    SDL_DestroyWindow(win);
    SDL_Quit();
    lv_deinit();
#endif
}
