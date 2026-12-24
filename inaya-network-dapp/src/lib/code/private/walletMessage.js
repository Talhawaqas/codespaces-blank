/** The text a wallet signs to open Inaya Code (used by the page and checked by spaces.js). It names this site, moves no
 *  funds and is good for ten minutes. */
export const walletMessage = (address, issuedAt, site) => ["Sign in to Inaya Code", `site: ${site}`, `address: ${String(address).toLowerCase()}`, `issuedAt: ${issuedAt}`, "", "This proves the wallet is yours. It moves no funds and costs nothing."].join("\n");
