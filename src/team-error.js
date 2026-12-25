/** A problem with a sentence that an agent or a person can act on. `code` is for a caller that offers a way out of one certain problem. The sentence can change, and the code does not. */
export class TeamError extends Error {
  constructor(message, code = "") {
    super(message);
    this.code = code;
  }
}
