const colors = [
  ['#302346', '#d6b4ff', 'music moon headphones mic'],
  ['#102f44', '#92dbff', 'cloud-rain mail camera compass'],
  ['#10382e', '#86e9bd', 'message-circle list-checks'],
  ['#432126', '#ffaaa3', 'calendar-days heart calendar'],
  ['#402d17', '#ffd184', 'clock bell bitcoin sun timer'],
  ['#202936', '#c2d2e7', 'settings calculator notebook-pen'],
] as const;

export function appColors(icon: string | undefined, index: number) {
  return colors.find(c => c[2].split(' ').includes(icon ?? 'blocks')) ?? colors[index % colors.length]!;
}
