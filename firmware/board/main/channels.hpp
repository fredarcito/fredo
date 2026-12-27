#pragma once
#include "esp_codec_dev.h"

// The two channels between the processor and the sound chips, the speaker's and the microphones'.
// While one runs, the processor cannot nap. The board's library starts both when Fredo turns on,
// and its codec library starts the speaker's again each time the microphones open: a whole night
// with the screen off drained the battery that way. Whoever uses one opens and closes it here.
namespace channels {
void start();
bool open(esp_codec_dev_handle_t device, esp_codec_dev_sample_info_t *format);
// The last one to close stops both.
void close(esp_codec_dev_handle_t device);
} // namespace channels
