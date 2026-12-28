#include "diary.hpp"
#include "esp_attr.h"
#include "esp_timer.h"
#include "hub.hpp"
#include "power.hpp"
#include <algorithm>
#include <cstdio>

namespace {
struct Line {
    int64_t at; // since he started, like the clock of the timers; all in microseconds
    int64_t span, lit, slept;
    int level, millivolts;
    bool plugged;
};
constexpr int most = 200; // a whole battery, away from the computer
EXT_RAM_BSS_ATTR Line lines[most];
int count;

void tell(int64_t now) {
    constexpr int each = 20;
    const int some = std::min(each, count);
    std::string message = R"({"type":"battery","notes":[)";
    for (int i = 0; i < some; ++i) {
        const Line &line = lines[i];
        char text[160];
        snprintf(text, sizeof text, R"(%s{"ago":%u,"level":%d,"plugged":%s,"span":%u,"lit":%u,"slept":%u,"millivolts":%d})", i ? "," : "",
                 unsigned((now - line.at) / 1000000), line.level, line.plugged ? "true" : "false",
                 unsigned(line.span / 1000000), unsigned(line.lit / 1000000), unsigned(line.slept / 1000000), line.millivolts);
        message += text;
    }
    hub::send(message + "]}");
    std::move(lines + some, lines + count, lines);
    count -= some;
}
} // namespace

void diary::note(const fredo::Ui::Battery &now, bool lit) {
    static Line last{.at = -1};
    static int64_t seen, on, before;
    if (now.level < 0) return;
    const int64_t at = esp_timer_get_time();
    if (lit && last.at >= 0) on += at - seen;
    seen = at;
    // Between two levels it goes back and forth: at most a line a minute.
    constexpr int64_t minute = 60000000;
    if (last.at < 0 || now.plugged != last.plugged || (now.level != last.level && at - last.at >= minute) ||
        (!now.plugged && at - last.at >= 10 * minute)) {
        if (count == most) std::move(lines + 1, lines + count--, lines); // the oldest
        last = {.at = at, .span = last.at < 0 ? 0 : at - last.at, .lit = on, .slept = last.at < 0 ? 0 : power::slept() - before, .level = now.level, .millivolts = power::millivolts(), .plugged = now.plugged};
        lines[count++] = last;
        before = power::slept();
        on = 0;
    }
    if (count && hub::linked()) tell(at);
}
