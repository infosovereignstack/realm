/**
 * The account the user just logged out of. Passwordless accounts unlock on
 * their own at the login screen, which is right when Realm starts, but not
 * right after logging out on purpose: it logged them straight back in, and
 * pulled them out of adding another identity. That account waits for a click.
 */
let justLoggedOut: string | null = null;

export const markLoggedOut = (serverId?: string) => {
  justLoggedOut = serverId ?? null;
};
export const wasJustLoggedOut = (serverId: string) =>
  justLoggedOut === serverId;
export const clearLoggedOut = () => {
  justLoggedOut = null;
};
