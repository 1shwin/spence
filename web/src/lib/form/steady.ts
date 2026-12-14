/**
 * For what a form works out from the party, such as a warning about a duplicate. A save
 * shows in the party at once, so without this an open form would react to its own change.
 * While saving, this keeps the last answer. Use it with `$derived.by`.
 */
export function steady<T>(saving: () => boolean, work: () => T): () => T {
  let last: { value: T } | undefined;
  return () => {
    if (!last || !saving()) last = { value: work() };
    return last.value;
  };
}
