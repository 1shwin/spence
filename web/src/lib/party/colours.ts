export type RGB = [number, number, number];

const PALETTE: RGB[] = [
  '4b63ff', 'ff6f91', 'ffc93c', '1fc2ae', 'b06cf0', 'ff8a3d', '5bb8f5', '8fce4a',
  'e0489c', 'f2a1c4', '2f8f6b', 'c98a5a', '9aa5ff', 'e8584a', '7ad9c0', 'a8a032',
].map((hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB);

export const colourOf = (index: number): RGB => PALETTE[index % PALETTE.length]!;
export const css = (colour: RGB) => `rgb(${colour.map(Math.round).join(' ')})`;
export const textOn = ([r, g, b]: RGB) => (r * 0.3 + g * 0.59 + b * 0.11 > 125 ? '#17151a' : '#fff');

/** The first colour nobody has, so that small groups never share one. */
export function nextColour(used: number[]): number {
  let index = 0;
  while (used.includes(index)) index++;
  return index;
}
