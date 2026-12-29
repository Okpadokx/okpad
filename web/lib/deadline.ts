/** Rejects once `ms` passes, so a slow storage or chain read can never hold a page open. */
export function withDeadline<T>(work: Promise<T>, ms: number, label = "Read"): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + " timed out")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
