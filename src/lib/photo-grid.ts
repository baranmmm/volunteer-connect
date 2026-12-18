// The public event page gallery grid (PublicEventPhotos).
/**
 * The grid by count (never an empty slot). Wider screens, on 6 columns: 1 = one wide photo; 2 = two in a row; 3 = three;
 * 4 = 2 + 2; 5 = three, then two wider ones (the same height); 6 = 3 + 3. Phones: two per row, the last one full width
 * when the count is odd. More than six (the member page): rows of three, the last row filled.
 */
export function photoCell(count: number, index: number): { cell: string; shape: string } {
  const lastOdd = count % 2 === 1 && index === count - 1;
  const phone = lastOdd
    ? { cell: "col-span-2", shape: "aspect-[2/1]" }
    : { cell: "", shape: "aspect-[4/3]" };
  // More than six (the member page shows every photo): rows of three, the last row filled by one or two wider ones.
  if (count > 6) {
    const rest = count % 3;
    const lastRow = rest > 0 && index >= count - rest;
    const wide = !lastRow
      ? { cell: "sm:col-span-2", shape: "sm:aspect-[4/3]" }
      : rest === 1
        ? { cell: "sm:col-span-6", shape: "sm:aspect-[4/1]" }
        : { cell: "sm:col-span-3", shape: "sm:aspect-[2/1]" };
    return { cell: `${phone.cell} ${wide.cell}`.trim(), shape: `${phone.shape} ${wide.shape}` };
  }
  const wide =
    count === 1
      ? { cell: "sm:col-span-6", shape: "sm:aspect-[16/9]" }
      : count === 2 || count === 4
        ? { cell: "sm:col-span-3", shape: "sm:aspect-[3/2]" }
        : count === 5 && index >= 3
          ? { cell: "sm:col-span-3", shape: "sm:aspect-[2/1]" }
          : { cell: "sm:col-span-2", shape: "sm:aspect-[4/3]" };
  return { cell: `${phone.cell} ${wide.cell}`.trim(), shape: `${phone.shape} ${wide.shape}` };
}
