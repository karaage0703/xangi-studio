/** @returns {{x: number, y: number} | null} */
export function pagePosition(value) {
  const { x, y } = value ?? {};
  if (
    ![x, y].every(
      (axis) =>
        typeof axis === "number" &&
        Number.isFinite(axis) &&
        axis >= 0 &&
        axis <= 1,
    )
  )
    return null;
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}
