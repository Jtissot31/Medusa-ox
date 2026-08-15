/** Classic phone order: 1–9 then 0 (bottom-middle slot). */
export const CLASSIC_NUMPAD_DIGITS: readonly string[] = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '0',
];

/** Fisher–Yates shuffle of digit characters 0–9. */
export function shuffleNumpadDigits(
  random: () => number = Math.random,
): string[] {
  const digits = [...CLASSIC_NUMPAD_DIGITS];
  for (let i = digits.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = digits[i]!;
    digits[i] = digits[j]!;
    digits[j] = tmp;
  }
  return digits;
}

/** First nine digits as three rows; caller places index 9 in the bottom middle. */
export function digitRowsFromFlat(digits: readonly string[]): string[][] {
  return [
    [digits[0]!, digits[1]!, digits[2]!],
    [digits[3]!, digits[4]!, digits[5]!],
    [digits[6]!, digits[7]!, digits[8]!],
  ];
}
