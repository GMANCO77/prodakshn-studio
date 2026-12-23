export class StudioError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const refuse = message => { throw new StudioError(400, message) }
