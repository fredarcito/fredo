#include "moves.hpp"
#include <assert.h>
using namespace fredo;

int main() {
    static_assert(sizeof(Key) == 6);
    assert(sample(happy, 0).y == 0);
    assert(sample(happy, 75).y == 4.5f);
    assert(sample(happy, 390).y == -28);
    assert(sample(happy, 5000).scale_y() == 1);
    auto previous = sample(playful, 430);
    assert(sample(shy, 0, previous).degrees == previous.degrees);
    assert(sample(shy, 330, previous).x == -4);
}
