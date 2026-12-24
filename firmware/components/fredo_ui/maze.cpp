#include "maze.hpp"
#include "character.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>

namespace fredo {
namespace {
constexpr float turn = 2 * pi;
constexpr int cells[Maze::most + 1][Maze::most] = {{}, {}, {8, 16}, {8, 8, 16}, {8, 8, 16, 16}};
// Corridors, share of the cross walls left out, and how wide the gaps are.
constexpr struct { int rings; float open, wide; } levels[] = {
    {2, 1, 46}, {2, .6f, 44}, {3, .7f, 42}, {3, .4f, 38}, {4, .6f, 38}, {4, .4f, 35}, {4, .2f, 32}, {4, 0, 30}};
constexpr float pull = 620, fastest = 330, bounce = .3f;
} // namespace

void Maze::build(int level, uint32_t seed) {
    const auto &rules = levels[std::clamp(level, 1, int(std::size(levels))) - 1];
    seed = seed ? seed : 1;
    auto random = [&] { // xorshift, from 0 to 1
        seed ^= seed << 13, seed ^= seed >> 17, seed ^= seed << 5;
        return float(seed >> 8) / float(1 << 24);
    };
    rings = rules.rings;
    const int *const n = cells[rings];
    for (int i = 0; i <= rings; ++i)
        radii[i] = core + (rim - core) * i / rings;
    std::fill_n(doorCount, most, 0);
    std::fill_n(crossCount, most, 0);
    bool wall[most][sectors], seen[most][sectors]{}, inward[most][sectors]{};
    std::fill_n(&wall[0][0], most * sectors, true); // the one after each cell
    auto middle = [&](int i, int s) { return (s + .5f) / n[i] * turn; };
    // From cell `s` of corridor `i` towards the middle.
    auto door = [&](int i, int s) {
        const float room = radii[i] * turn / n[i] - 2 * half - 4;
        doors[i][doorCount[i]++] = {middle(i, s), std::min(rules.wide, room) / radii[i] / 2};
        inward[i][s] = true;
    };
    struct Cell { int8_t i, s; };
    Cell trail[most * sectors];
    int length = 0;
    const int gate = std::min(int(random() * n[0]), n[0] - 1);
    door(0, gate);
    seen[0][gate] = true;
    trail[length++] = {0, int8_t(gate)};
    // Walk to a new cell while there is one, else go back: one way to each.
    while (length) {
        const auto [i, s] = trail[length - 1];
        struct { Cell to; int weight; } next[5];
        int count = 0, total = 0;
        auto offer = [&](int weight, int j, int t) {
            if (seen[j][t]) return;
            next[count++] = {{int8_t(j), int8_t(t)}, weight};
            total += weight;
        };
        const int after = (s + 1) % n[i], before = (s + n[i] - 1) % n[i];
        offer(3, i, after);
        offer(3, i, before);
        if (i + 1 < rings)
            for (int split = n[i + 1] / n[i], t = s * split; t < (s + 1) * split; ++t)
                offer(1, i + 1, t);
        if (i) offer(1, i - 1, s / (n[i] / n[i - 1]));
        if (!count) {
            --length;
            continue;
        }
        float pick = random() * total;
        int chosen = 0;
        while (chosen + 1 < count && (pick -= next[chosen].weight) >= 0)
            ++chosen;
        const Cell to = next[chosen].to;
        if (to.i > i) door(to.i, to.s);
        else if (to.i < i) door(i, s);
        else wall[i][to.s == after ? s : before] = false;
        seen[to.i][to.s] = true;
        trail[length++] = to;
    }
    for (int i = 0; i < rings; ++i)
        for (int s = 0; s < n[i]; ++s) {
            if (random() < rules.open) wall[i][s] = false;
            if (!wall[i][s]) continue;
            const float a = float(s + 1) / n[i] * turn;
            crosses[i][crossCount[i]++] = {a, std::cos(a), std::sin(a)};
        }
    for (int i = 0; i < rings; ++i)
        std::sort(doors[i], doors[i] + doorCount[i], [](const Door &a, const Door &b) { return a.at < b.at; });
    // The ball starts in the outer corridor, as many cells away as it gets.
    bool reached[most][sectors]{};
    Cell queue[most * sectors], start{int8_t(rings - 1), 0};
    int tail = 0;
    auto visit = [&](int i, int s) {
        if (reached[i][s]) return;
        reached[i][s] = true;
        queue[tail++] = {int8_t(i), int8_t(s)};
    };
    visit(0, gate);
    for (int head = 0; head < tail; ++head) {
        const auto [i, s] = queue[head];
        if (i == rings - 1) start = queue[head];
        const int before = (s + n[i] - 1) % n[i];
        if (!wall[i][s]) visit(i, (s + 1) % n[i]);
        if (!wall[i][before]) visit(i, before);
        if (i && inward[i][s]) visit(i - 1, s / (n[i] / n[i - 1]));
        if (i + 1 < rings)
            for (int split = n[i + 1] / n[i], t = s * split; t < (s + 1) * split; ++t)
                if (inward[i + 1][t]) visit(i + 1, t);
    }
    const float r = (radii[start.i] + radii[start.i + 1]) / 2, a = middle(start.i, start.s);
    x = r * std::cos(a), y = r * std::sin(a);
    vx = vy = 0;
}

Maze::Hit Maze::roll(float leanX, float leanY, float dt) {
    constexpr float reach = half + ball;
    Hit hit{0, -1};
    // Out of a wall, along its normal.
    auto push = [&](float nx, float ny, float depth, int ring) {
        x += nx * depth, y += ny * depth;
        const float into = -(vx * nx + vy * ny);
        if (into <= 0) return;
        vx += nx * into * (1 + bounce), vy += ny * into * (1 + bounce);
        if (into > hit.force) hit = {into, ring};
    };
    // The nearest point of a wall, or its round end.
    auto post = [&](float px, float py, int ring) {
        const float dx = x - px, dy = y - py, d = std::hypot(dx, dy);
        if (d < reach && d > 0) push(dx / d, dy / d, reach - d, ring);
    };
    vx += leanX * pull * dt, vy += leanY * pull * dt;
    const float speed = std::hypot(vx, vy);
    const float keep = std::exp(-.9f * dt) * (speed > fastest ? fastest / speed : 1);
    vx *= keep, vy *= keep;
    constexpr int parts = 4;
    for (int part = 0; part < parts; ++part) {
        x += vx * dt / parts, y += vy * dt / parts;
        for (int i = 0; i <= rings; ++i) {
            const float r = std::hypot(x, y), radius = radii[i];
            if (r <= 0 || std::abs(r - radius) >= reach) continue;
            const float a = std::atan2(y, x);
            const Door *gap = nullptr;
            for (int d = 0; i < rings && d < doorCount[i] && !gap; ++d)
                if (std::abs(std::remainder(a - doors[i][d].at, turn)) < doors[i][d].half) gap = &doors[i][d];
            if (gap) {
                for (const float end : {gap->at - gap->half, gap->at + gap->half})
                    post(radius * std::cos(end), radius * std::sin(end), i);
            } else {
                const float out = r > radius ? 1 : -1;
                push(out * x / r, out * y / r, reach - std::abs(r - radius), i);
            }
        }
        for (int i = 0; i < rings; ++i) {
            const float r = std::hypot(x, y);
            if (r < radii[i] - reach || r > radii[i + 1] + reach) continue;
            for (int c = 0; c < crossCount[i]; ++c) {
                const auto &wall = crosses[i][c];
                const float along = std::clamp(x * wall.x + y * wall.y, radii[i], radii[i + 1]);
                post(along * wall.x, along * wall.y, -1);
            }
        }
    }
    return hit;
}

bool Maze::arrived() const { return std::hypot(x, y) < core - half - 3; }

namespace {
constexpr Color stone = 0x678fb0;
constexpr uint32_t settle = 750;            // until the ball rolls, in ms
constexpr float fullLean = 17 * pi / 180;
} // namespace

void MazeGame::play(uint32_t now, uint32_t seed) {
    seed_ = seed ? seed : 1;
    maze_.build(saved.level, seed_);
    moment_ = Moment::Play;
    since_ = last_ = now;
    ready_ = now + settle;
    nextBlink_ = now + 2000;
    blinked_ = now - 1000;
    seconds_ = tiltX_ = tiltY_ = gazeX_ = gazeY_ = wobble_ = 0;
    held_ = false;
    std::fill(std::begin(lit_), std::end(lit_), 0.f);
}

void MazeGame::lean(float x, float y, float z) {
    if (const float length = std::sqrt(x * x + y * y + z * z); length > .2f)
        gravity_ = {x / length, y / length, z / length};
}

MazeGame::Event MazeGame::advance(uint32_t now) {
    // Something covered the game: hold still again before it goes on.
    if (now - last_ > 500 && moment_ == Moment::Play) {
        ready_ = std::max(ready_, now + settle);
        maze_.vx = maze_.vy = tiltX_ = tiltY_ = 0;
        held_ = false;
    }
    const float dt = std::min<uint32_t>(33, now - last_) / 1000.f;
    last_ = now;
    auto event = Event::None;
    if (moment_ == Moment::Play && int32_t(now - ready_) < 0) {
        const float follow = held_ ? std::min(1.f, dt * 6) : 1;
        held_ = true;
        flat_ = {lerp(flat_.x, gravity_.x, follow), lerp(flat_.y, gravity_.y, follow), lerp(flat_.z, gravity_.z, follow)};
    } else if (moment_ == Moment::Play) {
        // Turn gravity as much as it takes for `flat_` to point straight into the screen.
        const float length = std::max(.01f, std::sqrt(flat_.x * flat_.x + flat_.y * flat_.y + flat_.z * flat_.z));
        const Vector a{flat_.x / length, flat_.y / length, flat_.z / length}, &g = gravity_;
        const float along = (a.x * g.x + a.y * g.y) / std::max(.01f, 1 + a.z) + g.z;
        const float x = g.x - a.x * along, y = g.y - a.y * along, side = std::hypot(x, y);
        const float far = std::min(1.f, std::atan2(side, a.x * g.x + a.y * g.y + a.z * g.z) / fullLean) / std::max(side, 1e-5f);
        const float follow = std::min(1.f, dt * 12);
        tiltX_ += (x * far - tiltX_) * follow;
        tiltY_ += (y * far - tiltY_) * follow;
        seconds_ += dt;
        const auto hit = maze_.roll(tiltX_, tiltY_, dt);
        if (hit.ring == 0 && hit.force > 45) blinked_ = now;
        if (maze_.arrived()) {
            auto &best = saved.best[std::clamp<int>(saved.level, 1, lastLevel) - 1];
            const int took = std::clamp(tenths(), 1, 65535);
            record_ = !best || took < best;
            if (record_) best = uint16_t(took);
            moment_ = Moment::Party;
            since_ = now;
            wobble_ = 1;
            event = Event::Arrived;
        }
    } else if (now - since_ > 1900) {
        moment_ = Moment::Won;
        return Event::Finished;
    }
    if (int32_t(now - nextBlink_) >= 0) {
        seed_ ^= seed_ << 13, seed_ ^= seed_ >> 17, seed_ ^= seed_ << 5;
        blinked_ = now;
        nextBlink_ = now + 2500 + seed_ % 3000;
    }
    wobble_ = std::max(0.f, wobble_ - dt * 2);
    const float r = std::hypot(maze_.x, maze_.y), follow = std::min(1.f, dt * 14);
    const float near = std::min(1.f, r / 70) / std::max(r, .01f);
    gazeX_ += (maze_.x * near - gazeX_) * follow;
    gazeY_ += (maze_.y * near - gazeY_) * follow;
    // The rings it has passed light up. At the end a wave of light goes out from him.
    for (int i = 0; i <= maze_.rings; ++i) {
        lit_[i] += ((r < maze_.radii[i] ? 1 : 0) - lit_[i]) * follow;
        Color ink = i == maze_.rings ? surfaceEdge : mix(stone, popAqua, lit_[i]);
        if (moment_ == Moment::Party)
            ink = mix(ink, paper, .8f * std::max(0.f, 1 - std::abs((now - since_) * .0032f - i) * 1.1f));
        fresh_[i] = pack(ink) != pack(inks_[i]);
        inks_[i] = ink;
    }
    return event;
}

void MazeGame::paint(Raster &r, int color, bool eyesOnly) const {
    constexpr float middle = 202;
    const bool party = moment_ == Moment::Party;
    const float t = (last_ - since_) / 1000.f, shown = party ? 1 : std::min(1.f, t / .7f);
    // The dry run says what this frame changes: the walls, only while they do.
    for (int i = 0; i <= maze_.rings; ++i) {
        const float part = smooth(shown * 1.6f - i * .15f), radius = maze_.radii[i];
        if (part <= 0 || (r.dry && shown >= 1 && !fresh_[i])) continue;
        const int gaps = i < maze_.rings ? maze_.doorCount[i] : 0;
        if (!gaps) r.arc(middle, middle, radius, -pi / 2, -pi / 2 + turn * part, Maze::half, inks_[i]);
        for (int d = 0; d < gaps; ++d) {
            const auto &gap = maze_.doors[i][d], &next = maze_.doors[i][(d + 1) % gaps];
            const float from = gap.at + gap.half;
            const float length = next.at - next.half - from + (d + 1 == gaps ? turn : 0);
            if (length > 0) r.arc(middle, middle, radius, from, from + length * part, Maze::half, inks_[i]);
        }
    }
    if (const float grown = smooth(shown * 2 - 1); grown > 0 && (!r.dry || shown < 1))
        for (int i = 0; i < maze_.rings; ++i) {
            const float from = maze_.radii[i], to = lerp(from, maze_.radii[i + 1], grown);
            for (int c = 0; c < maze_.crossCount[i]; ++c) {
                const auto &w = maze_.crosses[i][c];
                r.line(middle + from * w.x, middle + from * w.y, middle + to * w.x, middle + to * w.y, Maze::half, stone);
            }
        }
    // He comes down from the top, where he is in every app.
    const float down = party ? 1 : smooth(t / .45f), blink = (last_ - blinked_) / 130.f;
    Look look;
    look.x = gazeX_, look.y = gazeY_;
    look.closed = blink < 1 ? std::sin(pi * blink) : 0;
    look.squash = wobble_ * std::sin(t * 34) * .12f;
    look.stars = party && t > .16f ? t : -1;
    drawCharacter(r, middle, middle - 190 * (1 - down), .235f + .06f * down, color, eyesOnly, look);
    const float near = party ? 1 - smooth(t / .16f) : 1, size = Maze::ball * (party ? near : smooth((t - .55f) / .2f));
    if (size < .3f) return;
    const float x = middle + maze_.x * near, y = middle + maze_.y * near;
    r.circle(x, y, size, popGold);
    r.arc(x, y, size * .58f, -2.6f, -1.5f, size / Maze::ball, paper);
}
} // namespace fredo
