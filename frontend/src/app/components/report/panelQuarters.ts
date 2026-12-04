/** The quarters the panel can show: the last full one, the one in progress, and the full ones before. */
export type PanelQuarterOption = { value: string; kind: "last" | "current" | "past"; year?: number; number?: number };

const PAST_QUARTERS = 6;

/** `today` is the browser's date; the server checks the quarter again and refuses a future one. */
export function panelQuarterOptions(today: Date): PanelQuarterOption[] {
  let year = today.getFullYear();
  let number = Math.floor(today.getMonth() / 3) + 1;
  const step = () => {
    number -= 1;
    if (number === 0) {
      number = 4;
      year -= 1;
    }
  };
  step();
  const options: PanelQuarterOption[] = [
    { value: "", kind: "last", year, number },
    { value: "current", kind: "current" },
  ];
  for (let n = 0; n < PAST_QUARTERS; n++) {
    step();
    options.push({ value: `${year}-Q${number}`, kind: "past", year, number });
  }
  return options;
}
