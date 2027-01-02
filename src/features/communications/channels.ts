// The ways an announcement goes out. Whoever releases it picks them.
export const channels = ["portal", "email", "post"] as const;
export type Channel = (typeof channels)[number];
