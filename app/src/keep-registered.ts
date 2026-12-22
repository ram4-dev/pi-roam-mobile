// Registering this phone for notifications: once the app is in front, and again each time it comes back until it worked.
// Signing in through Radius ends with the browser in front, where Android shows no question and answers "no" for it.

export type Registering = {
  /** The app came to the front, or is there already. */
  front(): void;
  stop(): void;
};

/** `register` answers why it couldn't, or `undefined` once it did; a failure of its own counts as not yet. */
export function keepRegistered(register: () => Promise<string | undefined>): Registering {
  let state: "waiting" | "running" | "done" = "waiting";
  return {
    front: () => {
      if (state !== "waiting") return;
      state = "running";
      register().then(
        (problem) => {
          if (state === "running") state = problem === undefined ? "done" : "waiting";
        },
        () => {
          if (state === "running") state = "waiting";
        },
      );
    },
    stop: () => {
      state = "done";
    },
  };
}
