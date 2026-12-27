#ifndef LV_CONF_H
#define LV_CONF_H
#define LV_COLOR_DEPTH 16
#define LV_MEM_SIZE (128 * 1024U)
#define LV_USE_CANVAS 1
#define LV_USE_QRCODE 1
#define LV_USE_TJPGD 1
#define LV_DEF_REFR_PERIOD 16
#define LV_USE_LOG 0
#define LV_BUILD_EXAMPLES 0
#define LV_USE_DEMO_WIDGETS 0
/* Not after a dot, a comma or a colon: "10:00" and "49.412" stay whole. */
#define LV_TXT_BREAK_CHARS " ;-_)]}/"
#endif
