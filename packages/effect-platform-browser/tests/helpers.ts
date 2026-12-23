/** A `DOMException`-shaped rejection: only its `name` is read. */
export const domError = (name: string): DOMException => new DOMException(name, name);

/** A platform method that throws the `DOMException` named `name`. */
export const throwing = (name: string) => (): never => {
  throw domError(name);
};
