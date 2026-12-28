#include "voice.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>

namespace fredo {
namespace {
// Hum: his voice, along some notes. Aah: the same, with nothing that trembles. Ping: a
// note that fades. Bell: one that starts bright. Grain: a touch of noise. Blow: the potato's.
enum class Kind { Hum, Aah, Ping, Bell, Grain, Blow };
struct Note {
    float at, pitch;
};
// Times in seconds, pitches as piano keys (69 is an A of 440 Hz), or in Hz over 128.
struct Sung {
    Kind kind;
    float at, gain, echo;
    float pitch = 0, attack = 0, decay = 0; // the ones that fade
    int notes = 0; // the ones that sing
    Note note[6] = {};
};
struct Phrase {
    float gain, length; // brings it to its level; until its echo is gone
    int count;
    Sung part[12];
};
constexpr Sung hum(float at, float gain, int notes, Note a, Note b, Note c = {}, Note d = {}, Note e = {}, Note f = {}) {
    return {Kind::Hum, at, gain, .35f, 0, 0, 0, notes, {a, b, c, d, e, f}};
}
constexpr Sung ping(float at, float gain, float echo, float pitch, float attack, float decay) {
    return {Kind::Ping, at, gain, echo, pitch, attack, decay};
}
constexpr Sung bell(float at, float pitch, float gain, float decay) { return {Kind::Bell, at, gain, .55f, pitch, .002f, decay}; }
constexpr Sung grain(float at, float gain) { return {Kind::Grain, at, gain, .2f, 0, .001f, .004f}; }

constexpr Phrase phrases[] = {
    {3.8f, 1.5f, 1, {hum(0, .09f, 3, {0, 69}, {.12f, 74}, {.3f, 78})}}, // wake
    // A finger on glass.
    {1.3f, .7f, 3, {ping(0, .34f, .5f, 81, .001f, .028f), ping(0, .3f, .1f, 190, .001f, .014f), grain(0, .16f)}},
    {3.5f, 1.4f, 1, {hum(0, .1f, 3, {0, 74}, {.1f, 81}, {.24f, 79})}}, // happy
    {4.2f, 1.2f, 1, {hum(0, .09f, 2, {0, 74}, {.12f, 79})}}, // surprised
    {3.6f, 2.1f, 1, {hum(0, .09f, 6, {0, 81}, {.18f, 75}, {.36f, 79}, {.54f, 72}, {.72f, 75}, {.95f, 66})}}, // dizzy
    {4.6f, 1.8f, 1, {hum(0, .055f, 3, {0, 74}, {.2f, 78}, {.6f, 66})}}, // sleep
    {2.4f, 1.7f, 2, {bell(0, 79, .14f, .4f), bell(.12f, 84, .14f, .4f)}}, // question
    // Three bells that climb, each over a soft piano key.
    {2.05f, 2.1f, 9, {bell(0, 78, .07f, .7f), ping(0, .065f, .5f, 78, .007f, 1.66f), ping(0, .027f, .5f, 90, .007f, .79f),
                  bell(.085f, 81, .07f, .7f), ping(.085f, .065f, .5f, 81, .007f, 1.5f), ping(.085f, .027f, .5f, 93, .007f, .71f),
                  bell(.17f, 86, .07f, .7f), ping(.17f, .065f, .5f, 86, .007f, 1.26f), ping(.17f, .027f, .5f, 98, .007f, .6f)}},
    // In time with its clip, where the mouth is widest at 1.6 s and closed by 3.4.
    {2.7f, 2.9f, 1, {{Kind::Aah, 1.55f, .1f, .07f, 0, 0, 0, 3, {{0, 74}, {.18f, 78}, {.85f, 69}}}}},
    // A giggle: four that climb and come down, and what is left of it.
    {3.1f, 1.7f, 5, {hum(0, .1f, 2, {0, 80}, {.05f, 83}), hum(.15f, .09f, 2, {0, 83}, {.05f, 86}), hum(.3f, .08f, 2, {0, 82}, {.05f, 85}),
                  hum(.45f, .07f, 2, {0, 79}, {.05f, 82}), hum(.63f, .07f, 2, {0, 81}, {.1f, 76})}},
    // The hot potato's: two taps on wood, and the blow.
    {.62f, .18f, 2, {ping(0, 1.125f, 0, 1900, .0015f, .022f), ping(0, .375f, 0, 5244, .0015f, .022f)}},
    {.66f, .18f, 2, {ping(0, 1.125f, 0, 1350, .0015f, .022f), ping(0, .375f, 0, 3726, .0015f, .022f)}},
    {.80f, 1.3f, 1, {{Kind::Blow, 0, 1, 0}}},
    // Three bells, twice.
    {2.6f, 2.1f, 6, {bell(0, 78, .095f, .45f), bell(.14f, 81, .095f, .45f), bell(.28f, 86, .095f, .45f),
                  bell(.67f, 78, .095f, .45f), bell(.81f, 81, .095f, .45f), bell(.95f, 86, .095f, .45f)}},
    // The microphone is open: short and with no echo, for it hears him too.
    {2.2f, .3f, 4, {ping(0, .18f, 0, 2100, .0005f, .004f), ping(0, .2f, 0, 240, .001f, .012f), grain(0, .13f),
                 {Kind::Hum, .03f, .06f, 0, 0, 0, 0, 2, {{0, 74}, {.09f, 81}}}}},
    {2.8f, .9f, 4, {ping(0, .14f, .25f, 2100, .0005f, .004f), ping(0, .154f, .1f, 240, .001f, .012f), grain(0, .1f),
                 hum(.03f, .045f, 2, {0, 81}, {.09f, 74})}},
    {2.1f, 1.9f, 6, {bell(0, 74, .07f, .7f), ping(0, .065f, .5f, 74, .007f, 1.9f), ping(0, .027f, .5f, 86, .007f, .91f),
                  bell(.085f, 78, .07f, .7f), ping(.085f, .065f, .5f, 78, .007f, 1.66f), ping(.085f, .027f, .5f, 90, .007f, .79f)}}, // done
    {3.6f, 1.8f, 3, {bell(0, 78, .07f, .5f), bell(.11f, 74, .07f, .5f), hum(.35f, .08f, 3, {0, 74}, {.13f, 69}, {.27f, 71})}}, // reject
};
static_assert(std::size(phrases) == Voice::sounds);
// The room: eight echoes of different lengths that feed each other, gone in 2.3 s.
constexpr int echoes[] = {1141, 1314, 1508, 1698, 1974, 2205, 2490, 2790};
constexpr float returns[] = {.8668f, .8483f, .8279f, .8086f, .7811f, .7588f, .7323f, .7054f}; // .001 ^ (length / rate / 2.3)
constexpr float returned[] = {1, 1, 1, 1, -1, -1, 1, 1};

float smooth(float t) { return t * t * (3 - 2 * t); }
// Sine of a whole turn. The board has no fast library sine; this is within .001.
float wave(float turns) {
    float x = turns - std::floor(turns + .5f); // -.5 to .5
    x = 8 * x - 16 * x * std::abs(x);
    return x * (.775f + .225f * std::abs(x));
}
float squash(float x) { // tanh, close enough for a buzz
    x = std::clamp(x, -3.f, 3.f);
    return x * (27 + x * x) / (27 + 9 * x * x);
}
float turn(float phase) { return phase >= 1 ? phase - int(phase) : phase; }
float hertz(float key) { return key > 128 ? key : 440 * std::exp2((key - 69) / 12); }
bool sings(Kind kind) { return kind == Kind::Hum || kind == Kind::Aah; }
} // namespace

float Voice::random() {
    seed_ ^= seed_ << 13;
    seed_ ^= seed_ >> 17;
    seed_ ^= seed_ << 5;
    return float(seed_ >> 8) / float(1 << 24);
}
void Voice::stop() {
    end_ = 0;
    last_ = rest_ = 0;
    std::fill(std::begin(at_), std::end(at_), 0);
    std::fill(std::begin(dull_), std::end(dull_), 0.f);
    std::fill(std::begin(room_), std::end(room_), 0.f);
}
void Voice::start(Sound sound, uint32_t seed) {
    seed_ = seed * 2654435761u | 1;
    random();
    sound_ = int(sound);
    key_ = 1 + (random() - .5f) * .03f;
    pace_ = 1 + (random() - .5f) * .06f;
    clock_ = 0;
    rest_ = last_; // what the one before was at: it fades, instead of a click
    const auto &phrase = phrases[sound_];
    end_ = int(phrase.length * pace_ * rate);
    for (int i = 0; i < phrase.count; ++i) {
        const auto &s = phrase.part[i];
        auto &p = parts_[i] = {};
        p.from = int(s.at * pace_ * rate);
        p.fade = p.bend = 1;
        if (sings(s.kind))
            p.length = int((s.note[s.notes - 1].at * pace_ + (s.kind == Kind::Hum ? .16f : 0)) * rate);
        else if (s.kind == Kind::Blow) p.length = end_;
        else {
            p.length = std::min(end_, int(s.decay * 7 * rate));
            p.attack = std::max(1, int(s.attack * rate));
            p.decay = std::exp(-1 / (s.decay * rate));
            p.unbend = std::exp(-4.f / rate);
            p.step = hertz(s.pitch) * key_ / rate;
        }
    }
}
float Voice::play(Part &p, int index) {
    const auto &s = phrases[sound_].part[index];
    const int i = clock_ - p.from;
    if (i < 0 || i >= p.length) return 0;
    const float x = float(i) / rate;
    if (sings(s.kind)) {
        const bool hums = s.kind == Kind::Hum;
        // The pitch moves slowly: eight samples share one.
        if (i % 8 == 0) {
            const float t = x / pace_;
            int n = 0;
            while (n < s.notes - 2 && t > s.note[n + 1].at) ++n;
            const auto &a = s.note[n], &b = s.note[n + 1];
            const float key = a.pitch + (b.pitch - a.pitch) * smooth(std::min(1.f, (t - a.at) / (b.at - a.at)));
            p.step = hertz(key + (hums ? .25f * wave(turn(6 * x)) : 0)) * key_ / rate;
        }
        p.phase = turn(p.phase + p.step);
        const float left = float(p.length - i) / rate;
        const float envelope = hums ? std::min({1.f, x / .018f, left / .05f}) : std::min({1.f, x / .05f, left / (.35f * p.length / rate)});
        return s.gain * envelope * (wave(p.phase) + (hums ? .32f : .4f) * wave(2 * p.phase) + (hums ? .16f : .18f) * wave(3 * p.phase + (hums ? .08f : 0)));
    }
    if (s.kind == Kind::Blow) {
        // Noise that gets duller, over a low note that falls.
        constexpr float falls[] = {420, 210, 130, 90, 70}, dulls[] = {1, .45f, .2f, .1f, .05f};
        const float t = float(i) / p.length;
        if (i % 8 == 0) {
            const float at = std::min(t, .99999f) * 4;
            const int n = int(at);
            const float u = smooth(at - n);
            p.step = (falls[n] + (falls[n + 1] - falls[n]) * u) * key_ / rate;
            p.band = .03f + .55f * (dulls[n] + (dulls[n + 1] - dulls[n]) * u);
        }
        if (i) p.fade *= .99986f; // in 0.3 s
        p.phase = turn(p.phase + p.step);
        p.low += p.band * (2 * random() - 1 - p.low);
        return std::min(1.f, x / .003f) * smooth(std::min(1.f, (1 - t) / .28f)) * p.fade * squash(2.2f * p.low + 1.1f * wave(p.phase));
    }
    const float envelope = s.gain * (i < p.attack ? float(i) / p.attack : p.fade *= p.decay);
    if (s.kind == Kind::Grain) {
        const float n = 2 * random() - 1;
        p.low += .72f * (n - p.low);
        p.band += .81f * (n - p.low - p.band);
        return envelope * p.band;
    }
    p.phase = turn(p.phase + p.step);
    if (s.kind == Kind::Ping) return envelope * wave(p.phase);
    p.bent = turn(p.bent + 3.5f * p.step);
    p.bend *= p.unbend;
    return envelope * wave(p.phase + .27f * p.bend * wave(p.bent));
}
float Voice::echo(float in) {
    float back[lines], sum = 0, heard = 0;
    for (int j = 0, from = 0; j < lines; from += echoes[j++]) {
        dull_[j] += .667f * (room_[from + at_[j]] - dull_[j]);
        back[j] = dull_[j] * returns[j];
        sum += back[j];
        heard += returned[j] * back[j];
    }
    in = in * .5f - sum * .25f;
    for (int j = 0, from = 0; j < lines; from += echoes[j++]) {
        room_[from + at_[j]] = back[j] + in;
        if (++at_[j] >= echoes[j]) at_[j] = 0;
    }
    return heard * .31f;
}
int Voice::render(int16_t *out, int count) {
    int done = 0;
    if (!end_) return 0;
    const auto &phrase = phrases[sound_];
    for (; done < count && clock_ < end_; ++done, ++clock_) {
        float v = 0, wet = 0;
        for (int i = 0; i < phrase.count; ++i) {
            const float one = play(parts_[i], i);
            v += one;
            wet += one * phrase.part[i].echo;
        }
        v = (v + echo(wet)) * phrase.gain * smooth(std::min(1.f, (end_ - clock_) / (.25f * std::min(rate, end_)))) + rest_;
        rest_ *= .985f;
        const float over = std::abs(v) - .8f;
        if (over > 0) v = std::copysign(.8f + .2f * over / (over + .2f), v);
        last_ = v;
        out[done] = int16_t(v * 32767);
    }
    if (clock_ >= end_) stop();
    return done;
}
} // namespace fredo
