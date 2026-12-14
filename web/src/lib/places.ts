/**
 * Splits an amount into characters that each keep their identity when the amount
 * changes: the units stay the units, however many digits come before or after them.
 */
export function places(text: string): { char: string; key: string }[] {
  const decimals = /\d\.(\d+)$/.exec(text)?.[1]!.length ?? 0;
  const digits = text.replace(/\D/g, '').length;
  // Units are at place 0 and the first decimal is at place -1.
  let place = digits - decimals;
  let symbols = 0;
  return [...text].map((char) => {
    if (/\d/.test(char)) return { char, key: `digit ${--place}` };
    if (/[+−]/.test(char)) return { char, key: 'sign' };
    // Separators belong to the digit before them.
    return { char, key: place === digits - decimals ? `symbol ${symbols++}` : `mark ${place}` };
  });
}
