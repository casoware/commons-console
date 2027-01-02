// The server answers with this message when an action needs a fresh code.
// `confirmed` in confirm.tsx recognizes it, asks for the code and tries again.
export const confirmFirst = "Confirm that it is you, then try again.";
export const confirmMinutes = 10;
/** How long an emailed code works, also as the link of a sign-in message. */
export const codeMinutes = 10;
