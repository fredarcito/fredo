#include "orbit.hpp"
#include <algorithm>
#include <cmath>

namespace fredo {
namespace {
constexpr float pi = 3.14159265f, turn = 2 * pi;
constexpr uint32_t readyMs = 1800, crashMs = 1100;
constexpr float horizon = 4.2f, behind = -.55f; // where things come and go, in radians from the ship
constexpr float drift = .22f;                   // they come towards it too
constexpr float boostTime = .9f, boostSpeed = 1.8f;
constexpr uint32_t orange = 0xff8a1f, green = 0x7dff3a, cyan = 0x19e3ff;
} // namespace

void Tilt::feel(float x, float y, float z) {
    const float length = std::sqrt(x * x + y * y + z * z);
    if (!(length > .2f)) return;
    raw_ = {x / length, y / length, z / length};
    sensed_ = true;
}
void Tilt::advance(float dt) {
    if (!sensed_) return;
    auto follow = [&](Vector &v, float time) {
        const float t = fresh_ ? 1 : 1 - std::exp(-dt / time);
        v = {v.x + (raw_.x - v.x) * t, v.y + (raw_.y - v.y) * t, v.z + (raw_.z - v.z) * t};
    };
    follow(now_, .045f); // a hand trembles faster than this
    follow(level_, learning_ ? .25f : 8); // a hand settles into another posture little by little
    fresh_ = false;
}
float Tilt::right() const { return now_.x - level_.x; }
// As a turn away from how it was held: it answers the same flat on a table or upright.
float Tilt::down() const { return level_.z * now_.y - level_.y * now_.z; }

int Tilt::gesture(float angle, float dt) {
    const float x = right(), y = down(), c = std::cos(angle), s = std::sin(angle);
    // Where it was a moment ago: what is not moving asks for nothing.
    const float t = 1 - std::exp(-dt / .15f);
    wasX_ += (x - wasX_) * t, wasY_ += (y - wasY_) * t;
    const float out = x * c + y * s, going = (x - wasX_) * c + (y - wasY_) * s;
    const float along = x * goneX_ + y * goneY_; // still in the last gesture?
    calm_ = along > dead ? 0 : calm_ + dt;
    // Coming back, a hand goes a little past level.
    const float enough = calm_ < .4f && along < 0 ? firm : dead;
    if (std::abs(out) <= enough || going * out <= 0 || std::abs(going) <= fresh) return 0;
    const float length = std::hypot(x, y);
    goneX_ = x / length, goneY_ = y / length;
    return out > 0 ? 1 : -1;
}

float Orbit::random() {
    seed_ ^= seed_ << 13, seed_ ^= seed_ >> 17, seed_ ^= seed_ << 5;
    return float(seed_ >> 8) / float(1 << 24);
}
float Orbit::speed() const {
    return std::min(2.5f, 1.35f + .07f * laps_) * (boost_ > 0 ? boostSpeed : 1);
}
float Orbit::heading() const {
    return angle_ + std::atan2(radius() * speed(), slide_ * (lanes[1] - lanes[0]));
}
// Between one meteor and the next: always time to change the orbit.
float Orbit::gap() const { return std::max(1.05f, 1.75f - .06f * laps_); }

void Orbit::play(uint32_t now, uint32_t seed) {
    const Saved kept = saved;
    *this = Orbit{};
    saved = kept;
    seed_ = seed ? seed : 1;
    angle_ = pi * .25f;
    next_ = horizon;
    fed_ = 1;
    start(now);
    for (auto &point : trail_) point = {radius() * std::cos(angle_), radius() * std::sin(angle_)};
}
void Orbit::resume(uint32_t now) {
    if (moment_ == Moment::Ready || moment_ == Moment::Play) start(now);
}
void Orbit::start(uint32_t now) {
    moment_ = Moment::Ready;
    since_ = last_ = now;
    left_ = 0;
    tilt_.forget();
    tilt_.learn(true);
}

void Orbit::place(bool crystal, int lane, float ahead) {
    for (auto &body : bodies_)
        if (!body.live) {
            body = {true, crystal, uint8_t(lane), false, ahead, 0, random() * turn};
            return;
        }
}
void Orbit::spawn() {
    while (next_ + gap() <= horizon) {
        next_ += gap();
        int lane = random() < .5f;
        same_ = lane == before_ ? same_ + 1 : 0;
        if (same_ > 1) lane = !lane, same_ = 0; // never three in a row to wait out
        before_ = lane;
        place(false, lane, next_);
        // On the way that dodges it.
        if (fed_ <= 0) {
            place(true, !lane, next_ - gap() * .4f);
            fed_ = 3;
        }
    }
}
void Orbit::burst(float x, float y, uint32_t color, int count, float force) {
    for (auto &spark : sparks_) {
        if (spark.left > 0) continue;
        if (!count--) return;
        const float a = random() * turn, v = force * (.35f + .65f * random());
        spark = {x, y, v * std::cos(a), v * std::sin(a), .35f + .35f * random(), color};
    }
}

unsigned Orbit::press(float x, float y) {
    if (moment_ != Moment::Play) return None;
    x -= 202, y -= 202;
    const float r = std::hypot(x, y);
    if (y < -150 && std::abs(x) < 70) return Pause; // the score
    if (r > 188) return None;                       // the hand that holds it
    if (touching() && r > planet + 14) {
        lane_ = !lane_;
        return None;
    }
    if (boost_ > 0) return None;
    if (energy_ <= boostCost) {
        refused_ = .4f;
        return Empty;
    }
    energy_ -= boostCost;
    boost_ = boostTime;
    return Boost;
}

unsigned Orbit::tick() {
    unsigned events = None;
    clock_ += step;
    praise_ = std::max(0.f, praise_ - step);
    refused_ = std::max(0.f, refused_ - step);
    for (auto &spark : sparks_)
        if (spark.left > 0) {
            spark.left -= step;
            spark.x += spark.vx * step, spark.y += spark.vy * step;
            spark.vx *= 1 - 2.2f * step, spark.vy *= 1 - 2.2f * step;
        }
    if (moment_ != Moment::Play) return events;
    // Leaning so that the ship's outer side goes down lets it fall outwards, and the other way
    // in. It needs a real lean to change, and none to stay.
    if (!touching()) {
        if (const int to = tilt_.gesture(angle_, step)) lane_ = to > 0;
    }
    constexpr float stiff = 260, damp = 32.2f; // there in a quarter of a second, without going past
    slide_ += ((lane_ - place_) * stiff - slide_ * damp) * step;
    place_ += slide_ * step;
    const float moved = speed() * step, closer = (speed() + drift) * step;
    boost_ = std::max(0.f, boost_ - step);
    angle_ = std::fmod(angle_ + moved, turn);
    turned_ += moved;
    if (turned_ >= turn) {
        turned_ -= turn;
        ++laps_;
        score_ += lapPoints;
        praise_ = .9f;
        events |= Lap;
    }
    fed_ -= step;
    next_ -= closer;
    spawn();
    const float r = radius();
    for (auto &body : bodies_) {
        if (!body.live) continue;
        body.age += step;
        body.turn += (body.crystal ? 1.5f : .9f) * step;
        body.ahead -= closer;
        if (body.ahead < behind) {
            body.live = false;
            continue;
        }
        const float to = lanes[body.lane];
        // The straight distance between them.
        const float apart = r * r + to * to - 2 * r * to * std::cos(body.ahead);
        const float reach = ship + (body.crystal ? crystal : meteor);
        const float x = to * std::cos(angle_ + body.ahead), y = to * std::sin(angle_ + body.ahead);
        if (apart < reach * reach) {
            if (body.crystal) {
                body.live = false;
                energy_ = std::min(full, energy_ + crystalEnergy);
                score_ += crystalPoints;
                burst(x, y, green, 7, 90);
                events |= Crystal;
            } else if (boost_ > 0) {
                body.live = false;
                score_ += smashPoints;
                burst(x, y, orange, 10, 130);
                events |= Smash;
            } else {
                burst(x, y, orange, 14, 150);
                burst(r * std::cos(angle_), r * std::sin(angle_), cyan, 14, 110);
                events |= Crashed;
                break;
            }
        } else if (!body.crystal && !body.passed && body.ahead < -.3f) {
            body.passed = true;
            score_ += dodgePoints;
        }
    }
    energy_ -= (4.5f + .1f * laps_) * step;
    if (energy_ <= 0) energy_ = 0, events |= Crashed;
    score_ = std::min(score_, mostPoints);
    if (events & Crashed) {
        moment_ = Moment::Crash;
        record_ = score_ > saved.record;
        if (record_) saved.record = score_;
    }
    return events;
}

unsigned Orbit::advance(uint32_t now) {
    const uint32_t gone = now - last_;
    last_ = now;
    if (!running()) return None;
    // Something covered the game: count down again before it goes on.
    if (gone > 500 && moment_ != Moment::Crash) {
        start(now);
        return None;
    }
    const float dt = std::min<uint32_t>(gone, 100) / 1000.f;
    if (moment_ == Moment::Ready && now - since_ >= readyMs) {
        moment_ = Moment::Play;
        tilt_.learn(false);
    }
    // Always in the same small steps: how fast it paints changes nothing.
    unsigned events = None;
    const bool playing = moment_ == Moment::Play;
    for (left_ += dt; left_ >= step; left_ -= step) {
        tilt_.advance(step);
        events |= tick();
    }
    if (playing && moment_ == Moment::Crash) since_ = now;
    for (int i = trail - 1; i; --i) trail_[i] = trail_[i - 1];
    trail_[0] = {radius() * std::cos(angle_), radius() * std::sin(angle_)};
    if (moment_ == Moment::Crash && !playing && now - since_ >= crashMs) {
        moment_ = Moment::Over;
        since_ = now;
        events |= Finished;
    }
    return events;
}
} // namespace fredo
