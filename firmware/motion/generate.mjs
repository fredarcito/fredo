// node firmware/motion/generate.mjs > /tmp/moves.hpp
import moves from '../../packages/face/spec/moves.json' with { type: 'json' };

console.log('#pragma once\n#include "motion.hpp"\nnamespace fredo {');
for (const [name, keys] of Object.entries(moves)) {
  let previous = -1;
  for (const [ms, ...channels] of keys) {
    if (!Number.isInteger(ms) || ms <= previous || ms > 65535 ||
        channels.length !== 4 || channels.some(v => !Number.isInteger(v) || Math.abs(v) > 127)) {
      throw new Error('Invalid key in ' + name);
    }
    previous = ms;
  }
  console.log('inline constexpr Key ' + name + '[] = {' + keys.map(k => '{' + k.join(',') + '}').join(',') + '};');
}
console.log('}');
