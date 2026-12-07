// The one place the web asks for the second factor when the server answers
// that an action needs it. `MfaStepUpHost` (mounted once, in Providers)
// registers the runner; an API function that destroys document bytes goes
// through `withStepUp`, so every screen that calls it shows the same code
// prompt and the action completes after the code, with no red error. With no
// host mounted (tests, server rendering) the action runs as it is.

type Runner = <T>(action: () => Promise<T>) => Promise<T>;

let runner: Runner | null = null;

export function setStepUpRunner(next: Runner | null) {
    runner = next;
}

export function withStepUp<T>(action: () => Promise<T>): Promise<T> {
    return runner ? runner(action) : action();
}
