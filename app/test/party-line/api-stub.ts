// Stands in for os/services/api when trunk.bridge.ts runs in the test:
// the bridge only needs the ship's URL.
export const APIConnection = {
  getInstance: () => ({ conduit: { shipUrl: process.env.SHIP_URL ?? '' } }),
};
