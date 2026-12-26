/** The entries of a menu without the empty ones, and without lines at the ends or next to each other. */
export function tidy<X extends object>(l: (X | '-' | false | null | undefined | 0 | '')[]): (X | '-')[] {
  const o: (X | '-')[] = []
  for (const x of l) if (x && (x !== '-' || (o.length && o.at(-1) !== '-'))) o.push(x)
  if (o.at(-1) === '-') o.pop()
  return o
}
