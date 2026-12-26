// SPDX-License-Identifier: MIT
// A clock of the tests' own, which a simulated device schedules on: what it schedules runs when
// the test says.

export class Clock {
  private now = 0;
  private tasks: { at: number; act: () => void }[] = [];
  /** Each wait scheduled, in seconds, in the order scheduled. */
  readonly waits: number[] = [];

  readonly schedule = (seconds: number, act: () => void) => {
    const task = { at: this.now + seconds, act };
    this.tasks.push(task);
    this.waits.push(seconds);
    return () => {
      this.tasks = this.tasks.filter((each) => each !== task);
    };
  };

  /** Runs what is due within `seconds`, in order. */
  pass(seconds: number): void {
    const until = this.now + seconds;
    for (;;) {
      const due = this.tasks.filter((task) => task.at <= until);
      if (due.length === 0) break;
      const first = due.reduce((earliest, task) => (task.at < earliest.at ? task : earliest));
      this.tasks = this.tasks.filter((task) => task !== first);
      this.now = first.at;
      first.act();
    }
    this.now = until;
  }

  get pending(): number {
    return this.tasks.length;
  }
}
