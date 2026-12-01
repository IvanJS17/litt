/**
 * The most a name written by a person keeps: the same maximum a project folder
 * name and a playbook name already have. Counted in code points, so a character
 * outside the basic plane is one.
 */
export const NAME_MAX_CODE_POINTS = 200;

/** True when `value` has more than `max` code points; never walks more than `2 * max + 1` units. */
export function exceedsCodePoints(value: string, max: number = NAME_MAX_CODE_POINTS): boolean {
  if (value.length > 2 * max) return true;
  return value.length > max && [...value].length > max;
}

export const NAME_TOO_LONG_DETAIL = `must be at most ${NAME_MAX_CODE_POINTS} characters`;
