/** The fastest of `rounds` runs of `run`, in milliseconds. `run` returns a value so the work is not optimised away. */
export const bestOf = (rounds: number, run: () => number): number => {
  let best = Infinity;
  let sink = 0;
  for (let round = 0; round < rounds; round++) {
    const start = performance.now();
    sink += run();
    best = Math.min(best, performance.now() - start);
  }
  if (Number.isNaN(sink)) console.log(sink);
  return best;
};
