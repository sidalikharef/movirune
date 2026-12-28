// SPDX-License-Identifier: GPL-3.0-or-later
/** Only accept the random capability minted by the linked native module.
 * Remote provider URLs must never enter this local-only transport path. */
export function peerCapability(value:unknown):string{
 if(typeof value!=="string")throw new Error("Invalid native player address");
 const match=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/[a-f0-9]{32}\/video\.mp4$/.exec(value);
 if(!match||Number(match[1])>65535)throw new Error("Invalid native player address");
 return value;
}
