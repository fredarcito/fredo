#include "voice.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>

namespace fredo {
namespace {
// Pitch in Hz and mouth opening (0 to 1) along each syllable; times in seconds.
struct Syllable {
    float at, length;
    int pitches;
    float pitch[7];
    int mouths;
    float mouth[7];
    float loud, vibratoHz = 0, vibrato = 0;
};
struct Phrase {
    float gain; // brings the raw sound to its level
    int count;
    Syllable say[5];
};
constexpr Phrase phrases[] = {
    {.57f, 2, {{0, .62f, 4, {420, 380, 560, 900}, 4, {0, .5f, 1, .3f}, .8f, 7, .02f},
               {.70f, .13f, 2, {900, 1250}, 2, {.3f, .8f}, 1}}},
    {.41f, 1, {{0, .21f, 3, {700, 660, 1050}, 3, {.1f, .3f, .7f}, 1}}},
    {.33f, 3, {{0, .10f, 2, {850, 1100}, 2, {.3f, .8f}, .8f},
               {.12f, .10f, 2, {1050, 1350}, 2, {.3f, .9f}, .9f},
               {.24f, .34f, 3, {1300, 1750, 1600}, 3, {.4f, 1, .5f}, 1, 17, .05f}}},
    {.51f, 1, {{0, .24f, 3, {560, 900, 2100}, 3, {0, .5f, 1}, 1}}},
    {.41f, 1, {{0, 1.15f, 7, {1000, 1250, 900, 1100, 700, 820, 480}, 7, {.3f, .9f, .2f, .8f, .2f, .6f, 0}, .9f, 5.5f, .12f}}},
    {.28f, 2, {{0, .30f, 3, {620, 760, 700}, 3, {.1f, .5f, .4f}, .7f},
               {.36f, .85f, 3, {700, 560, 360}, 3, {.6f, .4f, 0}, .9f, 5, .015f}}},
    {.53f, 2, {{0, .16f, 2, {1000, 980}, 2, {.3f, .7f}, .9f},
               {.24f, .27f, 3, {900, 1000, 1400}, 3, {.3f, .7f, 1}, 1}}},
    {.36f, 2, {{0, .11f, 2, {1050, 1050}, 2, {.3f, .8f}, .85f},
               {.14f, .42f, 3, {1400, 1580, 1570}, 3, {.5f, 1, .6f}, 1, 8, .018f}}},
    // In time with its clip, where the mouth is widest at 1.6 s and closed by 3.4.
    {.28f, 3, {{.42f, 1.15f, 4, {430, 520, 700, 900}, 4, {0, .3f, .7f, 1}, .5f},
               {1.62f, 1.45f, 5, {1020, 960, 760, 540, 360}, 5, {1, .95f, .7f, .35f, .05f}, .9f, 5, .02f},
               {3.18f, .16f, 2, {520, 430}, 2, {.5f, .05f}, .45f}}},
    {.23f, 5, {{0, .10f, 3, {1250, 1500, 1350}, 3, {.2f, .8f, .4f}, .8f},
               {.16f, .10f, 3, {1450, 1700, 1500}, 3, {.2f, .9f, .4f}, 1},
               {.32f, .10f, 3, {1350, 1600, 1400}, 3, {.2f, .9f, .4f}, .95f},
               {.48f, .10f, 3, {1200, 1450, 1250}, 3, {.2f, .8f, .3f}, .85f},
               {.64f, .22f, 3, {1100, 1300, 950}, 3, {.2f, .7f, .1f}, .7f, 14, .03f}}},
    // The hot potato's: two taps on wood, and the blow.
    {.62f, 1, {{0, .18f, 2, {1900, 1850}, 2, {1, 1}, 1}}},
    {.66f, 1, {{0, .18f, 2, {1350, 1300}, 2, {1, 1}, 1}}},
    {.80f, 1, {{0, 1.3f, 5, {420, 210, 130, 90, 70}, 5, {1, .45f, .2f, .1f, .05f}, 1}}},
    // Four notes that climb, each one a little louder.
    {.36f, 4, {{0, .19f, 2, {620, 640}, 2, {.2f, .6f}, .6f},
               {.25f, .19f, 2, {780, 800}, 2, {.2f, .7f}, .75f},
               {.50f, .19f, 2, {930, 950}, 2, {.3f, .8f}, .9f},
               {.75f, .45f, 3, {1240, 1260, 1240}, 3, {.4f, 1, .5f}, 1, 7, .012f}}},
};
static_assert(std::size(phrases) == Voice::sounds);
constexpr float pi = 3.14159265f;
float smooth(float t) { return t * t * (3 - 2 * t); }
float along(const float *points, int count, float t) {
    const float x = std::clamp(t, 0.f, .99999f) * (count - 1);
    const int i = int(x);
    return points[i] + (points[i + 1] - points[i]) * smooth(x - i);
}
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
} // namespace

float Voice::random() {
    seed_ ^= seed_ << 13;
    seed_ ^= seed_ >> 17;
    seed_ ^= seed_ << 5;
    return float(seed_ >> 8) / float(1 << 24);
}
void Voice::start(Sound sound, uint32_t seed) {
    *this = Voice{};
    seed_ = seed * 2654435761u | 1;
    random();
    sound_ = int(sound);
    key_ = 1 + (random() - .5f) * .10f;
    pace_ = 1 + (random() - .5f) * .08f;
    index_ = 0;
    syllable();
}
void Voice::syllable() {
    const auto &s = phrases[sound_].say[index_];
    at_ = int(s.at * pace_ * rate);
    length_ = int(s.length * pace_ * rate);
    lean_ = key_ * (1 + (random() - .5f) * .03f);
    sample_ = 0;
    phase_ = wobble_ = bubble_ = vibrato_ = low1_ = band1_ = low2_ = band2_ = 0;
}
int Voice::render(int16_t *out, int count) {
    int done = 0;
    for (; done < count && index_ >= 0; ++done, ++clock_) {
        if (clock_ < at_) {
            out[done] = 0;
            continue;
        }
        const auto &phrase = phrases[sound_];
        const auto &s = phrase.say[index_];
        const float t = float(sample_) / length_;
        // The curves move slowly: eight samples share a point.
        if (sample_ % 8 == 0) {
            mouth_ = along(s.mouth, s.mouths, t);
            pitch_ = along(s.pitch, s.pitches, t) * lean_;
            if (s.vibrato > 0) {
                pitch_ *= 1 + s.vibrato * wave(vibrato_);
                vibrato_ = turn(vibrato_ + 8 * s.vibratoHz / rate);
            }
            open1_ = 2 * wave((480 + 900 * mouth_) / (2 * rate));
            open2_ = 2 * wave((1500 + 1500 * mouth_) / (2 * rate));
        }
        float envelope = smooth(std::min(1.f, sample_ / (.012f * rate))) * smooth(std::min(1.f, (1 - t) / .28f)) * s.loud;
        float v;
        if (sound_ == int(Sound::Wake)) {
            // Round drops: each one rises in pitch and fades before the next.
            bubble_ = turn(bubble_ + (13 + 9 * mouth_) / rate);
            // Two turns, so half its frequency also closes.
            phase_ += pitch_ * (.72f + .55f * bubble_) / rate;
            if (phase_ >= 2) phase_ -= 2;
            envelope *= .22f + .78f * std::min(1.f, bubble_ / .08f) * (1 - smooth(bubble_));
            v = wave(phase_) + .28f * wave(phase_ * .5f) + .12f * mouth_ * wave(phase_ * 3);
        } else if (sound_ == int(Sound::Tick) || sound_ == int(Sound::Tock)) {
            const float s = float(sample_) / rate;
            low1_ = sample_ ? low1_ * .99811f : 1; // fades in 22 ms
            phase_ = turn(phase_ + pitch_ / rate);
            wobble_ = turn(wobble_ + pitch_ * 2.76f / rate);
            envelope = std::min(1.f, s / .0015f) * smooth(std::min(1.f, (1 - t) / .28f)) * low1_ * 1.5f;
            v = .75f * wave(phase_) + .25f * wave(wobble_);
        } else if (sound_ == int(Sound::Boom)) {
            // Noise that gets duller, over a low note that falls.
            low2_ = sample_ ? low2_ * .99986f : 1; // fades in 0.3 s
            phase_ = turn(phase_ + pitch_ / rate);
            low1_ += (.03f + .55f * mouth_) * (2 * random() - 1 - low1_);
            envelope = std::min(1.f, sample_ / (.003f * rate)) * smooth(std::min(1.f, (1 - t) / .28f)) * low2_;
            v = squash(2.2f * low1_ + 1.1f * wave(phase_));
        } else {
            // A buzz through two resonances that move with the mouth.
            phase_ = turn(phase_ + pitch_ * .5f / rate);
            wobble_ = turn(wobble_ + 38.f / rate);
            const float buzz = squash(3.2f * wave(phase_ + .8f / (2 * pi) * wave(2 * phase_)));
            low1_ += open1_ * band1_;
            band1_ += open1_ * (buzz - low1_ - .22f * band1_);
            low2_ += open2_ * band2_;
            band2_ += open2_ * (buzz - low2_ - .16f * band2_);
            v = (.55f * band1_ + .45f * band2_ + .12f * buzz) * (.86f + .14f * wave(wobble_));
        }
        v *= envelope * phrase.gain;
        // Resonances may peak a little higher some times: round them off.
        const float over = std::abs(v) - .8f;
        if (over > 0) v = std::copysign(.8f + .2f * over / (over + .2f), v);
        out[done] = int16_t(v * 32767);
        if (++sample_ >= length_) {
            if (++index_ >= phrase.count)
                index_ = -1;
            else
                syllable();
        }
    }
    return done;
}
} // namespace fredo
