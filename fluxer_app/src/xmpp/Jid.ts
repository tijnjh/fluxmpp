// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: jids and presence, shared by direct messages and rooms

export type Status = 'online' | 'idle' | 'dnd' | 'offline';

export const bare = (jid = '') => (jid.split('/')[0] ?? jid).toLowerCase();
export const localOf = (jid: string) => jid.split('@')[0] ?? jid;
export const domainOf = (jid: string) => jid.split('@')[1] ?? jid;
/** the resource of a full jid, which in a room is the nickname */
export const resourceOf = (jid = '') => jid.split('/').slice(1).join('/');

const SHOW: Partial<Record<string, Status>> = {away: 'idle', xa: 'idle', dnd: 'dnd', chat: 'online'};

/** the show of a presence as a fluxer status */
export const statusOfShow = (show: string | null | undefined): Status => SHOW[show ?? ''] ?? 'online';
