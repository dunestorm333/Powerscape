import { ApiError } from "../api/client";

/** What the confirmation page says when the emailed link could not be redeemed. */
export function confirmEmailFailure(err: unknown): { title: string; message: string } {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return { title: "Wrong account", message: "This link was requested from a different account. Sign in as that user and open the link again." };
    }
    if (err.status === 409) {
      return { title: "Address already in use", message: "That email address is already in use, so your address was not changed." };
    }
    if (err.status === 400) {
      return { title: "Link not valid", message: "This link is invalid, expired or already used. Your address was not changed. Request a new change from your profile." };
    }
  }
  return { title: "Couldn't confirm", message: err instanceof Error ? err.message : "Something went wrong. Try the link again." };
}
