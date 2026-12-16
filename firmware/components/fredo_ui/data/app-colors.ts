// These names refer to the shared LVGL palette in raster.hpp.
const accents = [
  ['popCoral', 'music heart camera mic'],
  ['popGold', 'cloud-rain calendar-days mail settings sun bell bitcoin calculator'],
  ['popAqua', 'message-circle clock moon headphones compass timer list-checks notebook-pen'],
] as const;

export function appAccent(icon: string, index: number) {
  return (accents.find(([, icons]) => icons.split(' ').includes(icon)) ?? accents[index % accents.length]!)[0];
}
